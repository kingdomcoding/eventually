#!/usr/bin/env node
/**
 * Idempotent: sets `status` on ApexBee nodes and seeds the first `workflows` in samples/apex-bee.json.
 * Run: node scripts/seed-apex-bee-workflows.mjs
 *
 * "new" = not in the ApexBee codebase yet. Events were diffed against the `*V1` event modules in
 * lib/apex_bee/** (28 exist; these 10 do not). Everything else is left unset rather than guessed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const path = join(dirname(fileURLToPath(import.meta.url)), "../samples/apex-bee.json");
const doc = JSON.parse(readFileSync(path, "utf8"));

const NEW_EVENTS = new Set([
  "evt-user-registered",
  "evt-mmdp-cohort-window-opened",
  "evt-cohort-window-closed",
  "evt-trial-mmdp-license-granted",
  "evt-basic-mmdp-license-purchase-initiated",
  "evt-premium-mmdp-license-purchase-initiated",
  "evt-license-issued",
  "evt-single-charge-initiated",
  "evt-customer-redirected-to-success",
  "evt-customer-redirected-to-cancel",
  "evt-charge-status-verified",
  "evt-charge-succeeded",
]);

// New UI / bridge pieces of the license-purchase flow (no route or module in ApexBee yet).
const NEW_OTHER = new Set([
  "bridge-mmdp-window-opening-form",
  "bridge-open-window-list",
  "bridge-license-checkout-modal",
  "bridge-available-license-cards",
  "bridge-paystack-checkout",
  "bridge-auto-redirect-success",
  "bridge-auto-redirect-failure",
  "bridge-subscription-charge",
]);

const screenByName = new Map(doc.nodes.filter((n) => n.type === "screen").map((n) => [n.name, n.id]));
for (const name of ["License Purchase Page", "Transaction Status Page"]) {
  if (screenByName.has(name)) NEW_OTHER.add(screenByName.get(name));
}

// Everything not new was checked against the ApexBee codebase (web routes in router.ex, Flutter screens under
// mobile/apex_bee_mobile/lib/features, read models fed by existing events, webhook/poller/import/device-cap code).
for (const n of doc.nodes) {
  let status;
  if (n.type === "event") status = NEW_EVENTS.has(n.id) ? "new" : "exists";
  else if (n.type === "command") status = n.produces.every((id) => NEW_EVENTS.has(id)) ? "new" : "exists";
  else if (n.type === "dataTable") {
    status = n.fedBy?.length && n.fedBy.every((id) => NEW_EVENTS.has(id)) ? "new" : "exists";
  } else status = NEW_OTHER.has(n.id) ? "new" : "exists";
  n.status = status;
}

doc.workflows = [
  {
    id: "workflow-paystack-checkout",
    name: "Paystack checkout",
    description:
      "Collect one payment through Paystack's hosted checkout: initiate the charge, send the customer out, record where they come back, verify the result. Reusable from any workflow that takes a payment.",
    steps: [
      { event: "evt-single-charge-initiated" },
      { event: "evt-customer-redirected-to-success" },
      { event: "evt-customer-redirected-to-cancel" },
      { event: "evt-charge-status-verified" },
      { event: "evt-charge-succeeded" },
    ],
  },
  {
    id: "workflow-license-purchase",
    name: "License purchase",
    description:
      "A registered user buys a license in an open cohort window, paying through Paystack. User Registered is shown on its own: it comes from the Google Auth workflow.",
    steps: [
      { event: "evt-user-registered", eventOnly: true },
      { event: "evt-mmdp-cohort-window-opened" },
      { event: "evt-trial-mmdp-license-granted" },
      { event: "evt-basic-mmdp-license-purchase-initiated" },
      { event: "evt-premium-mmdp-license-purchase-initiated" },
      { workflow: "workflow-paystack-checkout" },
      { event: "evt-license-issued" },
      { event: "evt-cohort-window-closed" },
    ],
  },
  {
    id: "workflow-onboarding",
    name: "Onboarding",
    description:
      "DRAFT: a person signs in, their device is registered and their trial starts. Membership is a first guess for review.",
    steps: [
      { event: "evt-device-registered" },
      { event: "evt-trial-started" },
    ],
  },
];

writeFileSync(path, `${JSON.stringify(doc, null, 2)}\n`);
const count = (s) => doc.nodes.filter((n) => n.status === s).length;
console.log(`status: ${count("new")} new, ${count("exists")} exists; ${doc.workflows.length} workflows`);
