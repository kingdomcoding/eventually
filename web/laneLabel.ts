import type { BlueprintDocument } from "@schema/document.js";
import type { StreamBand } from "@schema/document.js";

export function titleCaseLabel(value: string): string {
  return value.replace(/(^|\s)(\S)/g, (_lead, space: string, ch: string) => space + ch.toUpperCase());
}

/** Processors that are their own identity, with no separate actor line. */
const SELF_NAMED_BRIDGE_IDS = new Set(["bridge-subscription-charge"]);

/**
 * Actor line for a reactive bridge sticky. Self-named processors return nothing
 * so the card shows only its own name.
 */
export function reactiveBridgeActorLabel(
  bridgeId: string,
  streamLabel: string | undefined,
): string | undefined {
  if (SELF_NAMED_BRIDGE_IDS.has(bridgeId)) return undefined;
  return streamLabel;
}

/**
 * Swim-lane label for timeline stickies.
 * Actor (ui) lanes → "Who: …"; context/stream lanes (commands/events) → "Context: …".
 */
export function formatLaneLabel(
  band: StreamBand | undefined,
  streamName: string | undefined,
): string | undefined {
  if (!streamName) return undefined;
  const titled = titleCaseLabel(streamName);
  return band === "ui" ? `Who: ${titled}` : `Context: ${titled}`;
}

/** For: label from a consumer name (data table → screen or bridge). */
export function formatContextLabel(consumerName: string): string {
  return `For: ${titleCaseLabel(consumerName)}`;
}

/**
 * Names of what a data table connects to: rendersOn screens/bridges first,
 * else observes bridges. Order follows edge order in the document.
 */
export function dataTableConsumerNames(
  doc: BlueprintDocument,
  dataTableId: string,
): string[] {
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const names: string[] = [];
  const seen = new Set<string>();
  for (const edge of doc.edges) {
    if (edge.rel !== "rendersOn" || edge.from !== dataTableId) continue;
    const ui = byId.get(edge.to);
    if (!ui || (ui.type !== "screen" && ui.type !== "bridge")) continue;
    if (seen.has(ui.name)) continue;
    seen.add(ui.name);
    names.push(ui.name);
  }
  if (names.length) return names;
  for (const edge of doc.edges) {
    if (edge.rel !== "observes" || edge.from !== dataTableId) continue;
    const auto = byId.get(edge.to);
    if (!auto || auto.type !== "bridge") continue;
    if (seen.has(auto.name)) continue;
    seen.add(auto.name);
    names.push(auto.name);
  }
  return names;
}

/**
 * Context for a data table: prefer the host page (bridge parents / screens)
 * over component bridges, so Context names the page rather than a control on it.
 */
export function dataTableContextNames(
  doc: BlueprintDocument,
  dataTableId: string,
): string[] {
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const pageNames: string[] = [];
  const screenNames: string[] = [];
  const bridgeNames: string[] = [];
  const seenPages = new Set<string>();
  const seenScreens = new Set<string>();
  const seenBridges = new Set<string>();
  for (const edge of doc.edges) {
    if (edge.rel !== "rendersOn" || edge.from !== dataTableId) continue;
    const ui = byId.get(edge.to);
    if (!ui) continue;
    if (ui.type === "screen") {
      if (seenScreens.has(ui.name)) continue;
      seenScreens.add(ui.name);
      screenNames.push(ui.name);
    } else if (ui.type === "bridge") {
      for (const parent of ui.parents ?? []) {
        if (seenPages.has(parent)) continue;
        seenPages.add(parent);
        pageNames.push(parent);
      }
      if (seenBridges.has(ui.name)) continue;
      seenBridges.add(ui.name);
      bridgeNames.push(ui.name);
    }
  }
  if (pageNames.length) return pageNames;
  if (screenNames.length) return screenNames;
  if (bridgeNames.length) return bridgeNames;
  return dataTableConsumerNames(doc, dataTableId);
}

/** Lane label for a data table: For: page/consumer name(s). */
export function formatDataTableLaneLabel(
  doc: BlueprintDocument,
  dataTableId: string,
): string | undefined {
  const consumers = dataTableContextNames(doc, dataTableId);
  if (!consumers.length) return undefined;
  return `For: ${consumers.map(titleCaseLabel).join(", ")}`;
}

/**
 * Actor stream for a data table's Who: first rendersOn screen/bridge stream,
 * else observes bridge stream.
 */
export function dataTableWhoStreamId(
  doc: BlueprintDocument,
  dataTableId: string,
): string | undefined {
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  for (const edge of doc.edges) {
    if (edge.rel !== "rendersOn" || edge.from !== dataTableId) continue;
    const ui = byId.get(edge.to);
    if (ui && (ui.type === "screen" || ui.type === "bridge")) return ui.streamId;
  }
  for (const edge of doc.edges) {
    if (edge.rel !== "observes" || edge.from !== dataTableId) continue;
    const auto = byId.get(edge.to);
    if (auto?.type === "bridge") return auto.streamId;
  }
  return undefined;
}
