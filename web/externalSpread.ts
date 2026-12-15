import type { BlueprintDocument } from "@schema/document.js";
import { BOX_GAP, EVENT_GAP, type OutcomeBox } from "./outcomes";
import { INTER_COL_GAP, NODE_W, type NodePosition } from "./layoutMetrics";

type Size = { width: number; height: number };

/**
 * Each interface's users and integrations sit side by side, as one group centered right over it, so their links
 * run straight up. When a group is wider than the room its interface has, the interface's column and everything
 * after it moves right to make room, instead of the group sliding off sideways. Runs after packing, on real widths.
 * An outside entity shared by several interfaces (an internal service many use) stays where it is.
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
  const callers = new Map<string, number>();
  for (const ids of byBridge.values()) for (const id of ids) callers.set(id, (callers.get(id) ?? 0) + 1);
  const KIND_ORDER = ["person", "system", "webhook", "api", "internalService", "session"];
  const kindRank = (id: string) => {
    const n = doc.nodes.find((node) => node.id === id);
    const i = n?.type === "external" ? KIND_ORDER.indexOf(n.kind ?? "") : -1;
    return i < 0 ? 0 : i;
  };
  const next = new Map(positions);
  const settled = new Set<string>();
  let rightEdge = Number.NEGATIVE_INFINITY;
  const bridges = [...byBridge.keys()].sort((a, b) => positions.get(a)!.x - positions.get(b)!.x);
  for (const bridgeId of bridges) {
    const own = byBridge.get(bridgeId)!.filter((id) => callers.get(id) === 1);
    if (!own.length) continue;
    // Same order everywhere: users first, then systems and APIs, internal services, the session last.
    const ordered = [...own].sort((a, b) => kindRank(a) - kindRank(b) || next.get(a)!.x - next.get(b)!.x);
    const total = ordered.reduce((sum, id) => sum + widthOf(id), 0) + (ordered.length - 1) * INTER_COL_GAP;
    const bridge = next.get(bridgeId)!;
    let left = bridge.x + widthOf(bridgeId) / 2 - total / 2;
    const shortBy = rightEdge + INTER_COL_GAP - left;
    if (shortBy > 0) {
      // Make room: this interface's column and every card after it move right together.
      const from = bridge.x;
      for (const [id, at] of next) if (!settled.has(id) && at.x >= from) next.set(id, { ...at, x: at.x + shortBy });
      left += shortBy;
    }
    let x = left;
    for (const id of ordered) {
      next.set(id, { ...next.get(id)!, x });
      settled.add(id);
      x += widthOf(id) + INTER_COL_GAP;
    }
    rightEdge = Math.max(rightEdge, x - INTER_COL_GAP);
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
  }
  // Whatever issues several commands stands over the middle of them, plain commands included. An issuer of
  // one command with outcomes stands over that command, which already sits over its events.
  const boxed = new Set(boxes.map((b) => b.commandId));
  const issued = new Map<string, string[]>();
  for (const e of doc.edges) {
    if (e.rel === "issues") issued.set(e.from, [...(issued.get(e.from) ?? []), e.to]);
  }
  for (const [id, commandIds] of issued) {
    if (commandIds.length < 2 && !commandIds.some((c) => boxed.has(c))) continue;
    const centres = commandIds.flatMap((c) => {
      const p = next.get(c);
      return p ? [p.x + widthOf(c) / 2] : [];
    });
    const p = next.get(id);
    if (p && centres.length) next.set(id, { ...p, x: centres.reduce((x, y) => x + y, 0) / centres.length - widthOf(id) / 2 });
  }
  return next;
}

/**
 * Each command's outcome boxes sit as one tidy row: cards close together (a small gap inside a box, a larger one
 * between boxes, however far packing pushed them), all with the same top. Runs after packing, before centring.
 */
export function tidyOutcomeGroups(
  positions: Map<string, NodePosition>,
  sizes: ReadonlyMap<string, Size>,
  boxes: readonly OutcomeBox[],
): Map<string, NodePosition> {
  const next = new Map(positions);
  const widthOf = (id: string) => sizes.get(id)?.width ?? NODE_W;
  for (const commandId of new Set(boxes.map((b) => b.commandId))) {
    const list = boxes.filter((b) => b.commandId === commandId);
    const all = list.flatMap((b) => b.eventIds).filter((id) => positions.has(id));
    if (!all.length) continue;
    const top = Math.min(...all.map((id) => positions.get(id)!.y));
    let x = Math.min(...all.map((id) => positions.get(id)!.x));
    for (const box of list) {
      const ids = box.eventIds.filter((id) => positions.has(id));
      ids.forEach((id, i) => {
        next.set(id, { ...positions.get(id)!, x, y: top });
        x += widthOf(id) + (i === ids.length - 1 ? BOX_GAP : EVENT_GAP);
      });
    }
  }
  return next;
}

/**
 * A data table that feeds one of the app's own routes sits right under the first of them, so the table and what it
 * feeds read as one pair. Left where it is if that spot is already taken.
 */
export function placeTablesUnderRoutes(
  doc: BlueprintDocument,
  positions: Map<string, NodePosition>,
  sizes: ReadonlyMap<string, Size>,
): Map<string, NodePosition> {
  const next = new Map(positions);
  const widthOf = (id: string) => sizes.get(id)?.width ?? NODE_W;
  const heightOf = (id: string) => sizes.get(id)?.height ?? 160;
  for (const table of doc.nodes) {
    if (table.type !== "dataTable") continue;
    const routes = doc.edges
      .filter((e) => e.rel === "observes" && e.from === table.id)
      .map((e) => doc.nodes.find((n) => n.id === e.to))
      .filter((n): n is Extract<typeof n, { type: "bridge" }> & {} => n?.type === "bridge" && Boolean(n.appRoute));
    if (!routes.length) continue;
    const route = next.get(routes[0]!.id);
    const at = next.get(table.id);
    if (!route || !at) continue;
    const x = route.x + widthOf(routes[0]!.id) / 2 - widthOf(table.id) / 2;
    const taken = [...next.entries()].some(([id, p]) => {
      if (id === table.id) return false;
      const w = widthOf(id);
      const h = heightOf(id);
      return p.x < x + widthOf(table.id) && x < p.x + w && p.y < at.y + heightOf(table.id) && at.y < p.y + h;
    });
    if (!taken) next.set(table.id, { ...at, x });
  }
  return next;
}
