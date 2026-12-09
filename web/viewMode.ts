import type { BlueprintDocument } from "@schema/document.js";
import {
  eventDetailCluster,
  focusAnimateEdgeClosure,
  focusEmphasisClosure,
} from "./graphIndex.js";
import type { DiagramMode } from "./sessionTypes.js";
export type { DiagramMode };

export type FocusState = {
  diagramMode: DiagramMode;
  /** When true, timeline layout is active but command/data-table/screen stack stays stream-hidden until morph ends. */
  timelineStackDeferred?: boolean;
  showAll: boolean;
  focusAnchorId: string | null;
  /** Visibility: events explicitly opened by click; detail stays until that event is closed. */
  openEventIds: ReadonlySet<string>;
  hoverExpandedId: string | null;
};

export type PreviewPhase = "idle" | "active" | "leaving";

export type DisplayTier = "hidden" | "context" | "preview" | "full";

const DETAIL_RELS = new Set(["issues", "produces", "updates", "rendersOn", "observes", "redirectsTo", "calls"]);

export function connectedNodeIds(doc: BlueprintDocument, eventId: string): Set<string> {
  return eventDetailCluster(doc, eventId);
}

function stackExpanded(state: FocusState): boolean {
  return state.diagramMode === "timeline" && !state.timelineStackDeferred;
}

export function focusHold(state: FocusState): boolean {
  return !stackExpanded(state) && state.openEventIds.size === 0 && state.focusAnchorId !== null;
}

/** Sticky node ids currently shown (not hidden tier) for camera framing. */
export function visibleDiagramNodeIds(
  doc: BlueprintDocument,
  state: FocusState,
  previewPhase: PreviewPhase,
): string[] {
  const ids: string[] = [];
  for (const n of doc.nodes) {
    if (nodeDisplayTier(doc, n.id, state, previewPhase) !== "hidden") ids.push(n.id);
  }
  return ids;
}

function inOpenDetail(
  doc: BlueprintDocument,
  nodeId: string,
  openEventIds: ReadonlySet<string>,
): boolean {
  for (const eventId of openEventIds) {
    if (connectedNodeIds(doc, eventId).has(nodeId)) return true;
  }
  return false;
}

function inHoverCluster(doc: BlueprintDocument, nodeId: string, hoverExpandedId: string | null): boolean {
  if (!hoverExpandedId) return false;
  return connectedNodeIds(doc, hoverExpandedId).has(nodeId);
}

function boardIsExpanded(state: FocusState): boolean {
  return state.openEventIds.size > 0;
}

function inEmphasis(doc: BlueprintDocument, nodeId: string, anchorId: string): boolean {
  return focusEmphasisClosure(doc, anchorId).has(nodeId);
}

function poiLift(doc: BlueprintDocument, nodeId: string, state: FocusState): boolean {
  const anchorId = state.focusAnchorId;
  const allowHoverPreview = anchorId === null;
  const hoverOnly =
    allowHoverPreview &&
    state.hoverExpandedId &&
    state.hoverExpandedId !== anchorId &&
    inHoverCluster(doc, nodeId, state.hoverExpandedId);
  if (hoverOnly) return true;
  if (anchorId && (nodeId === anchorId || inEmphasis(doc, nodeId, anchorId))) return true;
  if (inOpenDetail(doc, nodeId, state.openEventIds)) return true;
  return false;
}

const TIER_RANK: Record<DisplayTier, number> = { hidden: 0, context: 1, preview: 2, full: 3 };

