import type { BlueprintDocument } from "@schema/document.js";
import type { BlueprintNode } from "@schema/nodes.js";
import { workflowIndexForEvent } from "../src/narrativeOrder.js";
import { EXTERNAL_LANE_LABEL } from "./streamLabels.js";
import {
  BAND_GAP,
  GAP_AFTER_COMMAND,
  INTER_COL_GAP,
  LANE_ROW_HEIGHT,
  MARGIN_X,
  MIN_COL_WIDTH,
  NODE_W,
  SCREEN_STAGGER_X,
  SLICE_PAD,
  STREAM_GUTTER,
  yForLaneRow,
  type LayoutResult,
  type NodePosition,
  type StreamRow,
} from "./layoutMetrics.js";

const TIMELINE_EVENTS_ROW_ID = "__timeline_events__";
export const TIMELINE_BRIDGES_ROW_ID = "__timeline_bridges__";

const BAND_ORDER = ["external", "ui", "commandView", "events"] as const;
export const TIMELINE_EXTERNAL_ROW_ID = "__timeline_external__";

function buildTimelineStreamRows(doc: BlueprintDocument): StreamRow[] {
  const rows: StreamRow[] = [];
  let y = 48;

  for (const band of BAND_ORDER) {
    if (band === "external") {
      // Only when the model has externals; models without them keep their old rows.
      if (!doc.nodes.some((n) => n.type === "external")) continue;
      rows.push({
        id: TIMELINE_EXTERNAL_ROW_ID,
        name: EXTERNAL_LANE_LABEL,
        band: "external",
        order: 0,
        y,
        yLine: y + LANE_ROW_HEIGHT,
        height: LANE_ROW_HEIGHT,
      });
      y += LANE_ROW_HEIGHT + BAND_GAP;
      continue;
    }
    if (band === "events") {
      rows.push({
        id: TIMELINE_EVENTS_ROW_ID,
        name: "Outcomes",
        band: "events",
        order: 0,
        y,
        yLine: y + LANE_ROW_HEIGHT,
        height: LANE_ROW_HEIGHT,
      });
      y += LANE_ROW_HEIGHT + BAND_GAP;
      continue;
    }

    if (band === "ui") {
      rows.push({
        id: TIMELINE_BRIDGES_ROW_ID,
        name: "Interfaces",
        band: "ui",
        order: 0,
        y,
        yLine: y + LANE_ROW_HEIGHT,
        height: LANE_ROW_HEIGHT,
      });
      y += LANE_ROW_HEIGHT + BAND_GAP;
      continue;
    }

    if (band === "commandView") {
      const lanes = doc.streams.filter((s) => s.band === band).sort((a, b) => a.order - b.order);
      const lane = lanes[0];
      if (lane) {
        rows.push({
          id: lane.id,
          name: "Commands · Data Tables",
          band: lane.band,
          order: lane.order,
          y,
          yLine: y + LANE_ROW_HEIGHT,
          height: LANE_ROW_HEIGHT,
        });
        y += LANE_ROW_HEIGHT + BAND_GAP;
      }
      continue;
    }
  }

  return rows;
}

function producingCommand(doc: BlueprintDocument, eventId: string) {
  return doc.nodes.find((n) => n.type === "command" && n.produces.includes(eventId));
}

/** An event whose only link is feeding a data table. It sits under that table instead of opening a column. */
function isParkedWithTable(doc: BlueprintDocument, eventId: string): boolean {
  if (producingCommand(doc, eventId)) return false;
  const touching = doc.edges.filter((e) => e.from === eventId || e.to === eventId);
  return touching.length > 0 && touching.every((e) => e.rel === "updates" && e.from === eventId);
}

function commandIssuedFromScreen(
  doc: BlueprintDocument,
  screen: BlueprintNode & { type: "screen" },
): string | undefined {
  for (const n of doc.nodes) {
    if (n.type !== "bridge" || !n.parents?.includes(screen.name)) continue;
    const issue = doc.edges.find((e) => e.rel === "issues" && e.from === n.id);
    if (issue) return issue.to;
  }
  return doc.edges.find((e) => e.rel === "issues" && e.from === screen.id)?.to;
}

/** A table's link to the interface that uses it: shown on a page (`rendersOn`) or read by an automation (`observes`). */
function isTableReadBy(rel: string): boolean {
  return rel === "rendersOn" || rel === "observes";
}

/**
 * Tables that feed a bridge issuing this command — sit immediately before it (e.g. Which MMDP Cohort Window Can I Get A License For? → Available
 * License Cards, or Cohort Window Prices → Paystack Payment Initiator).
 */
