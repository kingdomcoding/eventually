// Adds external nodes and exchangesWith links to samples/apex-bee.json, and moves each bridge field's
// presented/collected category onto the link. Idempotent. Run after enrich and seed-workflows.
import { readFileSync, writeFileSync } from "node:fs";

const path = new URL("../samples/apex-bee.json", import.meta.url);
const doc = JSON.parse(readFileSync(path, "utf8"));

const LANE = { id: "lane-external", name: "Users · Integrations", band: "external", order: 0 };
const lane = doc.streams.find((s) => s.id === LANE.id);
if (lane) lane.name = LANE.name;
else doc.streams.unshift(LANE);

/**
 * The outside system a bridge faces, named by the exact endpoint, page or webhook involved,
 * not just the company. Endpoints are the ones ApexBee calls (lib/apex_bee/paystack.ex, monnify.ex).
 */
const SYSTEM_OF = {
  "bridge-subscription-charge": "Paystack's Initialize Transaction API Endpoint",
  "bridge-paystack-webhook": "Paystack Webhook Events",
  "bridge-monnify-webhook": "Monnify Webhook Notifications",
};

/** Systems called through an API endpoint: shown as External API, not External System. */
const API_BRIDGES = new Set(["bridge-subscription-charge"]);
/** Outside systems that call in: shown as External Webhook. */
const WEBHOOK_BRIDGES = new Set(["bridge-paystack-webhook", "bridge-monnify-webhook"]);

/** Where each bridge field's value comes from. "*" = every field on that bridge. */
const FIELD_SOURCE = {
  "bridge-mmdp-window-opening-form:*": "userInput",
  "bridge-license-checkout-modal:cohort_window_id": "dataTable",
  "bridge-license-checkout-modal:name": "dataTable",
  "bridge-open-window-list:*": "dataTable",
  "bridge-license-checkout-modal:payment_method": "userInput",
  "bridge-license-checkout-modal:user_id": "internalServiceResponse",
  "bridge-available-license-cards:*": "dataTable",
  "bridge-subscription-charge:*": "dataTable",
};

// Every non-internal bridge gets its own external, so what crosses is visible per slice even when
// two slices face the same person or system.
const titleCase = (text) => text.replace(/(^|\s)(\S)/g, (_m, space, ch) => space + ch.toUpperCase());
const externalId = (bridgeId) => `ext-${bridgeId.replace(/^bridge-/, "")}`;
doc.nodes = doc.nodes.filter((n) => n.type !== "external");

const oldLinks = new Map(doc.edges.filter((e) => e.rel === "exchangesWith").map((e) => [e.id, e]));
doc.edges = doc.edges.filter((e) => e.rel !== "exchangesWith");
const newExternals = [];
for (const n of [...doc.nodes]) {
  if (n.type !== "bridge") continue;
  for (const f of n.fields ?? []) {
    f.source = FIELD_SOURCE[`${n.id}:${f.name}`] ?? FIELD_SOURCE[`${n.id}:*`] ?? f.source;
  }
  if (n.id === "bridge-subscription-charge") n.externalName = SYSTEM_OF[n.id];
  const fromCategory = (c) => (n.fields ?? []).filter((f) => f.category === c).map((f) => f.name);
  const previous = [...oldLinks.values()].find((e) => e.from === n.id && (e.presents || e.collects));
  const presents = fromCategory("presented").length ? fromCategory("presented") : (previous?.presents ?? []);
  // A bridge that calls a system also collects what the call returns (its API response fields).
  const responseNames = [...new Set((n.apiClientResponse ?? []).flatMap((c) => c.fields.map((f) => f.name)))];
  const collects = fromCategory("collected").length
    ? fromCategory("collected")
    : (previous?.collects ?? responseNames);
  if (n.faces === "internal") {
    if (n.fields) for (const f of n.fields) delete f.category;
    continue;
  }
  const system = SYSTEM_OF[n.id];
  const id = externalId(n.id);
  newExternals.push({
    type: "external",
    id,
    name: system ?? titleCase(n.actor),
    kind: API_BRIDGES.has(n.id) ? "api" : WEBHOOK_BRIDGES.has(n.id) ? "webhook" : system ? "system" : "person",
    streamId: LANE.id,
    contextId: n.contextId,
  });
  doc.edges.push({
    id: `ex-${n.id}`,
    from: n.id,
    to: id,
    rel: "exchangesWith",
    ...(presents.length ? { presents } : {}),
    ...(collects.length ? { collects } : {}),
  });
  if (n.fields) for (const f of n.fields) delete f.category;
}

doc.nodes.push(...newExternals);
writeFileSync(path, `${JSON.stringify(doc, null, 2)}\n`);
const links = doc.edges.filter((e) => e.rel === "exchangesWith").length;
console.log(`externals: ${newExternals.length}, exchangesWith links: ${links}`);