export function nodeDisplayTier(
  doc: BlueprintDocument,
  nodeId: string,
  state: FocusState,
  previewPhase: PreviewPhase,
): DisplayTier {
  const n = doc.nodes.find((x) => x.id === nodeId);
  if (!n) return "hidden";

  if (n.type === "external") {
    // An external shows as strongly as the strongest bridge that faces it.
    if (state.diagramMode !== "timeline") return "hidden";
    let best: DisplayTier = "hidden";
    for (const e of doc.edges) {
      if (e.rel !== "exchangesWith" || e.to !== nodeId) continue;
      const t = nodeDisplayTier(doc, e.from, state, previewPhase);
      if (TIER_RANK[t] > TIER_RANK[best]) best = t;
    }
    return best;
  }

  if (state.diagramMode === "design") {
    return n.type === "screen" || n.type === "bridge" ? "full" : "hidden";
  }

  if (state.diagramMode === "stream") {
    if (n.type !== "event") return "hidden";
    if (state.openEventIds.size === 0) return "full";
    return state.openEventIds.has(nodeId) ? "full" : "context";
  }

  if (stackExpanded(state)) {
    return "full";
  }

  const anchorId = state.focusAnchorId;
  const allowHoverPreview = anchorId === null;
  const hoverOnly =
    allowHoverPreview &&
    state.hoverExpandedId &&
    state.hoverExpandedId !== anchorId &&
    inHoverCluster(doc, nodeId, state.hoverExpandedId);

  if (focusHold(state) && anchorId) {
    if (nodeId === anchorId || inEmphasis(doc, nodeId, anchorId)) return "full";
    if (n.type === "event") return "context";
    return "hidden";
  }

  if (anchorId && boardIsExpanded(state)) {
    if (nodeId === anchorId || inEmphasis(doc, nodeId, anchorId)) return "full";
    if (n.type === "event") return "context";
    if (hoverOnly) return "preview";
    if (inOpenDetail(doc, nodeId, state.openEventIds)) return "context";
    return "hidden";
  }

  if (n.type === "event") {
    if (anchorId === nodeId) return "full";
    if (anchorId) return "context";
    return "full";
  }

  if (anchorId && inEmphasis(doc, nodeId, anchorId)) return "full";
  if (hoverOnly) return "preview";
  if (inOpenDetail(doc, nodeId, state.openEventIds)) return "context";
  if (!boardIsExpanded(state) && allowHoverPreview && inHoverCluster(doc, nodeId, state.hoverExpandedId)) {
    return "preview";
  }
  return "hidden";
}

export function edgeShouldAnimate(
  doc: BlueprintDocument,
  blueprintEdgeId: string,
  state: FocusState,
  previewPhase: PreviewPhase,
): boolean {
  const be = doc.edges.find((e) => e.id === blueprintEdgeId);
  if (!be) return false;

  const tier = edgeDisplayTier(doc, blueprintEdgeId, state, previewPhase);
  if (tier === "hidden") return false;

  if (stackExpanded(state)) return false;

  if (state.focusAnchorId) {
    if (be.rel === "ordersBefore" || !DETAIL_RELS.has(be.rel)) return false;
    const cluster = focusAnimateEdgeClosure(doc, state.focusAnchorId);
    return cluster.has(be.from) && cluster.has(be.to);
  }

  if (state.openEventIds.size > 0) return false;

  return false;
}

export function edgeDisplayTier(
  doc: BlueprintDocument,
  blueprintEdgeId: string,
  state: FocusState,
  previewPhase: PreviewPhase,
): DisplayTier {
  const be = doc.edges.find((e) => e.id === blueprintEdgeId);
  if (!be) return "hidden";

  if (state.diagramMode === "design") return "hidden";

  if (be.rel === "exchangesWith") {
    return state.diagramMode === "timeline" ? nodeDisplayTier(doc, be.from, state, previewPhase) : "hidden";
  }

  if (state.diagramMode === "stream") {
    if (be.rel !== "ordersBefore" && be.rel !== "loopsBack") return "hidden";
    if (state.openEventIds.size === 0) return "full";
    const fromIn = state.openEventIds.has(be.from);
    const toIn = state.openEventIds.has(be.to);
    return fromIn && toIn ? "full" : "context";
  }

  if (stackExpanded(state)) {
    return "full";
  }

  if (be.rel === "ordersBefore") {
    return state.focusAnchorId || boardIsExpanded(state) || focusHold(state) ? "context" : "full";
  }

  if (!DETAIL_RELS.has(be.rel)) return "hidden";

  const fromTier = nodeDisplayTier(doc, be.from, state, previewPhase);
  const toTier = nodeDisplayTier(doc, be.to, state, previewPhase);

  if (fromTier === "hidden" || toTier === "hidden") return "hidden";
  if (fromTier === "preview" || toTier === "preview") return "preview";
  if (fromTier === "full" && toTier === "full") return "full";
  if (fromTier === "context" || toTier === "context") return "context";
  return "full";
}

export function previewOpacity(phase: PreviewPhase): number {
  if (phase === "active") return 0.52;
  if (phase === "leaving") return 0;
  return 0;
}

export const CONTEXT_OPACITY = 0.28;
