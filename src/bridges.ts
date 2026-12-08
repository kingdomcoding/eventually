import type { BlueprintNode } from "./nodes.js";

export type BridgeNode = Extract<BlueprintNode, { type: "bridge" }>;

/**
 * A reactive bridge acts on events seen through a view (the old "automation"); a non-reactive one
 * waits for the far side to act (the old "trigger"). Drives card layout and focus behavior.
 */
export function isReactiveBridge(node: BridgeNode): boolean {
  return node.observes.length > 0 || node.faces === "internal";
}
