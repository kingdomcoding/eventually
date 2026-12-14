import { MarkerType, type Edge } from "@xyflow/react";
import { outcomeLinkStyle } from "./outcomes";
import type { BlueprintDocument } from "@schema/document.js";
import { NODE_W, type NodePosition } from "./layout.js";

/** Face color of each sticky, so an arrow can match the element it leaves. */
const BRIDGE_FACE = "#e7eef6";

export const SOURCE_STROKE: Record<string, string> = {
  event: "#f8d04d",
  command: "#5ba3e8",
  dataTable: "#6fd06f",
  screen: "#f4f6fa",
  bridge: BRIDGE_FACE,
  external: "#8a5c3a",
};

const REL_LABEL: Record<string, string> = {
  redirectsTo: "redirect",
  calls: "calls",
};

function handlesFor(rel: string): { sourceHandle: string; targetHandle: string } {
  if (rel === "loopsBack") return { sourceHandle: "t-out", targetHandle: "b-in" };
  // Redirects: leave the source on the right, enter the target on top (Bezier).
  if (rel === "redirectsTo" || rel === "calls") return { sourceHandle: "r-out", targetHandle: "t-in" };
  if (rel === "ordersBefore") return { sourceHandle: "r-out", targetHandle: "l-in" };
  if (rel === "updates") return { sourceHandle: "t-out", targetHandle: "b-in" };
  if (rel === "rendersOn") return { sourceHandle: "t-out", targetHandle: "b-in" };
  // Bridge up to the external it faces.
  if (rel === "exchangesWith") return { sourceHandle: "t-out", targetHandle: "b-in" };
  // Data table (mid) → bridge (UI): leave top of table, enter bottom of gear.
  if (rel === "observes") return { sourceHandle: "t-out", targetHandle: "b-in" };
  return { sourceHandle: "b-out", targetHandle: "t-in" };
}

function isLongRangeUpdate(
  rel: string,
  from: string,
  to: string,
  positions: Map<string, NodePosition>,
): boolean {
  if (rel !== "updates") return false;
  const a = positions.get(from);
  const b = positions.get(to);
  if (!a || !b) return false;
  return Math.abs(a.x - b.x) > NODE_W * 0.6;
}

// exchangesWith counts as main-line weight so its arrowheads match the rest of the model
// (marker size scales with stroke width).
const PRIMARY_RELS = new Set(["issues", "produces", "updates", "rendersOn", "observes", "exchangesWith"]);

/**
 * Which way data flows on a bridge-to-outside link. Only presents: toward the outside. Only collects: toward the
 * bridge. Both, or neither listed: both ways.
 */
export function exchangeDirection(presents?: string[], collects?: string[]): "out" | "in" | "both" {
  const out = Boolean(presents?.length);
  const inn = Boolean(collects?.length);
  if (out && !inn) return "out";
  if (inn && !out) return "in";
  return "both";
}
export const STROKE_DASH = "7 5";

/** Deeper handle-normal entry so the shaft meets the arrowhead cleanly. */
export const VERTICAL_ENTRY_EDGE_TYPE = "verticalEntry";

export type BuildEdgesOptions = {
  /** When false, omit stream spine edges (ordersBefore, loopsBack). */
  includeStreamEdges?: boolean;
  /** When false, omit command/screen EM edges (issues, produces, …). */
  includeEmEdges?: boolean;
};

export function buildEdges(
  doc: BlueprintDocument,
  positions: Map<string, NodePosition>,
  options: BuildEdgesOptions = {},
): Edge[] {
  const includeStream = options.includeStreamEdges !== false;
  const includeEm = options.includeEmEdges !== false;
  // Redirects that go back (target left of source) to the same page drop side by side, nearest source rightmost.
  const dropOffsets = new Map<string, { dropOffset: number; lift: number }>();
  const backByTarget = new Map<string, Array<{ id: string; x: number }>>();
  for (const e of doc.edges) {
    if (e.rel !== "redirectsTo") continue;
    const from = positions.get(e.from);
    const to = positions.get(e.to);
    if (!from || !to || to.x >= from.x) continue;
    backByTarget.set(e.to, [...(backByTarget.get(e.to) ?? []), { id: e.id, x: from.x }]);
  }
  for (const list of backByTarget.values()) {
    list.sort((a, b) => a.x - b.x);
    list.forEach((item, i) => dropOffsets.set(item.id, { dropOffset: ((list.length - 1) / 2 - i) * 20, lift: 36 + i * 16 }));
  }
  return doc.edges
    .filter((e) => {
      if (e.rel === "ordersBefore" || e.rel === "loopsBack") {
        return includeStream;
      }
      if (!includeEm) return false;
      return true;
    })
    .map((e) => {
    const longRange = isLongRangeUpdate(e.rel, e.from, e.to, positions);
    const isTimeline = e.rel === "ordersBefore";
    const isLoop = e.rel === "loopsBack";
    // Event→data table (updates) stays main-line weight even when the span is long —
    // longRange only softens opacity, never stroke/arrow size.
    const isPrimary = PRIMARY_RELS.has(e.rel) && !isTimeline && !isLoop;

    const outcome = e.rel === "produces" ? outcomeLinkStyle(doc, e.from, e.to) : undefined;
    const label = (e.rel === "calls" && e.request) || outcome?.label || REL_LABEL[e.rel];
    const isRedirect = e.rel === "redirectsTo" || e.rel === "calls";
    const sourceType = doc.nodes.find((n) => n.id === e.from)?.type;
    const stroke = (sourceType && SOURCE_STROKE[sourceType]) || "#5a6a7a";

    const direction = e.rel === "exchangesWith" ? exchangeDirection([...(e.presents ?? []), ...(e.writes ?? [])], e.collects) : null;
    // Collected-only links point from the outside back to the bridge.
    const reversed = direction === "in";
    const marker = { type: MarkerType.ArrowClosed, orient: "auto" as const, color: stroke };

    return {
      id: e.id,
      source: reversed ? e.to : e.from,
      target: reversed ? e.from : e.to,
      // Redirects: Bezier right→top. Loops: smoothstep. All else: deepened Bezier entry.
      type: isLoop ? "smoothstep" : VERTICAL_ENTRY_EDGE_TYPE,
      zIndex: isPrimary ? 6 : isLoop || isRedirect ? 3 : 2,
      ...(reversed ? handlesFor("issues") : handlesFor(e.rel)),
      // orient:"auto" rotates the arrow to the path's end tangent so the shaft
      // enters the base squarely on Bezier, smoothstep, and redirect edges alike.
      // color matches the edge stroke so arrowheads are not a shared default fill.
      markerEnd: marker,
      ...(direction === "both" ? { markerStart: { ...marker, orient: "auto-start-reverse" as const } } : {}),
      animated: false,
      ...(dropOffsets.has(e.id) ? { data: dropOffsets.get(e.id) } : {}),
      ...(label
        ? {
            label,
            labelStyle: {
              fill: "#c5d0de",
              fontSize: 10,
              fontWeight: 500,
              letterSpacing: "0.02em",
            },
            labelBgStyle: { fill: "#0f1419", fillOpacity: 0.88 },
            labelBgPadding: [4, 2] as [number, number],
            labelBgBorderRadius: 2,
          }
        : {}),
      style: {
        stroke,
        strokeWidth: isPrimary ? 2.5 : 1.5,
        strokeDasharray: isLoop || isRedirect ? "5 5" : STROKE_DASH,
        opacity: isTimeline || isLoop || longRange ? 0.65 : isRedirect ? 0.85 : 0.95,
      },
    };
  });
}
