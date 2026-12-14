import type { BlueprintDocument } from "@schema/document.js";
import type { BlueprintNode } from "@schema/nodes.js";
import type { BridgeFieldCategory, StickyField } from "./StickyNode";

type Bridge = Extract<BlueprintNode, { type: "bridge" }>;

/**
 * A bridge's fields as shown on its card: each with where its value comes from. The card groups them by that
 * source (Data Table Data, Session Data, ...). What crosses to the outside is on the outside card, not here.
 */
export function bridgeFieldsBySource(bridge: Bridge): StickyField[] {
  return (bridge.fields ?? []).map((field): StickyField => ({
    name: field.name,
    type: field.type,
    description: field.description,
    source: field.source,
    children: field.children,
  }));
}

/**
 * What crosses to and from one external, read off its link to the bridge: the fields presented to it
 * and the fields collected from it. Externals are per slice, so this is the exchange of that slice only.
 */
export function externalExchangeFields(
  doc: BlueprintDocument,
  external: Extract<BlueprintNode, { type: "external" }>,
): StickyField[] {
  if (external.sessionKeys !== undefined) return sessionKeyFields(doc, external);
  const out: StickyField[] = [];
  for (const e of doc.edges) {
    if (e.rel !== "exchangesWith" || e.to !== external.id) continue;
    const bridge = doc.nodes.find((n) => n.id === e.from);
    if (bridge?.type !== "bridge") continue;
    for (const f of bridge.fields ?? []) {
      // A value saved into the session is a copy for a later route, not something exchanged with the outside.
      if (f.source === "sentToInternalService") continue;
      const category: BridgeFieldCategory | undefined = e.presents?.includes(f.name)
        ? "presented"
        : e.collects?.includes(f.name)
          ? "collected"
          : undefined;
      const shown = e.shownAs?.[f.name];
      if (category) out.push({ name: shown?.name ?? f.name, type: shown?.type ?? f.type, description: shown?.description ?? f.description, category });
    }
  }
  // An outside entity that lists everything it returns shows all of it, not only the parts a bridge uses.
  if (external.returnedFields?.length) {
    return [
      ...out.filter((f) => f.category !== "collected"),
      ...external.returnedFields.map((f) => ({ ...f, category: "collected" as const })),
    ];
  }
  return out;
}

/**
 * This interface's own session card: the data it stores in the session (presented) and the data it retrieves
 * from it (collected). A key it both stores and retrieves shows in both groups.
 */
export function sessionKeyFields(
  doc: BlueprintDocument,
  session: Extract<BlueprintNode, { type: "external" }>,
): StickyField[] {
  const stored = new Set<string>();
  const retrieved = new Set<string>();
  for (const e of doc.edges) {
    if (e.rel !== "exchangesWith" || e.to !== session.id) continue;
    for (const name of e.writes ?? []) stored.add(name);
    for (const name of e.collects ?? []) {
      retrieved.add(name);
      for (const k of session.sessionKeys ?? []) if (k.children?.some((c) => c.name === name)) retrieved.add(k.name);
    }
  }
  const keys = session.sessionKeys ?? [];
  const as = (names: Set<string>, category: "presented" | "collected"): StickyField[] =>
    keys
      .filter((k) => names.has(k.name))
      .map((k) => ({ name: k.name, type: k.type, description: k.description, category, children: k.children }));
  return [...as(stored, "presented"), ...as(retrieved, "collected")];
}