function catalogViewsBeforeCommand(
  doc: BlueprintDocument,
  commandId: string,
): Array<BlueprintNode & { type: "dataTable" }> {
  const out: Array<BlueprintNode & { type: "dataTable" }> = [];
  for (const view of doc.nodes) {
    if (view.type !== "dataTable") continue;
    // A table that feeds several commands (one per button) sits before the earliest of them only.
    if (commandsFedByTable(doc, view.id)[0] === commandId) out.push(view);
  }
  return out;
}

/** Commands issued by the bridges a table feeds, earliest on the timeline first. */
function commandsFedByTable(doc: BlueprintDocument, tableId: string): string[] {
  const ids = new Set<string>();
  for (const e of doc.edges) {
    if (!isTableReadBy(e.rel) || e.from !== tableId) continue;
    if (doc.nodes.find((n) => n.id === e.to)?.type !== "bridge") continue;
    for (const issue of doc.edges) if (issue.rel === "issues" && issue.from === e.to) ids.add(issue.to);
  }
  const indexOf = (commandId: string) => {
    const cmd = doc.nodes.find((n) => n.id === commandId);
    const evtId = cmd?.type === "command" ? cmd.produces[0] : undefined;
    return evtId ? workflowIndexForEvent(doc, evtId) : Number.POSITIVE_INFINITY;
  };
  return [...ids].filter((id) => doc.nodes.some((n) => n.id === id && n.type === "command")).sort((a, b) => indexOf(a) - indexOf(b));
}

function viewsPrecedingAnyCommand(doc: BlueprintDocument): Set<string> {
  const ids = new Set<string>();
  for (const n of doc.nodes) {
    if (n.type !== "command") continue;
    for (const view of catalogViewsBeforeCommand(doc, n.id)) ids.add(view.id);
  }
  return ids;
}

function anchorEventForDataTable(
  doc: BlueprintDocument,
  view: BlueprintNode & { type: "dataTable" },
  events: Array<BlueprintNode & { type: "event" }>,
): (BlueprintNode & { type: "event" }) | undefined {
  const candidates = view.fedBy
    .map((id) => events.find((e) => e.id === id))
    .filter(Boolean) as Array<BlueprintNode & { type: "event" }>;
  if (!candidates.length) return undefined;
  return candidates.sort(
    (a, b) => workflowIndexForEvent(doc, b.id) - workflowIndexForEvent(doc, a.id),
  )[0];
}

function workflowIndexForCatalogView(
  doc: BlueprintDocument,
  view: BlueprintNode & { type: "dataTable" },
  events: Array<BlueprintNode & { type: "event" }>,
): number | undefined {
  // Earliest command the table feeds through a bridge.
  const earliest = commandsFedByTable(doc, view.id)
    .map((id) => doc.nodes.find((n) => n.id === id))
    .map((cmd) => (cmd?.type === "command" ? events.find((e) => e.id === cmd.produces[0]) : undefined))
    .find(Boolean);
  if (earliest) return workflowIndexForEvent(doc, earliest.id);
  for (const edge of doc.edges) {
    if (!isTableReadBy(edge.rel) || edge.from !== view.id) continue;
    const target = doc.nodes.find((n) => n.id === edge.to);
    let cmdId: string | undefined;
    if (target?.type === "bridge") {
      cmdId = doc.edges.find((e) => e.rel === "issues" && e.from === target.id)?.to;
    } else if (target?.type === "screen") {
      cmdId = commandIssuedFromScreen(doc, target);
    }
    const cmd = cmdId ? doc.nodes.find((n) => n.id === cmdId && n.type === "command") : undefined;
    const evtId = cmd?.type === "command" ? cmd.produces[0] : undefined;
    const evt = evtId ? events.find((e) => e.id === evtId) : undefined;
    if (evt) return workflowIndexForEvent(doc, evt.id);
  }
  return undefined;
}

