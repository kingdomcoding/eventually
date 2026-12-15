import type { BlueprintDocument } from "@schema/document.js";
import type { BlueprintNode } from "@schema/nodes.js";
import { workflowById, workflowEventIds, workflowEventOnlyIds } from "../src/workflows.js";

/**
 * Node ids that belong on screen when a workflow is the focus: its events plus the
 * commands, views, screens and bridges that directly serve them.
 * Deliberately tighter than `eventDetailCluster`, which also pulls in every UI node of the same context.
 * Events in `eventOnlyIds` are shown on their own: nothing is pulled in for them.
 */
export function workflowNodeIds(
  doc: BlueprintDocument,
  eventIds: readonly string[],
  eventOnlyIds: ReadonlySet<string> = new Set(),
): Set<string> {
  const ids = new Set<string>(eventIds);
  const events = new Set(eventIds.filter((id) => !eventOnlyIds.has(id)));
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));

  const commandIds = new Set<string>();
  for (const n of doc.nodes) {
    if (n.type === "command" && n.produces.some((id) => events.has(id))) {
      ids.add(n.id);
      commandIds.add(n.id);
    }
  }

  const tableIds = new Set<string>();
  for (const e of doc.edges) {
    if (e.rel === "updates" && events.has(e.from)) tableIds.add(e.to);
  }
  for (const n of doc.nodes) {
    if (n.type === "dataTable" && n.fedBy.some((id) => events.has(id))) tableIds.add(n.id);
  }
  for (const id of tableIds) ids.add(id);

  // Whatever issues those commands (screen or bridge).
  for (const e of doc.edges) {
    if (e.rel === "issues" && commandIds.has(e.to)) ids.add(e.from);
  }
  // Where those views are shown.
  for (const e of doc.edges) {
    if (e.rel === "rendersOn" && tableIds.has(e.from)) ids.add(e.to);
  }
  // Follow redirects from included UI (checkout page, return URLs, status page).
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of doc.edges) {
      if ((e.rel === "redirectsTo" || e.rel === "calls") && ids.has(e.from) && !ids.has(e.to)) {
        ids.add(e.to);
        grew = true;
      }
    }
  }
  // Redirect sources that point into included UI (e.g. the page that sends the customer out).
  for (const e of doc.edges) {
    if ((e.rel === "redirectsTo" || e.rel === "calls") && ids.has(e.to)) ids.add(e.from);
  }
  // Commands issued by redirect-landing bridges (record the return).
  for (const e of doc.edges) {
    if (e.rel === "issues" && ids.has(e.from) && byId.get(e.to)?.type === "command") {
      const cmd = byId.get(e.to) as BlueprintNode & { type: "command" };
      if (cmd.produces.some((id) => events.has(id))) ids.add(cmd.id);
    }
  }
  // The people and systems those bridges face.
  for (const e of doc.edges) {
    if (e.rel === "exchangesWith" && ids.has(e.from)) ids.add(e.to);
  }
  // A table an eventOnly event fills is still shown when an interface in the workflow reads it.
  const filledByEventOnly = (id: string) => {
    const n = byId.get(id);
    return n?.type === "dataTable" && n.fedBy.some((ev) => eventOnlyIds.has(ev));
  };
  for (const e of doc.edges) {
    if (e.rel === "observes" && ids.has(e.to) && filledByEventOnly(e.from)) ids.add(e.from);
  }
  // An event can fill tables for other workflows. A table whose readers are all automations outside this
  // workflow belongs to those workflows, not this one. (A page that shows a table is pulled in with it above.)
  for (const id of [...ids]) {
    if (byId.get(id)?.type !== "dataTable") continue;
    const readers = doc.edges.filter((e) => (e.rel === "observes" || e.rel === "rendersOn") && e.from === id);
    if (readers.length && readers.every((e) => e.rel === "observes" && !ids.has(e.to))) ids.delete(id);
  }
  return ids;
}

/**
 * Outside entities are only worth showing when something is presented to them or collected from them.
 * Drops the ones whose every link carries neither, along with those links.
 */
export function withoutDatalessExternals(doc: BlueprintDocument): BlueprintDocument {
  const hasData = new Set<string>();
  for (const e of doc.edges) {
    if (e.rel === "exchangesWith" && (e.presents?.length || e.collects?.length || e.writes?.length)) hasData.add(e.to);
  }
  const drop = new Set(doc.nodes.filter((n) => n.type === "external" && !hasData.has(n.id)).map((n) => n.id));
  if (!drop.size) return doc;
  return {
    ...doc,
    nodes: doc.nodes.filter((n) => !drop.has(n.id)),
    edges: doc.edges.filter((e) => !drop.has(e.from) && !drop.has(e.to)),
  };
}

/**
 * A copy of the document narrowed to one workflow, in that workflow's order.
 * Everything downstream (layout, focus, camera) then works on it unchanged: the workflow is a view
 * over the model, never a second copy of it.
 */
export function scopeDocumentToWorkflow(doc: BlueprintDocument, workflowId: string | null): BlueprintDocument {
  if (!workflowId || !workflowById(doc, workflowId)) return doc;
  const eventIds = workflowEventIds(doc, workflowId).filter((id) => doc.nodes.some((n) => n.id === id));
  const events = new Set(eventIds);
  const keep = workflowNodeIds(doc, eventIds, workflowEventOnlyIds(doc, workflowId));

  const nodes = doc.nodes
    .filter((n) => keep.has(n.id))
    .map((n): BlueprintNode => {
      if (n.type === "command") return { ...n, produces: n.produces.filter((id) => events.has(id)) };
      if (n.type === "dataTable") return { ...n, fedBy: n.fedBy.filter((id) => events.has(id)) };
      return n;
    });
  const edges = doc.edges.filter((e) => keep.has(e.from) && keep.has(e.to));

  return {
    ...doc,
    meta: { ...doc.meta, narrativeOrder: eventIds },
    nodes,
    edges,
  };
}
