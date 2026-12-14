import type { StreamBand } from "@schema/document.js";

/** Title of the external band: the people, external APIs and internal services each interface faces. */
export const EXTERNAL_LANE_LABEL = "Users · Integrations";

export const BAND_LABEL: Record<StreamBand, string> = {
  ui: "User categories",
  commandView: "Commands · Data Tables",
  events: "Streams",
  external: EXTERNAL_LANE_LABEL,
};

/** Band title for the ui band when Design mode shows only category rows. */
export const BAND_LABEL_DESIGN_UI = "Design";

export const BAND_LABEL_TIMELINE: Record<StreamBand, string> = {
  ...BAND_LABEL,
  ui: "Interfaces",
  events: "Outcomes",
};

export function streamRowLabel(band: StreamBand, laneName: string): string {
  if (band === "ui" || band === "events" || band === "commandView") return laneName;
  if (band === "external") return EXTERNAL_LANE_LABEL;
  return BAND_LABEL[band];
}

export function streamRowLabelNamed(band: StreamBand): boolean {
  return band === "ui" || band === "events" || band === "commandView";
}

/** Bands whose gutter rows hide when no canvas nodes are visible in that lane. */
export const GUTTER_COLLAPSIBLE_BANDS = new Set<StreamBand>(["external", "ui", "commandView"]);