function columnContentWidthAtWorkflowIndex(
  doc: BlueprintDocument,
  workflowIndex: number,
  events: Array<BlueprintNode & { type: "event" }>,
  viewsByAnchor: Map<string, BlueprintNode[]>,
  maxScreensAtSi: Map<number, number>,
): number {
  let need = NODE_W;

  for (const event of events) {
    if (workflowIndexForEvent(doc, event.id) !== workflowIndex) continue;
    const cmd = producingCommand(doc, event.id);
    const pre = cmd ? catalogViewsBeforeCommand(doc, cmd.id) : [];
    const fan = viewsByAnchor.get(event.id) ?? [];
    const span =
      pre.length * (NODE_W + GAP_AFTER_COMMAND) +
      NODE_W +
      (fan.length ? GAP_AFTER_COMMAND + fan.length * (NODE_W + GAP_AFTER_COMMAND) : 0);
    need = Math.max(need, span);
  }

  const stack = maxScreensAtSi.get(workflowIndex) ?? 0;
  if (stack > 1) {
    need = Math.max(need, NODE_W + (stack - 1) * SCREEN_STAGGER_X);
  }

  for (const n of doc.nodes) {
    if (n.type !== "command") continue;
    const producesEvt = n.produces
      .map((id) => events.find((e) => e.id === id))
      .find((e) => e && workflowIndexForEvent(doc, e.id) === workflowIndex);
    if (producesEvt) need = Math.max(need, NODE_W);
  }

  return Math.max(MIN_COL_WIDTH, need + SLICE_PAD);
}

/** A page that holds an element calling a route, and is otherwise placed by nothing: it opens the flow, one column before that element. */
function isFlowOpeningScreen(doc: BlueprintDocument, screen: BlueprintNode): boolean {
  if (screen.type !== "screen" || screen.layout) return false;
  if (doc.edges.some((e) => (e.rel === "issues" && e.from === screen.id) || (e.rel === "rendersOn" && e.to === screen.id))) return false;
  return doc.nodes.some(
    (b) => b.type === "bridge" && b.parents?.includes(screen.name) && doc.edges.some((e) => e.rel === "calls" && e.from === b.id),
  );
}

/** Workflow columns whose command is issued by a route that a page element calls: that element needs a column before it (and its page one more). */
function callerLeadInWorkflowIndices(
  doc: BlueprintDocument,
  events: Array<BlueprintNode & { type: "event" }>,
): Map<number, number> {
  const out = new Map<number, number>();
  for (const call of doc.edges) {
    if (call.rel !== "calls") continue;
    const issue = doc.edges.find((e) => e.rel === "issues" && e.from === call.to);
    const cmd = issue && doc.nodes.find((x) => x.id === issue.to && x.type === "command");
    const evtId = cmd?.type === "command" ? cmd.produces[0] : undefined;
    const evt = evtId ? events.find((e) => e.id === evtId) : undefined;
    if (!evt) continue;
    const caller = doc.nodes.find((n) => n.id === call.from);
    const opensFlow = caller?.type === "bridge" && doc.nodes.some((n) => isFlowOpeningScreen(doc, n) && caller.parents?.includes(n.name));
    const si = workflowIndexForEvent(doc, evt.id);
    out.set(si, Math.max(out.get(si) ?? 0, opensFlow ? 2 : 1));
  }
  return out;
}

function buildWorkflowX(
  doc: BlueprintDocument,
  events: Array<BlueprintNode & { type: "event" }>,
  viewsByAnchor: Map<string, BlueprintNode[]>,
  maxScreensAtSi: Map<number, number>,
  workflowIndices: number[],
): (workflowIndex: number) => number {
  const xAt = new Map<number, number>();
  const leadIn = callerLeadInWorkflowIndices(doc, events);
  let x = STREAM_GUTTER + MARGIN_X;
  for (const si of workflowIndices) {
    x += (leadIn.get(si) ?? 0) * SCREEN_STAGGER_X;
    xAt.set(si, x);
    x += columnContentWidthAtWorkflowIndex(doc, si, events, viewsByAnchor, maxScreensAtSi) + INTER_COL_GAP;
  }
  const fallback = xAt.get(workflowIndices[0] ?? 0) ?? STREAM_GUTTER + MARGIN_X;
  return (workflowIndex: number) => xAt.get(workflowIndex) ?? fallback;
}

