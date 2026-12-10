import type { BlueprintDocument } from "@schema/document.js";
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

