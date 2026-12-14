import type { BlueprintDocument } from "./document.js";
import { NODE_BAND } from "./document.js";
import type { BlueprintNode } from "./nodes.js";
import { ALLOWED_EDGES } from "./edges.js";

export type ValidationIssue = {
  code: string;
  message: string;
  nodeId?: string;
  edgeId?: string;
};

function nodeMap(doc: BlueprintDocument): Map<string, BlueprintNode> {
  return new Map(doc.nodes.map((n) => [n.id, n]));
}

export function validateBlueprint(doc: BlueprintDocument): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const byId = nodeMap(doc);
  const streamIds = new Set(doc.streams.map((s) => s.id));

  const laneById = new Map(doc.streams.map((s) => [s.id, s]));

  for (const n of doc.nodes) {
    if (!streamIds.has(n.streamId)) {
      issues.push({
        code: "unknown_stream",
        message: `Node references missing stream "${n.streamId}"`,
        nodeId: n.id,
      });
      continue;
    }
    const lane = laneById.get(n.streamId)!;
    if (n.type === "command") {
      // One command writes to one stream (the aggregate it is dispatched to), so every event it produces must share a stream.
      const streams = new Set<string>();
      for (const id of n.produces) {
        const event = doc.nodes.find((m) => m.id === id);
        if (event?.type === "event") streams.add(event.streamId);
      }
      if (streams.size > 1) {
        issues.push({
          code: "command_spans_streams",
          message: `Command "${n.name}" produces events in more than one stream (${[...streams].join(", ")}); one command writes to one stream`,
          nodeId: n.id,
        });
      }
    }
    if (n.type === "command" && n.outcomes?.length) {
      const listed = new Set(n.produces);
      const used = new Set<string>();
      for (const o of n.outcomes) {
        if (!o.produces.length && !o.returns) {
          issues.push({
            code: "outcome_empty",
            message: `Command "${n.name}" result "${o.label}" records no event and returns no error`,
            nodeId: n.id,
          });
        }
        for (const id of o.produces) {
          used.add(id);
          if (!listed.has(id)) {
            issues.push({
              code: "outcome_unknown_event",
              message: `Command "${n.name}" result "${o.label}" records an event it does not produce`,
              nodeId: n.id,
            });
          }
        }
      }
      for (const id of listed) {
        if (!used.has(id)) {
          issues.push({
            code: "event_in_no_outcome",
            message: `Command "${n.name}" produces an event that no result records`,
            nodeId: n.id,
          });
        }
      }
    }
    if (n.type === "event" && lane.band !== "events") {
      issues.push({
        code: "event_not_in_events_band",
        message: `Event "${n.name}" must use a stream in the events band`,
        nodeId: n.id,
      });
    }
    const expected = NODE_BAND[n.type];
    if (expected && lane.band !== expected) {
      issues.push({
        code: "stream_band_mismatch",
        message: `Node type "${n.type}" must use a "${expected}" stream, not "${lane.band}"`,
        nodeId: n.id,
      });
    }
  }

  const ids = doc.nodes.map((n) => n.id);
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dup.length) {
    issues.push({
      code: "duplicate_node_id",
      message: `Duplicate node ids: ${[...new Set(dup)].join(", ")}`,
    });
  }

  // Each interface has its own session card. A key an interface reads must be saved by some interface,
  // and every key an interface saves or reads must be one of its own card's keys.
  const sessions = doc.nodes.filter((n) => n.type === "external" && n.kind === "internalService" && n.sessionKeys !== undefined);
  const sessionIds = new Set(sessions.map((n) => n.id));
  const savedAnywhere = new Set<string>();
  for (const e of doc.edges) {
    if (e.rel === "exchangesWith" && sessionIds.has(e.to)) for (const name of e.writes ?? []) savedAnywhere.add(name);
  }
  for (const e of doc.edges) {
    if (e.rel !== "exchangesWith" || !sessionIds.has(e.to)) continue;
    const session = byId.get(e.to);
    const keys = session?.type === "external" ? (session.sessionKeys ?? []) : [];
    const who = byId.get(e.from)?.name ?? e.from;
    for (const name of e.writes ?? []) {
      if (!keys.some((k) => k.name === name)) {
        issues.push({ code: "session_write_unknown_key", message: `"${who}" saves "${name}", which is not a key of its session`, edgeId: e.id });
      }
    }
    for (const name of e.collects ?? []) {
      const key = keys.find((k) => k.name === name || k.children?.some((c) => c.name === name));
      if (!key) {
        issues.push({ code: "session_read_unknown_key", message: `"${who}" reads "${name}", which is not in its session`, edgeId: e.id });
      } else if (!savedAnywhere.has(key.name)) {
        issues.push({ code: "session_key_never_written", message: `"${who}" reads "${name}" but no interface saves "${key.name}" to a session`, edgeId: e.id });
      }
    }
  }

  for (const e of doc.edges) {
    const from = byId.get(e.from);
    const to = byId.get(e.to);
    if (!from) {
      issues.push({ code: "dangling_edge", message: `Edge from missing node "${e.from}"`, edgeId: e.id });
    }
    if (!to) {
      issues.push({ code: "dangling_edge", message: `Edge to missing node "${e.to}"`, edgeId: e.id });
    }
    const rule = ALLOWED_EDGES[e.rel];
    if (from && to && rule) {
      if (!rule.fromTypes.includes(from.type) || !rule.toTypes.includes(to.type)) {
        issues.push({
          code: "invalid_edge_types",
          message: `Edge ${e.rel} cannot connect ${from.type} → ${to.type}`,
          edgeId: e.id,
        });
      }
    }
    if (e.rel === "exchangesWith" && from?.type === "bridge") {
      const have = new Set([
        ...(from.fields ?? []).map((f) => f.name),
        ...(from.apiClientResponse ?? []).flatMap((c) => c.fields.map((f) => f.name)),
      ]);
      for (const name of [...(e.presents ?? []), ...(e.collects ?? [])]) {
        if (!have.has(name)) {
          issues.push({
            code: "exchange_unknown_field",
            message: `Interface "${from.name}" exchanges "${name}" but has no such field`,
            edgeId: e.id,
          });
        }
      }
    }
    if (
      (e.rel === "ordersBefore" || e.rel === "loopsBack") &&
      from?.type === "event" &&
      to?.type === "event"
    ) {
      if (from.streamId !== to.streamId) {
        issues.push({
          code: "stream_edge_cross_stream",
          message: `${e.rel} edge cannot cross streams (${from.streamId} → ${to.streamId})`,
          edgeId: e.id,
        });
      }
    }
  }

  if (doc.meta.narrativeOrder?.length) {
    const seen = new Set<string>();
    for (const id of doc.meta.narrativeOrder) {
      const node = byId.get(id);
      if (!node) {
        issues.push({
          code: "narrative_order_unknown",
          message: `meta.narrativeOrder references missing node "${id}"`,
        });
        continue;
      }
      if (node.type !== "event") {
        issues.push({
          code: "narrative_order_not_event",
          message: `meta.narrativeOrder must list event nodes only ("${id}" is ${node.type})`,
          nodeId: id,
        });
      }
      if (seen.has(id)) {
        issues.push({
          code: "narrative_order_duplicate",
          message: `meta.narrativeOrder lists "${id}" more than once`,
          nodeId: id,
        });
      }
      seen.add(id);
    }
  }

  const workflowIds = new Set<string>();
  for (const workflow of doc.workflows) {
    if (workflowIds.has(workflow.id)) {
      issues.push({ code: "workflow_duplicate_id", message: `Duplicate workflow id "${workflow.id}"` });
    }
    workflowIds.add(workflow.id);
  }
  for (const workflow of doc.workflows) {
    for (const step of workflow.steps) {
      if ("event" in step) {
        const node = byId.get(step.event);
        if (!node) {
          issues.push({
            code: "workflow_unknown_event",
            message: `Workflow "${workflow.name}" references missing node "${step.event}"`,
          });
        } else if (node.type !== "event") {
          issues.push({
            code: "workflow_step_not_event",
            message: `Workflow "${workflow.name}" event step "${step.event}" is a ${node.type}, not an event`,
            nodeId: step.event,
          });
        }
      } else if (!workflowIds.has(step.workflow)) {
        issues.push({
          code: "workflow_unknown_workflow",
          message: `Workflow "${workflow.name}" calls missing workflow "${step.workflow}"`,
        });
      }
    }
  }
  // A workflow must not (transitively) call itself.
  const callees = new Map(
    doc.workflows.map((s) => [
      s.id,
      s.steps.flatMap((st) => ("workflow" in st ? [st.workflow] : [])),
    ]),
  );
  const reported = new Set<string>();
  const visit = (id: string, path: string[]) => {
    if (path.includes(id)) {
      const cycle = [...path.slice(path.indexOf(id)), id];
      const key = [...cycle].sort().join(">");
      if (!reported.has(key)) {
        reported.add(key);
        issues.push({
          code: "workflow_cycle",
          message: `Workflows call each other in a loop: ${cycle.join(" → ")}`,
        });
      }
      return;
    }
    for (const next of callees.get(id) ?? []) visit(next, [...path, id]);
  };
  for (const id of callees.keys()) visit(id, []);

  for (const lane of doc.streams) {
    const shape = lane.streamShape;
    if (!shape) continue;

    const eventIdsOnLane = new Set(
      doc.nodes.filter((n) => n.type === "event" && n.streamId === lane.id).map((n) => n.id),
    );

    const checkRef = (id: string, field: string) => {
      const node = byId.get(id);
      if (!node) {
        issues.push({
          code: "stream_shape_unknown_event",
          message: `Stream "${lane.name}" ${field} references missing node "${id}"`,
        });
        return;
      }
      if (node.type !== "event" || node.streamId !== lane.id) {
        issues.push({
          code: "stream_shape_wrong_stream",
          message: `Stream "${lane.name}" ${field} must reference an event on that stream`,
          nodeId: id,
        });
      }
    };

    for (const id of shape.entryOneOf ?? []) checkRef(id, "entryOneOf");
    for (const id of shape.exitOneOf ?? []) checkRef(id, "exitOneOf");

    if (shape.unorderedPool) {
      checkRef(shape.unorderedPool.afterEventId, "unorderedPool.afterEventId");
      for (const id of shape.unorderedPool.eventIds) checkRef(id, "unorderedPool.eventIds");
    }

    if (shape.layoutColumns) {
      for (const col of shape.layoutColumns) {
        for (const id of col) {
          if (!eventIdsOnLane.has(id)) {
            issues.push({
              code: "stream_shape_layout_column",
              message: `Stream "${lane.name}" layoutColumns references unknown event "${id}"`,
            });
          }
        }
      }
    }
  }

  for (const n of doc.nodes) {
    if (n.type === "command") {
      for (const eventId of n.produces) {
        const ev = byId.get(eventId);
        if (!ev) {
          issues.push({
            code: "missing_produced_event",
            message: `Command "${n.name}" produces unknown event id "${eventId}"`,
            nodeId: n.id,
          });
        } else if (ev.type !== "event") {
          issues.push({
            code: "produces_not_event",
            message: `Command "${n.name}" must produce events, not ${ev.type}`,
            nodeId: n.id,
          });
        }
      }
    }

    if (n.type === "dataTable") {
      for (const eventId of n.fedBy) {
        const ev = byId.get(eventId);
        if (!ev || ev.type !== "event") {
          issues.push({
            code: "data_table_fed_by_invalid",
            message: `Data table "${n.name}" fedBy must reference event nodes`,
            nodeId: n.id,
          });
        }
      }
    }

    if (n.type === "screen") {
      for (const b of n.bindings) {
        if (b.target.kind === "commandInput") {
          const cmd = byId.get(b.target.commandId);
          if (!cmd || cmd.type !== "command") {
            issues.push({
              code: "screen_binding_command",
              message: `Screen "${n.name}" binds to missing command`,
              nodeId: n.id,
            });
          }
        }
        if (b.target.kind === "dataTableField") {
          const view = byId.get(b.target.dataTableId);
          if (!view || view.type !== "dataTable") {
            issues.push({
              code: "screen_binding_data_table",
              message: `Screen "${n.name}" binds to missing data table`,
              nodeId: n.id,
            });
          }
        }
      }
    }
  }

  const events = doc.nodes.filter((n) => n.type === "event");
  const indicesByStream = new Map<string, Set<number>>();
  for (const e of events) {
    const set = indicesByStream.get(e.streamId) ?? new Set();
    if (set.has(e.timelineIndex)) {
      issues.push({
        code: "duplicate_timeline_index",
        message: `Two events on stream "${e.streamId}" share timelineIndex ${e.timelineIndex}`,
        nodeId: e.id,
      });
    }
    set.add(e.timelineIndex);
    indicesByStream.set(e.streamId, set);
  }

  return issues;
}