function screenWorkflowIndex(
  doc: BlueprintDocument,
  n: BlueprintNode,
  events: Array<BlueprintNode & { type: "event" }>,
): number {
  const issue = doc.edges.find((e) => e.rel === "issues" && e.from === n.id);
  if (issue) {
    const cmd = doc.nodes.find((x) => x.id === issue.to && x.type === "command");
    const evtId = cmd?.type === "command" ? cmd.produces[0] : undefined;
    const evt = evtId ? events.find((e) => e.id === evtId) : undefined;
    return evt ? workflowIndexForEvent(doc, evt.id) : 0;
  }
  const render = doc.edges.find((e) => e.rel === "rendersOn" && e.to === n.id);
  if (render) {
    const view = doc.nodes.find((x) => x.id === render.from && x.type === "dataTable");
    if (view?.type === "dataTable") {
      const anchor = anchorEventForDataTable(doc, view, events);
      if (anchor) return workflowIndexForEvent(doc, anchor.id);
      const catalogSi = workflowIndexForCatalogView(doc, view, events);
      if (catalogSi !== undefined) return catalogSi;
    }
  }
  const inSlice = doc.nodes.filter((x) => x.contextId === n.contextId);
  const evt = inSlice.find((x) => x.type === "event");
  if (evt?.type === "event") return workflowIndexForEvent(doc, evt.id);

  // Modality-only slices (e.g. Paystack checkout) may have views/screens but no events.
  // Anchor UI to the view's fedBy event, or to a sibling screen that renders a view.
  for (const sibling of inSlice) {
    if (sibling.type === "dataTable") {
      const anchor = anchorEventForDataTable(doc, sibling, events);
      if (anchor) return workflowIndexForEvent(doc, anchor.id);
    }
  }
  for (const sibling of inSlice) {
    if (sibling.type !== "screen") continue;
    const siblingRender = doc.edges.find((e) => e.rel === "rendersOn" && e.to === sibling.id);
    if (!siblingRender) continue;
    const view = doc.nodes.find((x) => x.id === siblingRender.from && x.type === "dataTable");
    if (view?.type === "dataTable") {
      const anchor = anchorEventForDataTable(doc, view, events);
      if (anchor) return workflowIndexForEvent(doc, anchor.id);
    }
  }
  return 0;
}

function maxScreensPerWorkflowIndex(
  doc: BlueprintDocument,
  events: Array<BlueprintNode & { type: "event" }>,
): Map<number, number> {
  const countAtSi = new Map<number, number>();
  for (const n of doc.nodes) {
    if (n.type !== "screen" && n.type !== "bridge") continue;
    const si = screenWorkflowIndex(doc, n, events);
    countAtSi.set(si, (countAtSi.get(si) ?? 0) + 1);
  }
  return countAtSi;
}

