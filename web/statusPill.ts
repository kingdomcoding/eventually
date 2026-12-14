import type { BlueprintNode } from "@schema/nodes.js";

/**
 * Events carry their version in the name (`Device Registered V1`), which is how ApexBee names its
 * event modules. That is the only versioning there is, so this reads it and invents nothing.
 */
export function eventVersion(name: string): string | null {
  const m = /\bV(\d+)$/i.exec(name.trim());
  return m ? `V${m[1]}` : null;
}

/**
 * The small pill on a card.
 * - Not in ApexBee yet (any card): "Dev"
 * - Event in ApexBee: its current version
 * - Other card in ApexBee: "Live"
 * - Status unset: no pill
 * - Outside cards (users, external APIs and internal services) are not built in ApexBee, so they never get one
 */
export function statusPill(node: Pick<BlueprintNode, "type" | "name" | "status">): string | null {
  if (node.type === "external") return null;
  if (node.status === "new") return "Dev";
  if (node.status !== "exists") return null;
  if (node.type === "event") return eventVersion(node.name);
  return "Live";
}
