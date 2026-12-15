// Splits window opening into an MMDP-specific flow: no program, and a Basic and a Premium price set each time.
// Idempotent. Run after the enrich, workflow and externals scripts (which still emit the general single-price fields).
import fs from "node:fs";

const path = "samples/apex-bee.json";
const doc = JSON.parse(fs.readFileSync(path, "utf8"));
const node = (id) => doc.nodes.find((n) => n.id === id);
const edge = (id) => doc.edges.find((e) => e.id === id);
const EVENT = "evt-mmdp-cohort-window-opened";
const cap = (t) => t[0].toUpperCase() + t.slice(1);
const TIERS = ["basic", "premium"];

/** Replace the single price field with one per tier; no-op if already split. */
const splitPrice = (fields, make) => {
  const i = fields.findIndex((f) => f.name === "price_in_kobo" || f.name === "price_in_naira");
  if (i >= 0) fields.splice(i, 1, ...TIERS.map(make));
};
const without = (fields, name) => fields.filter((f) => f.name !== name);
const koboField = (t) => ({
  name: `${t}_price_in_kobo`,
  type: "integer",
  description: `${cap(t)} price in Kobo for licenses in this MMDP cohort window.`,
});
const tableField = (name) => ({ name, type: "integer", optional: false, source: { kind: "fromEvent", eventId: EVENT, field: name } });

const event = node(EVENT);
event.fields = without(event.fields, "program");
splitPrice(event.fields, koboField);

const command = node("cmd-open-mmdp-cohort-window");
command.fields = without(command.fields, "program");
splitPrice(command.fields, koboField);
command.input = without(command.input, "program");
{
  const i = command.input.findIndex((f) => f.name === "price_in_kobo");
  if (i >= 0) command.input.splice(i, 1, ...TIERS.map((t) => ({ name: `${t}_price_in_kobo`, type: "integer", optional: false, source: { kind: "user" } })));
}

for (const id of ["data-table-open-windows", "data-table-open-cohort-windows", "data-table-cohort-window-prices"]) {
  const table = node(id);
  table.fields = without(table.fields, "program");
  const i = table.fields.findIndex((f) => f.name === "price_in_kobo");
  if (i >= 0) table.fields.splice(i, 1, ...TIERS.map((t) => tableField(`${t}_price_in_kobo`)));
}

const nairaField = (source, from) => (t) => ({
  name: `${t}_price_in_naira`,
  type: "decimal",
  description: from(t),
  source,
});

const form = node("bridge-mmdp-window-opening-form");
form.fields = without(form.fields, "program");
splitPrice(form.fields, nairaField("userInput", (t) => `${cap(t)} price in Naira for licenses in this MMDP cohort window. Converted to Kobo before it reaches the Open MMDP Cohort Window command.`));
edge("ex-bridge-mmdp-window-opening-form").collects = form.fields.map((f) => f.name);

const koboHeld = (t, where) => ({
  name: `${t}_price_in_kobo`,
  type: "integer",
  description: `${cap(t)} price in Kobo for licenses in this MMDP cohort window. From ${where}.`,
  source: "dataTable",
});
// The bridge holds Kobo as the data table does; the outside person is shown Naira (link's shownAs).
const shownAs = () =>
  Object.fromEntries(
    TIERS.map((t) => [
      `${t}_price_in_kobo`,
      { name: `${t}_price_in_naira`, type: "decimal", description: `${cap(t)} price in Naira for licenses in this MMDP cohort window, converted from Kobo for display.` },
    ]),
  );

const list = node("bridge-open-window-list");
list.fields = [
  { name: "name", type: "string", description: "Display name of the cohort window.", source: "dataTable" },
  ...TIERS.map((t) => koboHeld(t, "Which MMDP Cohort Windows Are Open?")),
];
edge("ex-bridge-open-window-list").presents = list.fields.map((f) => f.name);
edge("ex-bridge-open-window-list").shownAs = shownAs();

const modal = node("bridge-license-checkout-modal");
{
  const i = modal.fields.findIndex((f) => f.name === "price_in_kobo" || f.name === "price_in_naira" || f.name === "basic_price_in_naira" || f.name === "basic_price_in_kobo");
  if (i >= 0) {
    const count = modal.fields[i].name.startsWith("basic") ? 2 : 1;
    modal.fields.splice(i, count, ...TIERS.map((t) => koboHeld(t, "Cohort Window Prices")));
  }
}
edge("ex-bridge-license-checkout-modal").presents = ["name", "basic_price_in_kobo", "premium_price_in_kobo"];
edge("ex-bridge-license-checkout-modal").shownAs = shownAs();

// A purchase says which license type it is for.
const LICENSE_TYPE_DESCRIPTION = "Which license type the learner is buying: Basic or Premium.";
const addAfter = (fields, after, field) => {
  if (fields.some((f) => f.name === field.name)) return;
  const i = fields.findIndex((f) => f.name === after);
  fields.splice(i + 1, 0, field);
};
const licenseTypeField = { name: "license_type", type: "atom", description: LICENSE_TYPE_DESCRIPTION };
const purchaseEvent = node("evt-license-purchase-initiated");
addAfter(purchaseEvent.fields, "cohort_window_id", licenseTypeField);
const purchaseCommand = node("cmd-initiate-license-purchase");
addAfter(purchaseCommand.fields, "cohort_window_id", licenseTypeField);
addAfter(purchaseCommand.input, "cohort_window_id", { name: "license_type", type: "atom", optional: false, source: { kind: "user" } });
addAfter(node("data-table-initiated-license-purchases").fields, "cohort_window_id", {
  name: "license_type",
  type: "atom",
  optional: false,
  source: { kind: "fromEvent", eventId: "evt-license-purchase-initiated", field: "license_type" },
});
addAfter(modal.fields, "premium_price_in_kobo", { ...licenseTypeField, source: "userInput" });
edge("ex-bridge-license-checkout-modal").collects = ["license_type", "payment_method"];

node("bridge-subscription-charge").fields.find((f) => f.name === "amount_in_kobo").description =
  "Derived from the Basic or Premium price in Kobo of Cohort Window Prices. Amount in the smallest currency unit (kobo for naira). Required.";

// The window's name field is "cohort_window_name", not just "name".
const NAME_NODES = [EVENT, "cmd-open-mmdp-cohort-window", "data-table-open-windows", "data-table-open-cohort-windows",
  "bridge-mmdp-window-opening-form", "bridge-open-window-list", "bridge-license-checkout-modal", "bridge-available-license-cards"];
for (const id of NAME_NODES) {
  const n = node(id);
  for (const key of ["fields", "input"]) {
    for (const f of n[key] ?? []) {
      if (f.name === "name") f.name = "cohort_window_name";
      if (f.source?.eventId === EVENT && f.source.field === "name") f.source.field = "cohort_window_name";
    }
  }
}
for (const e of doc.edges) {
  if (e.rel !== "exchangesWith" || !NAME_NODES.includes(e.from)) continue;
  for (const k of ["presents", "collects"]) if (e[k]) e[k] = e[k].map((x) => (x === "name" ? "cohort_window_name" : x));
}

fs.writeFileSync(path, JSON.stringify(doc, null, 2) + "\n");
console.log("MMDP window opening applied");