export function computeTimelineLayout(doc: BlueprintDocument): LayoutResult {
  const streamRows = buildTimelineStreamRows(doc);
  const yByStream = new Map(streamRows.map((r) => [r.id, r.y]));
  const yUi = streamRows.find((r) => r.band === "ui")?.y ?? 48;
  const yMid = streamRows.find((r) => r.band === "commandView")?.y ?? 220;
  const yEvt = streamRows.find((r) => r.band === "events")?.y ?? 400;
  const yMidPlaced = yForLaneRow(yMid);
  const yEventPlaced = yForLaneRow(yEvt);

  const positions = new Map<string, NodePosition>();
  const events = doc.nodes.filter(
    (n): n is BlueprintNode & { type: "event" } => n.type === "event",
  );

  const views = doc.nodes.filter(
    (n): n is BlueprintNode & { type: "dataTable" } => n.type === "dataTable",
  );

  const precedingViewIds = viewsPrecedingAnyCommand(doc);
  const parkedEventIds = new Set(
    events.filter((event) => isParkedWithTable(doc, event.id)).map((event) => event.id),
  );
  const viewsByAnchor = new Map<string, BlueprintNode[]>();
  for (const view of views) {
    // UI-fed tables sit before their command; don't also fan them after a fedBy event.
    if (precedingViewIds.has(view.id)) continue;
    const anchor = anchorEventForDataTable(doc, view, events);
    // A table fed only by a parked event sits with the other tables of its bridge.
    const key = !anchor || parkedEventIds.has(anchor.id) ? "orphan" : anchor.id;
    if (!viewsByAnchor.has(key)) viewsByAnchor.set(key, []);
    viewsByAnchor.get(key)!.push(view);
  }

  // A table with no feeding event still sits beside a table that feeds the same bridge.
  const anchorOf = new Map<string, string>();
  for (const [key, list] of viewsByAnchor) {
    if (key === "orphan") continue;
    for (const view of list) anchorOf.set(view.id, key);
  }
  const stillOrphan: BlueprintNode[] = [];
  for (const view of viewsByAnchor.get("orphan") ?? []) {
    const autoId = doc.edges.find((e) => e.rel === "observes" && e.from === view.id)?.to;
    const siblingId = autoId
      ? [...anchorOf.keys()].find((id) =>
          doc.edges.some((e) => e.rel === "observes" && e.from === id && e.to === autoId),
        )
      : undefined;
    const key = siblingId ? anchorOf.get(siblingId) : undefined;
    if (!key) {
      stillOrphan.push(view);
      continue;
    }
    viewsByAnchor.get(key)!.push(view);
    anchorOf.set(view.id, key);
  }
  if (stillOrphan.length) viewsByAnchor.set("orphan", stillOrphan);
  else viewsByAnchor.delete("orphan");

  // Keep a fed table beside a neighbor without pulling its source event over.
  const sitAfter: Array<[string, string]> = [];
  for (const [viewId, afterId] of sitAfter) {
    let moved: BlueprintNode | undefined;
    for (const list of viewsByAnchor.values()) {
      const index = list.findIndex((item) => item.id === viewId);
      if (index < 0) continue;
      moved = list.splice(index, 1)[0];
      break;
    }
    if (!moved) continue;
    for (const list of viewsByAnchor.values()) {
      const after = list.findIndex((item) => item.id === afterId);
      if (after < 0) continue;
      list.splice(after + 1, 0, moved);
      break;
    }
  }

  const workflowIndices = [
    ...new Set(
      events.filter((e) => !parkedEventIds.has(e.id)).map((e) => workflowIndexForEvent(doc, e.id)),
    ),
  ].sort((a, b) => a - b);
  const maxScreensAtSi = maxScreensPerWorkflowIndex(doc, events);
  const xAtWorkflow = buildWorkflowX(doc, events, viewsByAnchor, maxScreensAtSi, workflowIndices);

  const screenSlot = new Map<string, number>();

  const screensRowY = yByStream.get(TIMELINE_BRIDGES_ROW_ID) ?? yUi;

  function placeScreen(id: string, baseX: number, workflowIndex: number) {
    const key = `${workflowIndex}|${Math.round(baseX)}`;
    const idx = screenSlot.get(key) ?? 0;
    screenSlot.set(key, idx + 1);
    positions.set(id, { x: baseX + idx * SCREEN_STAGGER_X, y: yForLaneRow(screensRowY) });
  }

  const placedCatalogIds = new Set<string>();

  for (const event of events) {
    if (parkedEventIds.has(event.id)) continue;
    const si = workflowIndexForEvent(doc, event.id);
    const anchorX = xAtWorkflow(si);
    const cmd = producingCommand(doc, event.id);
    const pre = cmd ? catalogViewsBeforeCommand(doc, cmd.id) : [];

    pre.forEach((view, i) => {
      positions.set(view.id, {
        x: anchorX + i * (NODE_W + GAP_AFTER_COMMAND),
        y: yMidPlaced,
      });
      placedCatalogIds.add(view.id);
    });

    const cmdX = anchorX + pre.length * (NODE_W + GAP_AFTER_COMMAND);
    if (cmd) {
      positions.set(cmd.id, { x: cmdX, y: yMidPlaced });
    }
    positions.set(event.id, { x: cmdX, y: yEventPlaced });

    const fan = viewsByAnchor.get(event.id) ?? [];
    const viewStartX = cmdX + NODE_W + GAP_AFTER_COMMAND;
    fan.forEach((view, i) => {
      positions.set(view.id, {
        x: viewStartX + i * (NODE_W + GAP_AFTER_COMMAND),
        y: yMidPlaced,
      });
    });
  }

  for (const eventId of parkedEventIds) {
    const fed = doc.edges.find((e) => e.rel === "updates" && e.from === eventId);
    const tablePos = fed ? positions.get(fed.to) : undefined;
    if (!tablePos) continue;
    positions.set(eventId, { x: tablePos.x, y: yEventPlaced });
  }

  for (const view of viewsByAnchor.get("orphan") ?? []) {
    if (placedCatalogIds.has(view.id)) continue;
    const catalogSi = workflowIndexForCatalogView(doc, view, events);
    if (catalogSi !== undefined) {
      positions.set(view.id, {
        x: xAtWorkflow(catalogSi),
        y: yMidPlaced,
      });
      continue;
    }
    positions.set(view.id, { x: xAtWorkflow(0) + NODE_W + GAP_AFTER_COMMAND, y: yMidPlaced });
  }

  /** Screens that only receive redirects (no issues) — place after redirect sources. */
  const redirectLandingUi: BlueprintNode[] = [];
  const flowOpeningUi: BlueprintNode[] = [];

  for (const n of doc.nodes) {
    if (n.layout) {
      positions.set(n.id, n.layout);
      continue;
    }
    if (n.type === "screen" || n.type === "bridge") {
      // A page element that calls an app route sits one column before the route, which sits over its command.
      const callee = doc.edges.find((e) => e.rel === "calls" && e.from === n.id)?.to;
      const issue = doc.edges.find((e) => e.rel === "issues" && e.from === (callee ?? n.id));
      if (issue) {
        const cmdPos = positions.get(issue.to);
        const cmd = doc.nodes.find((x) => x.id === issue.to && x.type === "command");
        const evtId =
          cmd?.type === "command"
            ? cmd.produces[0]
            : undefined;
        const si = evtId ? workflowIndexForEvent(doc, evtId) : 0;
        placeScreen(n.id, (cmdPos?.x ?? xAtWorkflow(si)) - (callee ? SCREEN_STAGGER_X : 0), si);
        continue;
      }
      // An app route that a redirect lands on follows the redirect, even when it reads a table.
      if (n.type === "bridge" && n.appRoute && doc.edges.some((e) => e.rel === "redirectsTo" && e.to === n.id)) {
        redirectLandingUi.push(n);
        continue;
      }
      const render = doc.edges.find((e) => e.rel === "rendersOn" && e.to === n.id);
      if (render) {
        const viewPos = positions.get(render.from);
        const si = screenWorkflowIndex(doc, n, events);
        placeScreen(n.id, viewPos?.x ?? xAtWorkflow(0), si);
        continue;
      }
      if (isFlowOpeningScreen(doc, n)) {
        flowOpeningUi.push(n);
        continue;
      }
      const isRedirectLanding = doc.edges.some((e) => e.rel === "redirectsTo" && e.to === n.id);
      if (isRedirectLanding) {
        redirectLandingUi.push(n);
        continue;
      }
      // Orphan UI in a modality slice: sit with the slice's view (payment page column).
      const viewInSlice = doc.nodes.find(
        (x) => x.contextId === n.contextId && x.type === "dataTable",
      );
      const si = screenWorkflowIndex(doc, n, events);
      if (viewInSlice) {
        const viewPos = positions.get(viewInSlice.id);
        placeScreen(n.id, viewPos?.x ?? xAtWorkflow(si), si);
        continue;
      }
      placeScreen(n.id, xAtWorkflow(si), si);
    }
  }

  // A page that opens the flow sits one column before the element it holds that starts the flow.
  for (const n of flowOpeningUi) {
    const heldX = doc.nodes
      .filter((b) => b.type === "bridge" && b.parents?.includes(n.name))
      .map((b) => positions.get(b.id)?.x)
      .filter((x): x is number => x !== undefined);
    placeScreen(n.id, (heldX.length ? Math.min(...heldX) : xAtWorkflow(0)) - SCREEN_STAGGER_X, screenWorkflowIndex(doc, n, events));
  }

  for (const n of redirectLandingUi) {
    const sources = doc.edges.filter((e) => e.rel === "redirectsTo" && e.to === n.id);
    let maxSourceX = 0;
    for (const edge of sources) {
      const sourcePos = positions.get(edge.from);
      if (sourcePos) maxSourceX = Math.max(maxSourceX, sourcePos.x);
    }
    const si = screenWorkflowIndex(doc, n, events);
    placeScreen(n.id, maxSourceX + SCREEN_STAGGER_X, si);
  }

  placeExternals(doc, positions, yForLaneRow(yByStream.get(TIMELINE_EXTERNAL_ROW_ID) ?? 48));

  return { positions, streamRows };
}

/**
 * Externals sit above the bridges that face them, centered on those bridges' x and nudged
 * right where two would overlap. Uses the document's own layout when a node has one.
 */
function placeExternals(
  doc: BlueprintDocument,
  positions: Map<string, NodePosition>,
  y: number,
): void {
  const wanted: Array<{ id: string; x: number }> = [];
  for (const n of doc.nodes) {
    if (n.type !== "external") continue;
    if (n.layout) {
      positions.set(n.id, n.layout);
      continue;
    }
    const xs = doc.edges
      .filter((e) => e.rel === "exchangesWith" && e.to === n.id)
      .map((e) => positions.get(e.from)?.x)
      .filter((x): x is number => x !== undefined);
    const mid = xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : 0;
    wanted.push({ id: n.id, x: mid });
  }
  wanted.sort((a, b) => a.x - b.x);
  let minX = -Infinity;
  for (const w of wanted) {
    const x = Math.max(w.x, minX);
    positions.set(w.id, { x, y });
    minX = x + NODE_W + 24;
  }
}

export { TIMELINE_EVENTS_ROW_ID };
