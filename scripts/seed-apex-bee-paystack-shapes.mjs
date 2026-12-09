// Gives the Paystack Initialize Transaction endpoint (an outside system) the exact nested request and
// response shapes from Paystack's OpenAPI spec (POST /transaction/initialize); metadata.cancel_action is from Paystack's Metadata docs. Idempotent; the bridge is not touched.
import { readFileSync, writeFileSync } from "node:fs";

const path = new URL("../samples/apex-bee.json", import.meta.url);
const doc = JSON.parse(readFileSync(path, "utf8"));
const system = doc.nodes.find((n) => n.id === "ext-subscription-charge");

const f = (name, type, description, extra = {}) => ({ name, type, description, ...extra });
const errorFields = [
  f("status", "boolean", "An indicator for the state of the request."),
  f("message", "string", "A short description of the error."),
  f("meta", "object", "Extra detail about the error.", {
    children: [f("nextStep", "string", "A summarised solution for the error.")],
  }),
  f("type", "string", "A tag to indicate the type of the error: validation_error, processor_error or api_error."),
  f("code", "string", "The error code."),
  f("errorCodeMappingNotFound", "boolean", "An indicator for error mapping for the request."),
];

// Only what ApexBee actually sends, in Paystack's own names and nesting. failure_url goes under metadata.cancel_action.
system.sentShape = [
  f("email", "string", "Customer's email address.", { required: true }),
  f("amount", "integer", "Amount in the smallest denomination of the currency (Kobo for Naira). Computed from the Basic or Premium price in Kobo, depending on the license type the learner chose.", { required: true }),
  f("callback_url", "string", "Fully qualified URL to redirect the customer to after a successful payment. Overrides the dashboard callback URL for this transaction. A URL derived from the license purchase ID."),
  f("metadata", "object", "JSON object of custom data.", {
    children: [
      f("cancel_action", "string", "URL to redirect the customer to when they cancel the payment. A URL derived from the license purchase ID."),
    ],
  }),
];

system.receivedShapes = [
  {
    label: "Success (200)",
    fields: [
      f("status", "boolean", "An indicator for the state of the request.", { required: true }),
      f("message", "string", "A short description of the result.", { required: true }),
      f("data", "object", "The created transaction.", {
        required: true,
        children: [
          f("authorization_url", "string", "Hosted checkout URL to send the customer to.", { required: true }),
          f("access_code", "string", "Checkout access code.", { required: true }),
          f("reference", "string", "Transaction reference.", { required: true }),
        ],
      }),
    ],
  },
  { label: "Bad Request (400)", fields: errorFields },
  { label: "Unauthorized (401)", fields: errorFields },
];

// The bridge reads the license purchase ID from the data table. The success and failure URLs are derived from it
// by the bridge, so they are not fields of their own; Paystack's callback_url and metadata.cancel_action say so.
const bridge = doc.nodes.find((n) => n.id === "bridge-subscription-charge");
if (!bridge.fields.some((x) => x.name === "license_purchase_id")) {
  const i = bridge.fields.findIndex((x) => x.name === "amount_in_kobo");
  bridge.fields.splice(i + 1, 0, {
    name: "license_purchase_id",
    type: "uuid",
    description: "From Initiated License Purchases. The callback URL and the cancel action URL sent to Paystack are derived from it.",
    source: "dataTable",
  });
}
bridge.fields = bridge.fields.filter((x) => !["success_url", "failure_url", "amount_in_kobo"].includes(x.name));
// The amount is computed from the license type and the two prices, so those are the data table fields; the amount is not.
for (const [name, type, description] of [
  ["license_type", "atom", "From Initiated License Purchases. Basic or Premium: decides which price becomes the amount sent to Paystack."],
  ["basic_price_in_kobo", "integer", "From Cohort Window Prices. Basic price in Kobo."],
  ["premium_price_in_kobo", "integer", "From Cohort Window Prices. Premium price in Kobo."],
]) {
  if (!bridge.fields.some((x) => x.name === name)) {
    const at = bridge.fields.findIndex((x) => x.name === "license_purchase_id") + 1;
    bridge.fields.splice(at + ["license_type", "basic_price_in_kobo", "premium_price_in_kobo"].indexOf(name), 0, { name, type, description, source: "dataTable" });
  }
}
// What ApexBee picks from Paystack's response, flat and by name: these are the bridge's own fields.
delete bridge.apiClientResponse;
for (const [name, type, description] of [
  ["status", "boolean", "Whether Paystack's initialize call succeeded (true). This is the API call, not whether the customer paid. Populates Single Charge Initiated."],
  ["message", "string", "Paystack's message for the call, e.g. \"Authorization URL created\". Populates Single Charge Initiated."],
  ["authorization_url", "string", "Hosted checkout URL from Paystack's response (data.authorization_url). The customer is sent here."],
  ["access_code", "string", "Checkout access code from Paystack's response (data.access_code)."],
  ["reference", "string", "Transaction reference from Paystack's response (data.reference). Later verification and webhooks use it. Populates Single Charge Initiated."],
]) {
  if (!bridge.fields.some((x) => x.name === name)) {
    bridge.fields.push({ name, type, description, source: "externalApiResponse" });
  }
}
const RESPONSE_ORDER = ["status", "message", "authorization_url", "access_code", "reference"];
bridge.fields = [
  ...bridge.fields.filter((x) => !RESPONSE_ORDER.includes(x.name)),
  ...RESPONSE_ORDER.map((name) => bridge.fields.find((x) => x.name === name)),
];
const link = doc.edges.find((e) => e.id === "ex-bridge-subscription-charge");
link.presents = ["email"];
link.collects = ["status", "message", "authorization_url", "access_code", "reference"];

// The hosted checkout page is addressed by the access code Paystack returned.
const checkout = doc.nodes.find((n) => n.id === "bridge-paystack-checkout");
checkout.fields = [
  { name: "access_code", type: "string", description: "Paystack's code for this payment, the last part of the checkout address the customer is sent to.", source: "url" },
];
const handoff = doc.edges.find((e) => e.rel === "redirectsTo" && e.to === "bridge-paystack-checkout");
handoff.passes = ["access_code"];

writeFileSync(path, JSON.stringify(doc, null, 2) + "\n");
console.log("Paystack shapes applied");
