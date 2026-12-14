import type { BlueprintDocument } from "@schema/document.js";
import { orderedNarrativeEventIds } from "../src/narrativeOrder.js";
import { DETAIL_EDGE_RELS } from "./graphIndex.js";

/** Nodes with more links than this (shared screens, big tables) are not walked through. */
const HUB_DEGREE = 9;
/** How many links away from the anchor to look. */
const MAX_DEPTH = 9;

/**
 * Suggest the events of a workflow starting from one node: follow the causal links
 * (produces, updates, observes, issues, rendersOn, redirectsTo) in both directions and collect the
 * events met on the way. It is a first draft to trim and reorder, not the answer: shared
 * screens and tables can pull in neighbours, which is why very connected nodes are not walked through.
 * Result is in the model's narrative order.
 */
export function suggestWorkflowEvents(doc: BlueprintDocument, anchorId: string): string[] {
  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };
  for (const e of doc.edges) if (DETAIL_EDGE_RELS.has(e.rel)) link(e.from, e.to);

  const kind = new Map(doc.nodes.map((n) => [n.id, n.type]));
  if (!kind.has(anchorId)) return [];

  const depth = new Map<string, number>([[anchorId, 0]]);
  const queue = [anchorId];
  while (queue.length) {
    const id = queue.shift()!;
    const d = depth.get(id)!;
    if (d >= MAX_DEPTH) continue;
    // An event ends the walk in that direction: its own workflow neighbours are the next event's job.
    if (id !== anchorId && kind.get(id) === "event") continue;
    const next = adj.get(id) ?? [];
    if (id !== anchorId && next.size > HUB_DEGREE) continue;
    for (const n of next) {
      if (depth.has(n)) continue;
      depth.set(n, d + 1);
      queue.push(n);
    }
  }

  const found = new Set(
    [...depth.keys()].filter((id) => kind.get(id) === "event"),
  );
  if (kind.get(anchorId) === "event") found.add(anchorId);
  return orderedNarrativeEventIds(doc).filter((id) => found.has(id));
}
