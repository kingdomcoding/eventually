import type { BlueprintDocument } from "@schema/document.js";
import type { OutcomeBox } from "./outcomes";
import { INTER_COL_GAP, NODE_W, type NodePosition } from "./layoutMetrics";

type Size = { width: number; height: number };

/**
 * Outside entities that face the same bridge sit side by side, as one group centered over that bridge,
 * so none of them looks like the bridge's only partner. Runs after packing, on real card widths.
 * A lone entity is left where it is.
 */
export function centerExternalGroups(
  doc: BlueprintDocument,
  positions: Map<string, NodePosition>,
  sizes: ReadonlyMap<string, Size>,
): Map<string, NodePosition> {
  const widthOf = (id: string) => sizes.get(id)?.width ?? NODE_W;
  const byBridge = new Map<string, string[]>();
  for (const e of doc.edges) {
    if (e.rel !== "exchangesWith") continue;
    if (!positions.has(e.to) || !positions.has(e.from)) continue;
    byBridge.set(e.from, [...(byBridge.get(e.from) ?? []), e.to]);
  }
  const next = new Map(positions);
  for (const [bridgeId, ids] of byBridge) {
    if (ids.length < 2) continue;
    const ordered = [...ids].sort((a, b) => positions.get(a)!.x - positions.get(b)!.x);
    const total = ordered.reduce((sum, id) => sum + widthOf(id), 0) + (ordered.length - 1) * INTER_COL_GAP;
    const bridge = positions.get(bridgeId)!;
    const centre = bridge.x + widthOf(bridgeId) / 2;
    let x = centre - total / 2;
    for (const id of ordered) {
      next.set(id, { ...positions.get(id)!, x });
      x += widthOf(id) + INTER_COL_GAP;
    }
  }
  return next;
}


/**
 * Outside entities beyond the first one facing a bridge. They take no column of their own while packing
 * (centerExternalGroups seats them beside the first afterward), so they do not push the page's cards apart.
 */
export function secondaryExternalIds(doc: BlueprintDocument): Set<string> {
  const seen = new Set<string>();
  const secondary = new Set<string>();
  const byBridge = new Map<string, string[]>();
  for (const e of doc.edges) {
    if (e.rel !== "exchangesWith") continue;
    byBridge.set(e.from, [...(byBridge.get(e.from) ?? []), e.to]);
  }
  for (const ids of byBridge.values()) {
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (id !== ids[0]) secondary.add(id);
    }
  }
  return secondary;
}

/** A command with outcome boxes, and the cards that issue it: they take no column of their own while packing. */
export function commandCardIds(doc: BlueprintDocument, boxes: readonly OutcomeBox[]): Set<string> {
  const ids = new Set<string>();
  for (const commandId of new Set(boxes.map((b) => b.commandId))) {
    ids.add(commandId);
    for (const e of doc.edges) if (e.rel === "issues" && e.to === commandId) ids.add(e.from);
  }
  return ids;
}

/**
 * Each command with outcome boxes, and what issues it, sits over the middle of its events, so the command
 * stands squarely over its group instead of over one event with others trailing off to a side.
 * Runs after packing, on real card widths.
 */
export function centerCommandsOverEvents(
  doc: BlueprintDocument,
  positions: Map<string, NodePosition>,
  sizes: ReadonlyMap<string, Size>,
  boxes: readonly OutcomeBox[],
): Map<string, NodePosition> {
  const next = new Map(positions);
  const widthOf = (id: string) => sizes.get(id)?.width ?? NODE_W;
  const issuerCentres = new Map<string, number[]>();
  for (const commandId of new Set(boxes.map((b) => b.commandId))) {
    const eventIds = boxes.filter((b) => b.commandId === commandId).flatMap((b) => b.eventIds);
    const spans = eventIds.flatMap((id) => {
      const p = positions.get(id);
      return p ? [{ left: p.x, right: p.x + widthOf(id) }] : [];
    });
    if (!spans.length) continue;
    const centre = (Math.min(...spans.map((s) => s.left)) + Math.max(...spans.map((s) => s.right))) / 2;
    const command = next.get(commandId);
    if (command) next.set(commandId, { ...command, x: centre - widthOf(commandId) / 2 });
    for (const e of doc.edges) {
      if (e.rel === "issues" && e.to === commandId) issuerCentres.set(e.from, [...(issuerCentres.get(e.from) ?? []), centre]);
    }
  }
  // Whatever issues several commands stands over the middle of them, plain commands included.
  const boxed = new Set(boxes.map((b) => b.commandId));
  for (const [id, centres] of issuerCentres) {
    for (const e of doc.edges) {
      if (e.rel !== "issues" || e.from !== id || boxed.has(e.to)) continue;
      const p = positions.get(e.to);
      if (p) centres.push(p.x + widthOf(e.to) / 2);
    }
    const p = next.get(id);
    if (p) next.set(id, { ...p, x: centres.reduce((a, b) => a + b, 0) / centres.length - widthOf(id) / 2 });
  }
  return next;
}
