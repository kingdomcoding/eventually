import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { BlueprintDocumentSchema } from "../src/document.js";
import { Position } from "@xyflow/react";
import { buildEdges, exchangeDirection, SOURCE_STROKE, VERTICAL_ENTRY_EDGE_TYPE } from "./edges.js";
import { statusPill } from "./statusPill.js";
import { bridgeFieldsBySource, externalExchangeFields } from "./bridgeFields.js";
import { computeLayout } from "./layout.js";
import { NODE_H, NODE_W } from "./layoutMetrics.js";
import {
  reactiveBridgeActorLabel,
  dataTableWhoStreamId,
  formatDataTableLaneLabel,
  formatLaneLabel,
} from "./laneLabel.js";
import {
  formatKindLabel,
  formatExternalLabel,
  formatParentsLabel,
  formatStickyKindLabel,
  formatBridgeFieldGroupLabel,
  formatBridgeFieldSourceLabel,
  formatExternalGroupLabel,
  sourceTag,
  formatUiCategoryLabel,
  groupBridgeFields,
  resolveUiKindIconKey,
  UI_KIND_LUCIDE_ICONS,
} from "./StickyNode.js";
import { getRedirectClearPath, getVerticalEntryPath } from "./VerticalEntryEdge.js";

const here = dirname(fileURLToPath(import.meta.url));
const apex = BlueprintDocumentSchema.parse(
  JSON.parse(readFileSync(join(here, "../samples/apex-bee.json"), "utf8")),
);
const hotel = BlueprintDocumentSchema.parse(
  JSON.parse(readFileSync(join(here, "../samples/minimal-hotel.json"), "utf8")),
);

test("timeline mode places all events on one horizontal row", () => {
  const layout = computeLayout(apex, "timeline");
  const events = apex.nodes.filter((n) => n.type === "event");
  const ys = events.map((e) => layout.positions.get(e.id)!.y);
  assert.equal(new Set(ys).size, 1);
  assert.equal(layout.streamRows.filter((r) => r.band === "events").length, 1);
});

test("timeline mode collapses user categories into one Bridges row", () => {
  const layout = computeLayout(apex, "timeline");
  const uiRows = layout.streamRows.filter((r) => r.band === "ui");
  assert.equal(uiRows.length, 1);
  assert.equal(uiRows[0]!.name, "Interfaces");
  const screens = apex.nodes.filter((n) => n.type === "screen");
  const screenYs = screens.map((s) => layout.positions.get(s.id)!.y);
  assert.equal(new Set(screenYs).size, 1);
});

test("timeline layout keeps every event when a range is selected", () => {
  const layout = computeLayout(apex, "timeline");
  assert.equal(layout.positions.has("evt-device-registered"), true);
  assert.equal(layout.positions.has("evt-device-revoked"), true);
  assert.equal(layout.positions.has("evt-exam-submitted"), true);
  assert.equal(layout.positions.has("cmd-register-device"), true);
  assert.equal(layout.positions.has("cmd-submit-exam"), true);
});

test("timeline gutter rows use main labels only", () => {
  const layout = computeLayout(apex, "timeline");
  assert.equal(layout.streamRows.find((r) => r.band === "ui")?.name, "Interfaces");
  assert.equal(layout.streamRows.find((r) => r.band === "commandView")?.name, "Commands · Data Tables");
  assert.equal(layout.streamRows.find((r) => r.band === "events")?.name, "Outcomes");
  assert.equal(layout.streamRows.find((r) => r.band === "external")?.name, "Users · Integrations");
  assert.equal(layout.streamRows.length, 4);
});

test("timeline mode orders events by narrativeOrder", () => {
  const layout = computeLayout(apex, "timeline");
  const order = apex.meta.narrativeOrder!;
  let prevX = -Infinity;
  for (const id of order) {
    const x = layout.positions.get(id)!.x;
    assert.ok(x > prevX, `${id} should be to the right of prior spine events`);
    prevX = x;
  }
});

test("design mode lays out only user-category rows and screens", () => {
  const layout = computeLayout(apex, "design");
  assert.equal(layout.streamRows.every((r) => r.band === "ui"), true);
  assert.ok(layout.streamRows.length >= 7);
  const screens = apex.nodes.filter((n) => n.type === "screen");
  for (const s of screens) {
    assert.ok(layout.positions.has(s.id), `${s.id} missing in design layout`);
  }
  const evt = apex.nodes.find((n) => n.type === "event");
  assert.ok(evt);
  assert.equal(layout.positions.has(evt.id), false);
});

test("stream mode keeps separate event streams", () => {
  const layout = computeLayout(apex, "stream");
  assert.ok(layout.streamRows.filter((r) => r.band === "events").length >= 4);
});

test("hotel timeline lays out command and data table with events", () => {
  const layout = computeLayout(hotel, "timeline");
  assert.ok(layout.positions.has("cmd-book-room"));
  assert.ok(layout.positions.has("data-table-availability"));
  const evtY = layout.positions.get("evt-room-booked")!.y;
  const cmdY = layout.positions.get("cmd-book-room")!.y;
  assert.notEqual(evtY, cmdY);
  assert.ok(Math.abs(evtY - cmdY) > NODE_H);
});

test("apex timeline includes commands and screens from enriched model", () => {
  const layout = computeLayout(apex, "timeline");
  assert.equal(apex.meta.modelVersion, 10);
  assert.ok(apex.nodes.some((n) => n.type === "dataTable"));
  assert.ok(apex.nodes.some((n) => n.type === "bridge" && n.faces !== "person"));
  assert.ok(apex.nodes.some((n) => n.type === "command"));
  assert.ok(apex.nodes.some((n) => n.type === "screen"));
  assert.ok(layout.positions.has("cmd-register-device"));
  assert.ok(layout.positions.has("scr-auth-google"));
  assert.ok(layout.positions.has("cmd-submit-exam"));
  const evtY = layout.positions.get("evt-device-registered")!.y;
  const cmdY = layout.positions.get("cmd-register-device")!.y;
  assert.notEqual(evtY, cmdY);
});

test("apex timeline places external Paystack checkout with the payment page column", () => {
  const layout = computeLayout(apex, "timeline");
  const checkout = layout.positions.get("bridge-paystack-checkout");
  const payment = layout.positions.get("scr-payment-page");
  const statusPage = layout.positions.get("scr-transaction-status");
  const successAutoRedirectPos = layout.positions.get("bridge-auto-redirect-success");
  const failureAutoRedirectPos = layout.positions.get("bridge-auto-redirect-failure");
  const payButton = layout.positions.get("bridge-license-checkout-modal");
  assert.ok(checkout, "Paystack checkout missing from timeline layout");
  assert.ok(payment);
  assert.ok(statusPage);
  assert.ok(successAutoRedirectPos);
  assert.ok(failureAutoRedirectPos);
  assert.ok(payButton);
  // Must not park at the left spine (workflow index 0) — same neighborhood as payment page.
  assert.ok(checkout.x > payButton.x, "checkout should be after License Checkout Modal");
  assert.ok(Math.abs(checkout.x - payment.x) < 400, "checkout should sit near payment page");
  assert.equal(checkout.y, payment.y);
  // Payment → checkout → success auto-redirect → failure auto-redirect → transaction status
  assert.ok(payment.x < checkout.x, "checkout fills left after payment (status no longer ahead)");
  assert.ok(checkout.x < successAutoRedirectPos.x);
  assert.ok(successAutoRedirectPos.x < failureAutoRedirectPos.x);
  assert.ok(
    failureAutoRedirectPos.x < statusPage.x,
    "Transaction Status Page should sit after Paystack Failure Return Route",
  );
  assert.equal(statusPage.y, failureAutoRedirectPos.y);
  const external = apex.nodes.find((n) => n.id === "bridge-paystack-checkout");
  assert.ok(external?.type === "bridge" && external.hostedExternally === true);
  assert.equal(external.name, "Paystack Checkout Page");
  assert.equal(
    apex.nodes.find((n) => n.id === "scr-transaction-status")?.name,
    "Transaction Status Page",
  );
  assert.equal(apex.nodes.find((n) => n.id === "bridge-success-page"), undefined);
  assert.equal(apex.nodes.find((n) => n.id === "bridge-cancel-page"), undefined);
  assert.equal(
    apex.nodes.find((n) => n.id === "evt-customer-redirected-to-success")?.name,
    "Customer Redirected From Checkout Page To Success URL",
  );
  assert.equal(
    apex.nodes.find((n) => n.id === "evt-customer-redirected-to-cancel")?.name,
    "Customer Redirected From Checkout Page To Cancel URL",
  );
  assert.equal(apex.nodes.find((n) => n.id === "cmd-record-customer-redirect"), undefined);
  const successAutoRedirect = apex.nodes.find((n) => n.id === "bridge-auto-redirect-success");
  const failureAutoRedirect = apex.nodes.find((n) => n.id === "bridge-auto-redirect-failure");
  assert.ok(successAutoRedirect?.type === "bridge" && successAutoRedirect.appRoute === true);
  assert.ok(failureAutoRedirect?.type === "bridge" && failureAutoRedirect.appRoute === true);
  assert.equal(successAutoRedirect.name, "Paystack Success Return Route");
  assert.equal(failureAutoRedirect.name, "Paystack Failure Return Route");
  assert.equal(
    formatUiCategoryLabel({
      kind: "bridge",
      name: successAutoRedirect.name,
      appRoute: true,
    }),
    "App Route",
  );
  const successRedirectCmd = apex.nodes.find((n) => n.id === "cmd-record-customer-redirect-success");
  const failureRedirectCmd = apex.nodes.find((n) => n.id === "cmd-record-customer-redirect-failure");
  assert.ok(successRedirectCmd?.type === "command");
  assert.ok(failureRedirectCmd?.type === "command");
  assert.equal(
    successRedirectCmd.name,
    "Record Customer Redirect From Checkout Page To Success URL",
  );
  assert.equal(
    failureRedirectCmd.name,
    "Record Customer Redirect From Checkout Page To Cancel URL",
  );
  assert.deepEqual(successRedirectCmd.produces, ["evt-customer-redirected-to-success"]);
  assert.deepEqual(failureRedirectCmd.produces, ["evt-customer-redirected-to-cancel"]);
  assert.deepEqual(
    apex.edges
      .filter((e) => e.rel === "issues" && e.from === "scr-transaction-status")
      .map((e) => e.to),
    [],
    "Transaction Status Page stands alone and issues no command",
  );
  assert.ok(
    apex.edges.some(
      (e) =>
        e.rel === "issues" &&
        e.from === "bridge-auto-redirect-success" &&
        e.to === "cmd-record-customer-redirect-success",
    ),
  );
  assert.ok(
    apex.edges.some(
      (e) =>
        e.rel === "issues" &&
        e.from === "bridge-auto-redirect-failure" &&
        e.to === "cmd-record-customer-redirect-failure",
    ),
  );
  const payBridge = apex.nodes.find((n) => n.id === "bridge-license-checkout-modal");
  assert.ok(payBridge?.type === "bridge");
  assert.deepEqual(payBridge.parents, ["License Purchase Page"]);
  assert.deepEqual(
    payBridge.fields?.map((f) => f.name),
    ["cohort_window_id", "cohort_window_name", "basic_price_in_kobo", "premium_price_in_kobo", "license_type", "payment_method", "user_id"],
  );
  const crossing = bridgeFieldsBySource(payBridge);
  assert.deepEqual(
    crossing.map((f) => f.source),
    ["dataTable", "dataTable", "dataTable", "dataTable", "userInput", "userInput", "session"],
    "License Checkout Modal: four from data tables (prices stay in Kobo on the bridge), two typed by the user, one from the session",
  );
  assert.equal(
    payBridge.fields?.find((f) => f.name === "payment_method")?.type,
    "atom",
  );
  assert.match(
    String(payBridge.fields?.find((f) => f.name === "payment_method")?.description),
    /Payment method collected from the learner at checkout\. One of either Paystack or Monnify\./,
  );
  assert.deepEqual(
    groupBridgeFields(crossing).map((group) => group.label),
    ["Gotten From Data Table", "Gotten From User Input", "Gotten From Session"],
  );
  const initiateLicense = apex.nodes.find((n) => n.id === "cmd-initiate-license-purchase");
  assert.ok(initiateLicense?.type === "command");
  assert.equal(initiateLicense.name, "Initiate License Purchase");
  assert.deepEqual(initiateLicense.produces, ["evt-license-purchase-initiated"]);
  assert.deepEqual(
    initiateLicense.fields?.map((f) => [f.name, f.type]),
    [
      ["license_purchase_id", "auto_generated_uuid"],
      ["user_id", "uuid"],
      ["cohort_window_id", "uuid"],
      ["license_type", "atom"],
      ["payment_method", "atom"],
    ],
  );
  assert.equal(initiateLicense.input[0]?.source.kind, "generated");
  assert.equal(
    initiateLicense.fields?.find((f) => f.name === "payment_method")?.type,
    "atom",
  );
  assert.match(
    String(initiateLicense.fields?.find((f) => f.name === "payment_method")?.description),
    /Payment method collected from the learner at checkout\. One of either Paystack or Monnify\./,
  );
  assert.deepEqual(
    initiateLicense.input.map((f) => f.name),
    ["license_purchase_id", "user_id", "cohort_window_id", "license_type", "payment_method"],
  );
  assert.equal(
    initiateLicense.input.find((f) => f.name === "payment_method")?.type,
    "atom",
  );
  const licenseInitiated = apex.nodes.find((n) => n.id === "evt-license-purchase-initiated");
  assert.ok(licenseInitiated?.type === "event");
  assert.equal(licenseInitiated.name, "License Purchase Initiated");
  assert.equal(licenseInitiated.streamId, "stream-licensing");
  assert.deepEqual(
    licenseInitiated.fields?.map((f) => [f.name, f.type]),
    [
      ["license_purchase_id", "uuid"],
      ["user_id", "uuid"],
      ["cohort_window_id", "uuid"],
      ["license_type", "atom"],
      ["payment_method", "atom"],
    ],
  );
  assert.equal(
    licenseInitiated.fields?.find((f) => f.name === "payment_method")?.type,
    "atom",
  );
  assert.match(
    String(licenseInitiated.fields?.find((f) => f.name === "payment_method")?.description),
    /Payment method collected from the learner when the license purchase was initiated\. One of either Paystack or Monnify\./,
  );
  const licenseIssued = apex.nodes.find((n) => n.id === "evt-license-issued");
  assert.ok(licenseIssued?.type === "event");
  assert.equal(licenseIssued.name, "License Issued");
  assert.equal(licenseIssued.streamId, "stream-licensing");
  assert.equal(
    apex.edges.some((e) => e.from === "evt-license-issued" || e.to === "evt-license-issued"),
    false,
    "License Issued is standalone — not wired yet",
  );
  const licensingStream = apex.streams.find((s) => s.id === "stream-licensing");
  assert.ok(licensingStream);
  assert.equal(licensingStream.name, "visitor wants access to the app");
  const initiatedLicenseTable = apex.nodes.find(
    (n) => n.id === "data-table-initiated-license-purchases",
  );
  assert.ok(initiatedLicenseTable?.type === "dataTable");
  assert.equal(initiatedLicenseTable.name, "Initiated License Purchases");
  assert.deepEqual(initiatedLicenseTable.fedBy, ["evt-license-purchase-initiated"]);
  assert.deepEqual(
    initiatedLicenseTable.fields.map((f) => [f.name, f.type]),
    [
      ["license_purchase_id", "uuid"],
      ["user_id", "uuid"],
      ["cohort_window_id", "uuid"],
      ["license_type", "atom"],
    ],
  );
  assert.equal(
    initiatedLicenseTable.fields[0]?.source.kind === "fromEvent"
      ? initiatedLicenseTable.fields[0].source.field
      : undefined,
    "license_purchase_id",
  );
  const openCohortWindows = apex.nodes.find((n) => n.id === "data-table-open-cohort-windows");
  assert.ok(openCohortWindows?.type === "dataTable");
  assert.equal(openCohortWindows.name, "Open Cohort Windows");
  assert.equal(openCohortWindows.contextId, "slice-available-license-cards");
  assert.deepEqual(openCohortWindows.fedBy, ["evt-mmdp-cohort-window-opened"]);
  assert.deepEqual(
    openCohortWindows.fields.map((f) => f.name),
    ["cohort_window_id", "cohort_window_name", "basic_price_in_kobo", "premium_price_in_kobo"],
  );
  assert.equal(
    openCohortWindows.fields.some((f) => f.name === "program"),
    false,
    "Open Cohort Windows must not include program",
  );
  const availableLicenseCards = apex.nodes.find((n) => n.id === "bridge-available-license-cards");
  assert.ok(availableLicenseCards?.type === "bridge");
  assert.equal(availableLicenseCards.name, "Available License Cards");
  assert.equal(availableLicenseCards.contextId, "slice-available-license-cards");
  assert.deepEqual(availableLicenseCards.parents, ["License Purchase Page"]);
  assert.deepEqual(
    availableLicenseCards.fields?.map((f) => f.name),
    ["cohort_window_id", "cohort_window_name"],
  );
  assert.equal(
    availableLicenseCards.fields?.some((f) => f.name === "price_in_kobo"),
    false,
    "Available License Cards does not show price",
  );
  assert.deepEqual(
    bridgeFieldsBySource(availableLicenseCards).map((f) => f.source),
    ["dataTable", "dataTable"],
    "Available License Cards fields are read from a data table",
  );
  assert.notEqual(
    availableLicenseCards.contextId,
    apex.nodes.find((n) => n.id === "bridge-license-checkout-modal")?.contextId,
    "Available License Cards is a different slice from License Checkout Modal",
  );
  assert.equal(apex.nodes.find((n) => n.id === "bridge-available-licenses"), undefined);
  assert.equal(apex.nodes.find((n) => n.id === "bridge-pay-with-paystack"), undefined);
  assert.equal(apex.nodes.find((n) => n.id === "bridge-license-checkout-page"), undefined);
  
  const cohortOpened = apex.nodes.find((n) => n.id === "evt-mmdp-cohort-window-opened");
  assert.ok(cohortOpened?.type === "event");
  assert.equal(cohortOpened.name, "MMDP Cohort Window Opened");
  assert.deepEqual(
    cohortOpened.fields?.map((f) => f.name),
    ["cohort_window_id", "cohort_window_name", "basic_price_in_kobo", "premium_price_in_kobo"],
  );
  for (const price of ["basic_price_in_kobo", "premium_price_in_kobo"]) {
    assert.equal(cohortOpened.fields?.find((f) => f.name === price)?.type, "integer");
    assert.match(String(cohortOpened.fields?.find((f) => f.name === price)?.description), /Kobo/);
  }
  assert.equal(cohortOpened.fields?.find((f) => f.name === "cohort_window_id")?.type, "uuid");
  assert.equal(cohortOpened.fields?.some((f) => f.name === "program"), false, "MMDP windows have no program field");
  const openCohortWindowFields = apex.nodes.find((n) => n.id === "cmd-open-mmdp-cohort-window");
  assert.ok(openCohortWindowFields?.type === "command");
  assert.deepEqual(
    openCohortWindowFields.fields?.map((f) => [f.name, f.type]),
    [
      ["cohort_window_id", "auto_generated_uuid"],
      ["cohort_window_name", "string"],
      ["basic_price_in_kobo", "integer"],
      ["premium_price_in_kobo", "integer"],
    ],
  );
  assert.equal(openCohortWindowFields.input[0]?.source.kind, "generated");
  assert.equal(
    openCohortWindowFields.fields?.find((f) => f.name === "cohort_window_id")?.description,
    "Auto-generated ID for this cohort window.",
  );
  for (const name of ["cohort_window_name", "basic_price_in_kobo", "premium_price_in_kobo"]) {
    assert.equal(
      openCohortWindowFields.fields?.find((f) => f.name === name)?.description,
      cohortOpened.fields?.find((f) => f.name === name)?.description,
    );
  }
  const cohortClosed = apex.nodes.find((n) => n.id === "evt-cohort-window-closed");
  assert.ok(cohortClosed?.type === "event");
  assert.equal(cohortClosed.name, "Cohort Window Closed");
  assert.deepEqual(
    cohortClosed.fields?.map((f) => f.name),
    ["cohort_window_id"],
  );
  assert.equal(cohortClosed.fields?.[0]?.type, "uuid");
  assert.equal(
    (apex.meta.narrativeOrder ?? []).at(-1),
    "evt-cohort-window-closed",
    "Cohort Window Closed should be the last narrative event",
  );
  assert.ok(
    apex.edges.some(
      (e) =>
        e.rel === "rendersOn" &&
        e.from === "data-table-open-cohort-windows" &&
        e.to === "bridge-available-license-cards",
    ),
    "Open Cohort Windows should feed Available License Cards",
  );
  assert.ok(
    apex.edges.some(
      (e) =>
        e.rel === "rendersOn" &&
        e.from === "data-table-open-cohort-windows" &&
        e.to === "bridge-license-checkout-modal",
    ),
    "Open Cohort Windows should feed License Checkout Modal",
  );
  assert.equal(
    formatDataTableLaneLabel(apex, "data-table-open-cohort-windows"),
    "For: License Purchase Page",
    "Open Cohort Windows Context is the License Purchase Page, not a component on it",
  );
  assert.equal(
    apex.edges.some(
      (e) =>
        e.rel === "issues" &&
        e.from === "bridge-available-license-cards" &&
        e.to === "cmd-initiate-license-purchase",
    ),
    false,
    "Available License Cards must not issue Initiate License Purchase",
  );
  const openCohortWindowsPos = layout.positions.get("data-table-open-cohort-windows");
  const availableLicenseCardsPos = layout.positions.get("bridge-available-license-cards");
  const initiateLicensePosForCatalog = layout.positions.get("cmd-initiate-license-purchase");
  const licenseCheckoutModalPos = layout.positions.get("bridge-license-checkout-modal");
  assert.ok(
    openCohortWindowsPos && availableLicenseCardsPos && initiateLicensePosForCatalog && licenseCheckoutModalPos,
  );
  assert.equal(
    availableLicenseCardsPos.x,
    openCohortWindowsPos.x,
    "Available License Cards and Open Cohort Windows should share a column (vertical stack)",
  );
  assert.ok(
    availableLicenseCardsPos.y < openCohortWindowsPos.y,
    "Available License Cards (UI) should sit above Open Cohort Windows (data table)",
  );
  assert.ok(
    openCohortWindowsPos.x < initiateLicensePosForCatalog.x,
    "Open Cohort Windows slice should sit left of Initiate License Purchase",
  );
  assert.ok(
    availableLicenseCardsPos.x < licenseCheckoutModalPos.x,
    "Available License Cards should sit left of License Checkout Modal",
  );
  const subChargeAuto = apex.nodes.find((n) => n.id === "bridge-subscription-charge");
  assert.ok(subChargeAuto?.type === "bridge");
  assert.equal(subChargeAuto.name, "Paystack Payment Initiator");
  assert.equal(subChargeAuto.streamId, "lane-authenticated-learner");
  assert.equal(
    reactiveBridgeActorLabel(subChargeAuto.id, "Who: Authenticated Learner"),
    undefined,
    "Paystack Payment Initiator has no separate actor line",
  );
  assert.equal(
    apex.streams.find((s) => s.id === "lane-license-purchase-process-manager"),
    undefined,
  );
  assert.equal(
    apex.streams.some((s) => s.name === "License Purchase Process Manager"),
    false,
  );
  assert.deepEqual(subChargeAuto.observes, [
    "data-table-initiated-license-purchases",
    "data-table-cohort-window-prices",
  ]);
  assert.equal(subChargeAuto.externalName, "Paystack's Initialize Transaction Endpoint");
  assert.deepEqual(
    bridgeFieldsBySource(subChargeAuto).map((field) => [field.name, field.type, field.source]),
    [
      ["email", "string", "dataTable"],
      ["license_purchase_id", "uuid", "dataTable"],
      ["license_type", "atom", "dataTable"],
      ["basic_price_in_kobo", "integer", "dataTable"],
      ["premium_price_in_kobo", "integer", "dataTable"],
      ["status", "boolean", "externalApiResponse"],
      ["message", "string", "externalApiResponse"],
      ["authorization_url", "string", "externalApiResponse"],
      ["access_code", "string", "externalApiResponse"],
      ["reference", "string", "externalApiResponse"],
    ],
  );
  assert.equal(formatExternalLabel(subChargeAuto.externalName), "External: Paystack's Initialize Transaction Endpoint");
  const singleCharge = apex.nodes.find((n) => n.id === "cmd-record-single-charge-initiation");
  assert.ok(singleCharge?.type === "command");
  assert.equal(singleCharge.apiClientResponse, undefined);
  assert.ok(
    apex.edges.some(
      (e) =>
        e.rel === "issues" &&
        e.from === "bridge-license-checkout-modal" &&
        e.to === "cmd-initiate-license-purchase",
    ),
    "License Checkout Modal should issue Initiate License Purchase",
  );
  assert.equal(
    apex.edges.some(
      (e) =>
        e.rel === "issues" &&
        e.from === "bridge-license-checkout-modal" &&
        e.to === "cmd-record-single-charge-initiation",
    ),
    false,
  );
  assert.ok(
    apex.edges.some(
      (e) =>
        e.rel === "issues" &&
        e.from === "bridge-subscription-charge" &&
        e.to === "cmd-record-single-charge-initiation",
    ),
    "Paystack Payment Initiator should issue Record Single Charge Initiation",
  );
  const observeEdge = apex.edges.find(
    (e) =>
      e.rel === "observes" &&
      e.from === "data-table-initiated-license-purchases" &&
      e.to === "bridge-subscription-charge",
  );
  assert.ok(
    observeEdge,
    "Initiated License Purchases should connect into Paystack Payment Initiator",
  );
  assert.equal(apex.nodes.some((n) => n.id === "data-table-registered-emails"), false, "Registered Emails is not in the model");
  const narrative = apex.meta.narrativeOrder ?? [];
  assert.equal(
    narrative.indexOf("evt-license-purchase-initiated") + 1,
    narrative.indexOf("evt-single-charge-initiated"),
    "License Purchase Initiated should sit immediately before Single Charge Initiated on the timeline spine",
  );
  const initiateLicensePos = layout.positions.get("cmd-initiate-license-purchase");
  const licenseInitiatedPos = layout.positions.get("evt-license-purchase-initiated");
  const initiatedLicensePos = layout.positions.get("data-table-initiated-license-purchases");
  const subChargePos = layout.positions.get("bridge-subscription-charge");
  const singleChargePos = layout.positions.get("cmd-record-single-charge-initiation");
  assert.ok(
    initiateLicensePos &&
      licenseInitiatedPos &&
      initiatedLicensePos &&
      subChargePos &&
      singleChargePos,
  );
  const userRegistered = apex.nodes.find((n) => n.id === "evt-user-registered");
  assert.ok(userRegistered?.type === "event");
  assert.equal(userRegistered.name, "User Registered");
  assert.equal(userRegistered.streamId, "stream-user");
  assert.deepEqual(
    userRegistered.fields?.map((field) => [field.name, field.type]),
    [
      ["user_id", "uuid"],
      ["encrypted_email", "string"],
      ["encrypted_first_name", "string"],
      ["encrypted_last_name", "string"],
    ],
  );
  assert.match(
    String(userRegistered.fields?.find((field) => field.name === "encrypted_email")?.description),
    /Stored encrypted with the user's privacy key \(Cloak\), not plain\./,
  );
  assert.deepEqual(
    apex.nodes.filter((n) => n.type === "command" && n.produces.includes("evt-user-registered")).map((n) => n.name),
    ["Register User"],
    "User Registered is produced by Register User (Google Auth sketch)",
  );
  assert.deepEqual(
    apex.edges.filter((e) => e.from === "evt-user-registered" || e.to === "evt-user-registered").map((e) => e.rel).sort(),
    ["produces"],
  );
  const userRegisteredPos = layout.positions.get("evt-user-registered");
  assert.ok(userRegisteredPos);
  // User Registered now has its own command and automation column (Register User), so it need not sit under a table.
  assert.equal(userRegisteredPos.y, licenseInitiatedPos.y);
  const cohortWindowPrices = apex.nodes.find((n) => n.id === "data-table-cohort-window-prices");
  assert.ok(cohortWindowPrices?.type === "dataTable");
  assert.equal(cohortWindowPrices.name, "Cohort Window Prices");
  assert.deepEqual(
    cohortWindowPrices.fields.map((field) => [field.name, field.type]),
    [
      ["cohort_window_id", "uuid"],
      ["basic_price_in_kobo", "integer"],
      ["premium_price_in_kobo", "integer"],
    ],
  );
  assert.deepEqual(cohortWindowPrices.fedBy, ["evt-mmdp-cohort-window-opened"]);
  assert.equal(
    formatDataTableLaneLabel(apex, cohortWindowPrices.id),
    "For: Paystack Payment Initiator",
  );
  assert.ok(
    apex.edges.some(
      (e) =>
        e.rel === "updates" &&
        e.from === "evt-mmdp-cohort-window-opened" &&
        e.to === "data-table-cohort-window-prices",
    ),
    "MMDP Cohort Window Opened should feed Cohort Window Prices",
  );
  assert.ok(
    apex.edges.some(
      (e) =>
        e.rel === "observes" &&
        e.from === "data-table-cohort-window-prices" &&
        e.to === "bridge-subscription-charge",
    ),
    "Cohort Window Prices should connect into Paystack Payment Initiator",
  );
  const cohortOpenedPos = layout.positions.get("evt-mmdp-cohort-window-opened");
  const cohortWindowPricesPos = layout.positions.get("data-table-cohort-window-prices");
  assert.ok(cohortOpenedPos && cohortWindowPricesPos);
  assert.equal(cohortWindowPricesPos.y, initiatedLicensePos.y);
  assert.ok(cohortOpenedPos.x < licenseInitiatedPos.x);
  const openCohortWindow = apex.nodes.find((n) => n.id === "cmd-open-mmdp-cohort-window");
  assert.ok(openCohortWindow?.type === "command");
  assert.equal(openCohortWindow.name, "Open MMDP Cohort Window");
  assert.deepEqual(openCohortWindow.produces, ["evt-mmdp-cohort-window-opened"]);
  assert.ok(
    apex.edges.some(
      (e) =>
        e.rel === "produces" &&
        e.from === "cmd-open-mmdp-cohort-window" &&
        e.to === "evt-mmdp-cohort-window-opened",
    ),
    "Open MMDP Cohort Window should produce MMDP Cohort Window Opened",
  );
  const openCohortWindowPos = layout.positions.get("cmd-open-mmdp-cohort-window");
  assert.ok(openCohortWindowPos);
  assert.equal(openCohortWindowPos.x, cohortOpenedPos.x);
  assert.ok(openCohortWindowPos.y < cohortOpenedPos.y);
  const windowOpeningForm = apex.nodes.find((n) => n.id === "bridge-mmdp-window-opening-form");
  assert.ok(windowOpeningForm?.type === "bridge");
  assert.equal(windowOpeningForm.name, "MMDP Window Opening Form");
  assert.equal(windowOpeningForm.notes, undefined);
  assert.deepEqual(windowOpeningForm.parents, ["Cohort Window Page"]);
  assert.equal(windowOpeningForm.actor, "Product admin");
  assert.deepEqual(
    groupBridgeFields(bridgeFieldsBySource(windowOpeningForm)).map((group) => [group.label, group.fields.map((field) => [field.name, field.type])]),
    [["Gotten From User Input", [
      ["cohort_window_name", "string"],
      ["basic_price_in_naira", "decimal"],
      ["premium_price_in_naira", "decimal"],
    ]]],
  );
  assert.equal(
    formatUiCategoryLabel({ kind: windowOpeningForm.type, name: windowOpeningForm.name, parents: windowOpeningForm.parents }),
    "Component In Web Page",
  );
  assert.equal(
    formatParentsLabel(windowOpeningForm.parents ?? []),
    "Location: Cohort Window Page",
  );
  assert.ok(
    apex.edges.some(
      (e) => e.rel === "issues" && e.from === "bridge-mmdp-window-opening-form" && e.to === "cmd-open-mmdp-cohort-window",
    ),
    "MMDP Window Opening Form should issue Open MMDP Cohort Window",
  );
  const windowOpeningFormPos = layout.positions.get("bridge-mmdp-window-opening-form");
  assert.ok(windowOpeningFormPos);
  assert.equal(windowOpeningFormPos.x, openCohortWindowPos.x);
  assert.ok(windowOpeningFormPos.y < openCohortWindowPos.y);
  const openWindowList = apex.nodes.find((n) => n.id === "bridge-open-window-list");
  assert.ok(openWindowList?.type === "bridge");
  assert.equal(openWindowList.name, "Open Window List");
  assert.equal(openWindowList.actor, "Product admin");
  assert.deepEqual(openWindowList.parents, ["Cohort Window Page"]);
  assert.equal(
    formatUiCategoryLabel({ kind: openWindowList.type, name: openWindowList.name, parents: openWindowList.parents }),
    "Component In Web Page",
  );
  const openWindows = apex.nodes.find((n) => n.id === "data-table-open-windows");
  assert.ok(openWindows?.type === "dataTable");
  assert.equal(openWindows.name, "Open Windows");
  assert.deepEqual(openWindows.fedBy, ["evt-mmdp-cohort-window-opened"]);
  assert.deepEqual(
    openWindows.fields.map((field) => [field.name, field.type]),
    [
      ["cohort_window_id", "uuid"],
      ["cohort_window_name", "string"],
      ["basic_price_in_kobo", "integer"],
      ["premium_price_in_kobo", "integer"],
    ],
  );
  assert.equal(formatDataTableLaneLabel(apex, openWindows.id), "For: Cohort Window Page");
  assert.ok(
    apex.edges.some(
      (e) =>
        e.rel === "updates" &&
        e.from === "evt-mmdp-cohort-window-opened" &&
        e.to === "data-table-open-windows",
    ),
    "MMDP Cohort Window Opened should feed Open Windows",
  );
  assert.ok(
    apex.edges.some(
      (e) =>
        e.rel === "rendersOn" &&
        e.from === "data-table-open-windows" &&
        e.to === "bridge-open-window-list",
    ),
    "Open Windows should feed Open Window List",
  );
  const openWindowsPos = layout.positions.get("data-table-open-windows");
  const openWindowListPos = layout.positions.get("bridge-open-window-list");
  assert.ok(openWindowsPos && openWindowListPos);
  assert.ok(openWindowsPos.x > windowOpeningFormPos.x);
  assert.equal(openWindowListPos.x, openWindowsPos.x);
  assert.equal(openWindowListPos.y, windowOpeningFormPos.y);
  assert.equal(openWindowsPos.y, openCohortWindowPos.y);
  assert.equal(initiateLicensePos.x, licenseInitiatedPos.x);
  assert.ok(initiateLicensePos.x < singleChargePos.x);
  assert.ok(initiatedLicensePos.x <= singleChargePos.x);
  assert.ok(Math.abs(subChargePos.x - singleChargePos.x) < 1);
  assert.ok(
    payButton.x <= initiateLicensePos.x && initiateLicensePos.x < singleChargePos.x,
    "License Checkout Modal → Initiate License Purchase column should precede Record Single Charge Initiation",
  );
  const redirect = apex.edges.find(
    (e) =>
      e.rel === "redirectsTo" &&
      e.from === "scr-payment-page" &&
      e.to === "bridge-paystack-checkout",
  );
  assert.ok(redirect, "License Purchase Page should redirect to Paystack Checkout Page");
  const checkoutToSuccess = apex.edges.find(
    (e) =>
      e.rel === "redirectsTo" &&
      e.from === "bridge-paystack-checkout" &&
      e.to === "bridge-auto-redirect-success",
  );
  const checkoutToFailure = apex.edges.find(
    (e) =>
      e.rel === "redirectsTo" &&
      e.from === "bridge-paystack-checkout" &&
      e.to === "bridge-auto-redirect-failure",
  );
  assert.ok(checkoutToSuccess, "Paystack Checkout Page should redirect to Paystack Success Return Route");
  assert.ok(checkoutToFailure, "Paystack Checkout Page should redirect to Paystack Failure Return Route");
  const successToStatus = apex.edges.find(
    (e) =>
      e.rel === "redirectsTo" &&
      e.from === "bridge-auto-redirect-success" &&
      e.to === "scr-transaction-status",
  );
  const failureToStatus = apex.edges.find(
    (e) =>
      e.rel === "redirectsTo" &&
      e.from === "bridge-auto-redirect-failure" &&
      e.to === "scr-transaction-status",
  );
  assert.ok(successToStatus, "Paystack Success Return Route should redirect to Transaction Status Page");
  assert.ok(failureToStatus, "Paystack Failure Return Route should redirect to Transaction Status Page");
  assert.equal(
    apex.edges.filter(
      (e) =>
        e.rel === "redirectsTo" &&
        e.from === "bridge-paystack-checkout" &&
        e.to === "scr-transaction-status",
    ).length,
    0,
    "Checkout should not redirect straight to Transaction Status Page",
  );
  const flowEdges = buildEdges(apex, layout.positions);
  assert.ok(flowEdges.length > 0);
  const markerColors = new Set<string>();
  for (const flowEdge of flowEdges) {
    const stroke = flowEdge.style?.stroke;
    assert.equal(typeof stroke, "string", `edge ${flowEdge.id} should have a stroke color`);
    assert.deepEqual(
      flowEdge.markerEnd,
      { type: "arrowclosed", orient: "auto", color: stroke },
      `edge ${flowEdge.id} arrowhead should match its own stroke color`,
    );
    markerColors.add(String(stroke));
  }
  assert.ok(
    markerColors.size > 1,
    "arrowheads should use per-edge colors, not one shared fill across all edges",
  );
  const flowObserve = flowEdges.find((e) => e.id === observeEdge!.id);
  const sampleRendersOn = apex.edges.find((e) => e.rel === "rendersOn");
  assert.ok(flowObserve && sampleRendersOn);
  const flowRendersOn = flowEdges.find((e) => e.id === sampleRendersOn.id);
  assert.ok(flowRendersOn);
  assert.equal(
    flowObserve.style?.stroke,
    flowRendersOn.style?.stroke,
    "observes (data table→bridge) should match data table→UI (rendersOn) stroke color",
  );
  assert.equal(flowObserve.style?.stroke, SOURCE_STROKE.dataTable);
  assert.equal(SOURCE_STROKE.bridge, SOURCE_STROKE.bridge);
  assert.equal(SOURCE_STROKE.event, "#f8d04d");
  const issueFromBridge = flowEdges.find((e) => e.id === "em-issue-10");
  assert.equal(issueFromBridge?.style?.stroke, SOURCE_STROKE.bridge);
  const strokeById = new Map(flowEdges.map((e) => [e.id, e.style?.stroke]));
  const sourceType = new Map(apex.nodes.map((n) => [n.id, n.type]));
  assert.equal(
    strokeById.get("em-issue-9"),
    SOURCE_STROKE.bridge,
    "bridge → command arrow matches the bridge",
  );
  assert.equal(
    strokeById.get("em-produce-cmd-initiate-license-purchase-evt-license-purchase-initiated"),
    SOURCE_STROKE.command,
    "command → event arrow matches the command",
  );
  assert.equal(
    strokeById.get("em-update-data-table-initiated-license-purchases-evt-license-purchase-initiated"),
    SOURCE_STROKE.event,
    "event → data table arrow matches the event",
  );
  assert.equal(
    strokeById.get("em-render-data-table-open-cohort-windows-bridge-license-checkout-modal"),
    SOURCE_STROKE.dataTable,
    "data table → bridge arrow matches the data table",
  );
  const outcomeCommands = new Set(
    apex.nodes.filter((n) => n.type === "command" && (n.outcomes?.length ?? 0) > 1).map((n) => n.id),
  );
  for (const edge of apex.edges) {
    // Links out of a command with several outcomes take their outcome's colour instead.
    if (edge.rel === "produces" && outcomeCommands.has(edge.from)) continue;
    const flow = strokeById.get(edge.id);
    const kind = sourceType.get(edge.from);
    assert.equal(flow, kind ? SOURCE_STROKE[kind] : undefined, `${edge.id} should match its source`);
  }
  const updateEdges = apex.edges.filter((e) => e.rel === "updates");
  assert.ok(updateEdges.length > 0);
  for (const edge of updateEdges) {
    const flow = flowEdges.find((e) => e.id === edge.id);
    assert.ok(flow);
    assert.equal(
      flow.style?.strokeWidth,
      2.5,
      `event→data table edge ${edge.id} should match main-line stroke width`,
    );
  }
  const byRel = new Map<string, typeof flowEdges>();
  for (const edge of apex.edges) {
    const flow = flowEdges.find((e) => e.id === edge.id);
    assert.ok(flow);
    const list = byRel.get(edge.rel) ?? [];
    list.push(flow);
    byRel.set(edge.rel, list);
  }
  for (const rel of ["issues", "produces", "updates", "rendersOn", "observes", "ordersBefore"] as const) {
    const list = byRel.get(rel) ?? [];
    assert.ok(list.length > 0, `${rel} edges should exist`);
    for (const flow of list) {
      assert.equal(
        flow.type,
        VERTICAL_ENTRY_EDGE_TYPE,
        `${rel} edge ${flow.id} should use deepened Bezier entry`,
      );
    }
  }
  for (const flow of byRel.get("loopsBack") ?? []) {
    assert.equal(flow.type, "smoothstep", "loopsBack stays smoothstep");
  }
  // Bottom-handle entry: end control sits directly below the target.
  const [bottomPath] = getVerticalEntryPath(0, 100, 200, 0, Position.Top, Position.Bottom);
  const bottomC2 = bottomPath.match(/C[-\d.]+,[-\d.]+ ([-\d.]+),([-\d.]+) 200,0$/);
  assert.ok(bottomC2);
  assert.equal(Number(bottomC2[1]), 200);
  assert.ok(Number(bottomC2[2]) > 0, "bottom entry bends up from below into the arrow");
  // Top-handle entry: end control sits directly above the target.
  const [topPath] = getVerticalEntryPath(0, 0, 0, 100, Position.Bottom, Position.Top);
  const topC2 = topPath.match(/C[-\d.]+,[-\d.]+ ([-\d.]+),([-\d.]+) 0,100$/);
  assert.ok(topC2);
  assert.equal(Number(topC2[1]), 0);
  assert.ok(Number(topC2[2]) < 100, "top entry bends down from above into the arrow");
  // Redirects: leave source right, enter target top, Bezier (no overhead smoothstep).
  for (const edge of [redirect, checkoutToSuccess, checkoutToFailure, successToStatus, failureToStatus]) {
    const flowRedirect = flowEdges.find((e) => e.id === edge!.id);
    assert.ok(flowRedirect);
    assert.equal(flowRedirect.type, VERTICAL_ENTRY_EDGE_TYPE);
    assert.equal(flowRedirect.sourceHandle, "r-out");
    assert.equal(flowRedirect.targetHandle, "t-in");
    assert.equal(flowRedirect.label, "redirect");
    assert.equal(flowRedirect.pathOptions, undefined);
    assert.match(String(flowRedirect.style?.strokeDasharray ?? ""), /5/);
  }
  // Clear-of-stickies redirect path: sharp early rise; label at the apex peak.
  const [clearPath, labelX, labelY] = getRedirectClearPath(100, 200, 400, 160);
  assert.match(clearPath, /^M100,200 C/);
  assert.ok(clearPath.includes("400,160"), "path ends at target top");
  // First cubic ends near the source (early rise), not mid-span.
  const firstCubicEnd = clearPath.match(/^M[\d.]+,[\d.]+ C[\d.]+,[\d.]+ [\d.]+,[\d.]+ ([\d.]+),([\d.]+)/);
  assert.ok(firstCubicEnd);
  assert.ok(Number(firstCubicEnd[1]) < 100 + 100, "rise completes early near the source");
  assert.ok(Number(firstCubicEnd[2]) < 160 - 40, "early segment reaches apex height");
  assert.equal(labelY, Number(firstCubicEnd[2]), "redirect label sits on the peak height");
  assert.ok(labelX > Number(firstCubicEnd[1]), "redirect label sits along the peak run");
  const [rightTopPath, rtLabelX, rtLabelY] = getVerticalEntryPath(
    100,
    200,
    400,
    160,
    Position.Right,
    Position.Top,
  );
  assert.equal(rightTopPath, clearPath);
  assert.equal(rtLabelX, labelX);
  assert.equal(rtLabelY, labelY);
});

test("formatParentsLabel uses singular Location and comma-separates many", () => {
  assert.equal(formatParentsLabel([]), null);
  assert.equal(formatParentsLabel(["License Purchase Page"]), "Location: License Purchase Page");
  assert.equal(
    formatParentsLabel(["License Purchase Page", "Transaction Status Page"]),
    "Locations: License Purchase Page, Transaction Status Page",
  );
});

test("sticky markup groups kind and parent in a header band with group spacing in CSS", () => {
  const stickySrc = readFileSync(join(here, "StickyNode.tsx"), "utf8");
  const cssSrc = readFileSync(join(here, "styles.css"), "utf8");
  assert.match(stickySrc, /className="sticky-header"/);
  assert.match(
    stickySrc,
    /sticky-header[\s\S]*?className="kind"[\s\S]*?contextInHeader[\s\S]*?sticky-parents[\s\S]*?className="name"/,
  );
  assert.match(stickySrc, /contextInHeader[\s\S]*kind === "command"[\s\S]*kind === "event"/);
  assert.match(
    stickySrc,
    /dataTableMetaBelow[\s\S]*contextLabel[\s\S]*sticky-data-table-context/,
  );
  assert.doesNotMatch(
    stickySrc,
    /dataTableMetaBelow[\s\S]*sticky-data-table-context[\s\S]{0,240}d\.whoLabel/,
  );
  assert.match(stickySrc, /whoInHeader[\s\S]*reactiveBridge/);
  assert.match(cssSrc, /\.sticky-header\s*\{[^}]*gap:\s*0\.1rem/s);
  assert.match(cssSrc, /\.sticky-header\s*\{[^}]*margin-bottom:\s*0\.9rem/s);
  assert.match(cssSrc, /\.sticky-lane\s*\{[^}]*margin-top:\s*0\.4rem/s);
  assert.match(cssSrc, /\.sticky-header \.sticky-lane\s*\{[^}]*margin-top:\s*0/s);
  assert.match(cssSrc, /\.sticky\s*\{[^}]*padding:\s*0\.72rem 0\.8rem/s);
});

test("bridges use one card color and events stay yellow", () => {
  const cssSrc = readFileSync(join(here, "styles.css"), "utf8");
  const shared = cssSrc.match(/\.sticky\.bridge\s*\{[^}]+\}/s)?.[0] ?? "";
  assert.match(shared, /#e7eef6/);
  assert.match(shared, /#c5d4e8/);
  assert.doesNotMatch(cssSrc, /#f7f1e4|#e7dcc6|#b08968/);
  assert.match(cssSrc, /\.sticky\.event\s*\{[^}]*#f8d04d/s);
  const canvasSrc = readFileSync(join(here, "BlueprintCanvas.tsx"), "utf8");
  assert.match(canvasSrc, /k === "bridge"/);
  assert.doesNotMatch(canvasSrc, /#e7dcc6/);
});

test("Location (parent) and Context share quieter meta style vs Who lane, except bridges flip", () => {
  const stickySrc = readFileSync(join(here, "StickyNode.tsx"), "utf8");
  const cssSrc = readFileSync(join(here, "styles.css"), "utf8");
  const parentsBlock = cssSrc.match(/\.sticky-parents\s*\{[^}]+\}/s)?.[0] ?? "";
  const laneBlock = cssSrc.match(/\.sticky-lane\s*\{[^}]+\}/s)?.[0] ?? "";
  const bridgeLocationBlock =
    cssSrc.match(/\.sticky-bridge-location\s*\{[^}]+\}/s)?.[0] ?? "";
  assert.match(parentsBlock, /font-style:\s*italic/);
  assert.match(parentsBlock, /opacity:\s*0\.62/);
  assert.match(parentsBlock, /font-weight:\s*500/);
  assert.match(laneBlock, /font-weight:\s*600/);
  assert.match(laneBlock, /opacity:\s*0\.82/);
  assert.doesNotMatch(laneBlock, /font-style:\s*italic/);
  // Location and For: prefix weak italic; value same weight, upright and full opacity.
  const forBlock = cssSrc.match(/\.sticky-data-table-context\s*\{[^}]+\}/s)?.[0] ?? "";
  const prefixBlock = cssSrc.match(/\.sticky-meta-prefix\s*\{[^}]+\}/s)?.[0] ?? "";
  const valueBlock = cssSrc.match(/\.sticky-meta-value\s*\{[^}]+\}/s)?.[0] ?? "";
  assert.match(bridgeLocationBlock, /font-weight:\s*800/);
  assert.match(bridgeLocationBlock, /font-style:\s*normal/);
  assert.match(bridgeLocationBlock, /opacity:\s*1/);
  assert.match(forBlock, /font-weight:\s*800/);
  assert.match(forBlock, /font-style:\s*normal/);
  assert.match(prefixBlock, /font-weight:\s*500/);
  assert.match(prefixBlock, /font-style:\s*italic/);
  assert.match(prefixBlock, /opacity:\s*0\.62/);
  assert.match(valueBlock, /font-weight:\s*500/);
  assert.match(valueBlock, /font-style:\s*normal/);
  assert.match(stickySrc, /sticky-meta-prefix/);
  assert.match(stickySrc, /sticky-meta-value/);
  assert.match(stickySrc, /isPersonUi \? "sticky-bridge-location" : "sticky-parents"/);
  assert.match(stickySrc, /isPersonUi \? "sticky-parents" : "sticky-lane"/);
  assert.match(stickySrc, /whoMetaBelow[\s\S]*MetaPrefixLine className="sticky-data-table-context" label=\{parentsLabel!\}/);
  assert.match(
    stickySrc,
    /fieldGroups\.map[\s\S]*StickyApiClientResponse/,
  );
  assert.doesNotMatch(stickySrc, /sticky-presented-line/);
  assert.match(stickySrc, /sticky-fields__name/);
  assert.match(stickySrc, /sticky-fields__type/);
  assert.match(stickySrc, /sticky-fields__info/);
  assert.match(stickySrc, /<summary>\{label\}<\/summary>/);
  assert.doesNotMatch(stickySrc, /API Client Response/);
  assert.match(stickySrc, /formatExternalLabel/);
  assert.doesNotMatch(stickySrc, /toContext\(externalLabel\)/, "the outside system is not a Context line");
  assert.doesNotMatch(stickySrc, /sticky-who-below-line/);
  // Context on commands/events reuses Location's sticky-parents class in the header.
  assert.match(
    stickySrc,
    /contextInHeader \? <div className="sticky-parents">\{d\.laneLabel\}<\/div>/,
  );
  // Bridges and screens: Who / External sit in the header as "Context:", Location under the name.
  assert.match(stickySrc, /Context: /);
  assert.match(stickySrc, /Locations\?\|For\|Who\|External\|Context/);
  assert.match(stickySrc, /contextLines\.map[\s\S]*sticky-parents/);
});

test("external checkout uses External Web Page kind with no separate External badge signal in data", () => {
  const checkout = apex.nodes.find((n) => n.id === "bridge-paystack-checkout");
  assert.ok(checkout?.type === "bridge" && checkout.hostedExternally === true);
  assert.equal(
    formatUiCategoryLabel({
      kind: "bridge",
      name: checkout.name,
      external: true,
    }),
    "External Web Page",
  );
  const payButton = apex.nodes.find((n) => n.id === "bridge-license-checkout-modal");
  assert.ok(payButton?.type === "bridge");
  assert.equal(
    formatUiCategoryLabel({
      kind: "bridge",
      name: payButton.name,
      parents: payButton.parents,
    }),
    "Component In Web Page",
  );
  assert.equal(
    formatParentsLabel(payButton.parents ?? []),
    "Location: License Purchase Page",
  );
});

test("fields group by category when given, then by source, then held", () => {
  assert.equal(formatBridgeFieldGroupLabel("presented"), "Data Presented");
  assert.equal(formatBridgeFieldGroupLabel("collected"), "Data Collected");
  assert.deepEqual(
    groupBridgeFields([
      { name: "price_in_kobo", type: "integer", description: "Shown.", category: "presented" },
      { name: "email", type: "string", description: "Entered.", category: "collected" },
      { name: "user_id", type: "uuid", description: "Known." },
    ]).map((group) => group.label),
    ["Data Presented", "Data Collected", "Source Not Set"],
  );
  const stickySrc = readFileSync(join(here, "StickyNode.tsx"), "utf8");
  assert.match(stickySrc, /personBridge/);
  assert.match(stickySrc, /groupBridgeFields/);
});

test("formatKindLabel restores object names including Data Table", () => {
  assert.equal(formatKindLabel("dataTable"), "Data Table");
  assert.equal(formatKindLabel("event"), "Event");
  assert.equal(formatKindLabel("command"), "Command");
  assert.equal(formatKindLabel("bridge"), "Interface");
});

test("formatUiCategoryLabel maps UI stickies to singular bridge-lane categories", () => {
  assert.equal(
    formatUiCategoryLabel({ kind: "screen", name: "License Purchase Page" }),
    "Web Page",
  );
  assert.equal(
    formatUiCategoryLabel({ kind: "screen", name: "Mobile sign-in" }),
    "Mobile App Screen",
  );
  assert.equal(
    formatUiCategoryLabel({
      kind: "bridge",
      name: "License Checkout Modal",
      parents: ["License Purchase Page"],
    }),
    "Component In Web Page",
  );
  assert.equal(
    formatUiCategoryLabel({
      kind: "bridge",
      name: "Paystack Checkout Page",
      external: true,
    }),
    "External Web Page",
  );
  assert.equal(
    formatUiCategoryLabel({
      kind: "bridge",
      name: "Paystack Success Return Route",
      appRoute: true,
    }),
    "App Route",
  );
  assert.equal(
    formatUiCategoryLabel({ kind: "screen", name: "Transaction Status Page" }),
    "Web Page",
  );
  assert.equal(
    formatUiCategoryLabel({ kind: "bridge", faces: "external", reactive: true, name: "Paystack webhook" }),
    "Automation",
  );
  assert.equal(
    formatUiCategoryLabel({ kind: "bridge", faces: "internal", reactive: true, name: "Billing poll" }),
    "Automation",
  );
  assert.equal(formatUiCategoryLabel({ kind: "event", name: "Paid" }), undefined);
  assert.equal(
    formatStickyKindLabel({ kind: "event", name: "Paid" }),
    "Event",
  );
});

test("resolveUiKindIconKey maps each UI bridge/screen category to a distinct icon", () => {
  assert.equal(
    resolveUiKindIconKey({ kind: "bridge", faces: "external", reactive: true, name: "Paystack webhook" }),
    "reactiveBridge",
  );
  assert.equal(
    resolveUiKindIconKey({
      kind: "bridge",
      name: "Paystack Checkout Page",
      external: true,
    }),
    "externalWebPage",
  );
  assert.equal(
    resolveUiKindIconKey({
      kind: "bridge",
      name: "Paystack Success Return Route",
      appRoute: true,
    }),
    "appRoute",
  );
  assert.equal(
    resolveUiKindIconKey({
      kind: "bridge",
      name: "Paystack Failure Return Route",
      appRoute: true,
    }),
    "appRoute",
  );
  assert.equal(
    resolveUiKindIconKey({
      kind: "bridge",
      name: "License Checkout Modal",
      parents: ["License Purchase Page"],
    }),
    "componentInWebPage",
  );
  assert.equal(
    resolveUiKindIconKey({
      kind: "bridge",
      name: "Mobile · Pay",
      parents: ["Mobile billing"],
    }),
    "elementOnMobile",
  );
  assert.equal(
    resolveUiKindIconKey({ kind: "screen", name: "Transaction Status Page" }),
    "webPage",
  );
  assert.equal(
    resolveUiKindIconKey({ kind: "screen", name: "Mobile sign-in" }),
    "mobileAppScreen",
  );
  assert.equal(resolveUiKindIconKey({ kind: "event", name: "Paid" }), "event");
  assert.equal(resolveUiKindIconKey({ kind: "command", name: "Pay" }), "command");
  assert.equal(resolveUiKindIconKey({ kind: "dataTable", name: "Payments" }), "dataTable");
  assert.equal(UI_KIND_LUCIDE_ICONS.event, "Zap");
  assert.equal(UI_KIND_LUCIDE_ICONS.command, "Command");
  assert.equal(UI_KIND_LUCIDE_ICONS.dataTable, "Table");
  assert.equal(UI_KIND_LUCIDE_ICONS.reactiveBridge, "Cog");
  assert.equal(UI_KIND_LUCIDE_ICONS.externalWebPage, "Globe");
  assert.equal(UI_KIND_LUCIDE_ICONS.componentInWebPage, "MousePointer2");
  assert.equal(UI_KIND_LUCIDE_ICONS.elementOnMobile, "Smartphone + Circle");
  assert.equal(UI_KIND_LUCIDE_ICONS.webPage, "AppWindow");
  assert.equal(UI_KIND_LUCIDE_ICONS.mobileAppScreen, "Smartphone");
});

test("formatLaneLabel uses Who: for ui bands and Context: otherwise", () => {
  assert.equal(formatLaneLabel("ui", "authenticated learner"), "Who: Authenticated Learner");
  assert.equal(formatLaneLabel("events", "paystack transaction"), "Context: Paystack Transaction");
  assert.equal(formatLaneLabel("commandView", "commands"), "Context: Commands");
  assert.equal(formatLaneLabel(undefined, undefined), undefined);
});

test("timeline stickies carry Who:/For:/Context: lane labels on every item type", () => {
  const streamNameById = new Map(apex.streams.map((s) => [s.id, s.name]));
  const streamById = new Map(apex.streams.map((s) => [s.id, s]));
  const nodeById = new Map(apex.nodes.map((n) => [n.id, n]));
  const laneFor = (streamId: string | undefined) =>
    formatLaneLabel(streamById.get(streamId ?? "")?.band, streamNameById.get(streamId ?? ""));
  const commandStreamId = (commandId: string) => {
    const streamIds = new Set<string>();
    for (const edge of apex.edges) {
      if (edge.rel !== "produces" || edge.from !== commandId) continue;
      const produced = nodeById.get(edge.to);
      if (produced?.type === "event") streamIds.add(produced.streamId);
    }
    return streamIds.size === 1 ? [...streamIds][0] : undefined;
  };

  const payBridge = apex.nodes.find((n) => n.id === "bridge-license-checkout-modal");
  assert.ok(payBridge && payBridge.type === "bridge");
  assert.match(String(laneFor(payBridge.streamId)), /^Who: /);

  const openCohortWindowsTable = apex.nodes.find((n) => n.id === "data-table-open-cohort-windows");
  assert.ok(openCohortWindowsTable && openCohortWindowsTable.type === "dataTable");
  assert.equal(
    laneFor(dataTableWhoStreamId(apex, openCohortWindowsTable.id)),
    "Who: Authenticated Learner",
  );
  assert.equal(
    formatDataTableLaneLabel(apex, openCohortWindowsTable.id),
    "For: License Purchase Page",
  );

  const checkoutTable = apex.nodes.find((n) => n.id === "data-table-paystack-checkout");
  assert.ok(checkoutTable && checkoutTable.type === "dataTable");
  assert.equal(
    laneFor(dataTableWhoStreamId(apex, checkoutTable.id)),
    "Who: Authenticated Learner",
  );
  assert.equal(
    formatDataTableLaneLabel(apex, checkoutTable.id),
    "For: License Purchase Page",
  );

  const initiatedLicensePurchases = apex.nodes.find(
    (n) => n.id === "data-table-initiated-license-purchases",
  );
  const subCharge = apex.nodes.find((n) => n.id === "bridge-subscription-charge");
  assert.ok(initiatedLicensePurchases?.type === "dataTable" && subCharge?.type === "bridge");
  assert.equal(
    dataTableWhoStreamId(apex, initiatedLicensePurchases.id),
    subCharge.streamId,
  );
  assert.equal(
    laneFor(dataTableWhoStreamId(apex, initiatedLicensePurchases.id)),
    "Who: Authenticated Learner",
  );
  assert.equal(
    formatDataTableLaneLabel(apex, initiatedLicensePurchases.id),
    "For: Paystack Payment Initiator",
    "Initiated License Purchases Context is the bridge that consumes it",
  );
  assert.equal(laneFor(subCharge.streamId), "Who: Authenticated Learner");
  assert.equal(reactiveBridgeActorLabel(subCharge.id, laneFor(subCharge.streamId)), undefined);

  const chargeEvt = apex.nodes.find((n) => n.id === "evt-single-charge-initiated");
  assert.ok(chargeEvt && chargeEvt.type === "event");
  assert.match(String(laneFor(chargeEvt.streamId)), /^Context: /);

  const initiateCmd = apex.nodes.find((n) => n.id === "cmd-record-single-charge-initiation");
  assert.ok(initiateCmd && initiateCmd.type === "command");
  assert.match(String(laneFor(commandStreamId(initiateCmd.id) ?? initiateCmd.streamId)), /^Context: /);

  const paymentPage = apex.nodes.find((n) => n.id === "scr-payment-page");
  assert.ok(paymentPage && paymentPage.type === "screen");
  assert.match(String(laneFor(paymentPage.streamId)), /^Who: /);
});

test("externals sit in their own row above the bridges they face", () => {
  const layout = computeLayout(apex, "timeline");
  const externalRow = layout.streamRows.find((r) => r.band === "external")!;
  const bridgeRow = layout.streamRows.find((r) => r.band === "ui")!;
  assert.ok(externalRow.y < bridgeRow.y);
  const isShared = (id: string) =>
    apex.nodes.some((n) => n.id === id && n.type === "external" && (n.kind === "internalService" || n.kind === "session"));
  const externals = apex.nodes.filter((n) => n.type === "external");
  // An internal service is one card used by any interface, so it is not counted one per exchange.
  const exchanges = apex.edges.filter((e) => e.rel === "exchangesWith" && !isShared(e.to));
  assert.equal(
    externals.filter((n) => n.type === "external" && n.kind !== "internalService" && n.kind !== "session").length,
    exchanges.length,
    "one external per exchange: a bridge that speaks to two services has two",
  );
  const ys = new Set(externals.map((n) => layout.positions.get(n.id)?.y));
  assert.equal(ys.size, 1, "all externals share one row");
  const xs = externals.map((n) => layout.positions.get(n.id)!.x).sort((a, b) => a - b);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i]! - xs[i - 1]! >= NODE_W, "externals do not overlap");
});

test("every non-internal bridge faces an external, internal ones face none", () => {
  // Using one of the app's own internal services does not make an interface face the outside.
  const shared = new Set(
    apex.nodes.filter((n) => n.type === "external" && (n.kind === "internalService" || n.kind === "session")).map((n) => n.id),
  );
  const linked = new Set(apex.edges.filter((e) => e.rel === "exchangesWith" && !shared.has(e.to)).map((e) => e.from));
  for (const n of apex.nodes) {
    if (n.type !== "bridge") continue;
    assert.equal(linked.has(n.id), n.faces !== "internal", `${n.id} link matches its faces`);
  }
});

test("each external is its own and shows only its slice's exchange", () => {
  const modal = apex.nodes.find((n) => n.id === "bridge-license-checkout-modal")!;
  const cards = apex.nodes.find((n) => n.id === "bridge-available-license-cards")!;
  const extOf = (b: { id: string }) =>
    apex.nodes.find(
      (n) => n.type === "external" && apex.edges.some((e) => e.rel === "exchangesWith" && e.from === b.id && e.to === n.id),
    )!;
  const a = extOf(modal);
  const b = extOf(cards);
  assert.ok(a.type === "external" && b.type === "external");
  assert.equal(a.name, "Subscriber");
  assert.equal(b.name, "Subscriber");
  assert.notEqual(a.id, b.id, "same person, separate external per slice");
  assert.deepEqual(externalExchangeFields(apex, a).map((f) => [f.name, f.category]), [
    ["cohort_window_name", "presented"],
    ["basic_price_in_naira", "presented"],
    ["premium_price_in_naira", "presented"],
    ["license_type", "collected"],
    ["payment_method", "collected"],
  ]);
  assert.deepEqual(externalExchangeFields(apex, b).map((f) => f.name), ["cohort_window_name"]);
});

test("external cards name their groups from the external's side", () => {
  assert.equal(formatExternalGroupLabel("presented", "person"), "Info Shown To User");
  assert.equal(formatExternalGroupLabel("collected", "person"), "Fields Collected From User");
  assert.equal(formatExternalGroupLabel("presented", "system"), "Data Sent To External System");
  assert.equal(formatExternalGroupLabel("collected", "system"), "Data Returned From External System");
  assert.deepEqual(
    groupBridgeFields(
      [
        { name: "a", type: "string", description: "x", category: "presented" },
        { name: "b", type: "string", description: "x", category: "collected" },
      ],
      (c) => formatExternalGroupLabel(c, "system"),
    ).map((g) => g.label),
    ["Data Sent To External System", "Data Returned From External System"],
  );
});

test("externals get a User or External System label and icon", () => {
  assert.equal(formatUiCategoryLabel({ kind: "external", name: "Subscriber", externalKind: "person" }), "User");
  assert.equal(resolveUiKindIconKey({ kind: "external", name: "Subscriber", externalKind: "person" }), "user");
  assert.equal(resolveUiKindIconKey({ kind: "external", name: "Paystack", externalKind: "system" }), "externalSystem");
  assert.equal(UI_KIND_LUCIDE_ICONS.user, "UserRound");
  assert.equal(UI_KIND_LUCIDE_ICONS.externalSystem, "Server");
});

test("every bridge field says where its value comes from", () => {
  for (const n of apex.nodes) {
    if (n.type !== "bridge") continue;
    for (const f of n.fields ?? []) assert.ok(f.source, `${n.id}.${f.name} has a source`);
  }
});

test("bridge cards group by source only; outside cards keep crossing groups with source tags", () => {
  const groups = groupBridgeFields([
    { name: "price", type: "integer", description: "x", category: "presented", source: "dataTable" },
    { name: "email", type: "string", description: "x", category: "collected", source: "userInput" },
    { name: "user_id", type: "uuid", description: "x", source: "session" },
    { name: "window", type: "uuid", description: "x", source: "url" },
    { name: "note", type: "string", description: "x" },
  ]);
  assert.deepEqual(groups.map((g) => g.label), [
    "Data Presented",
    "Data Collected",
    "Gotten From URL",
    "Source Not Set",
    "Gotten From Session",
  ]);
  assert.deepEqual(groups.map((g) => g.showSource), [true, true, false, false, false]);
  assert.equal(sourceTag({ name: "p", type: "t", description: "d", source: "dataTable" }), "Gotten From Data Table");
  assert.equal(sourceTag({ name: "p", type: "t", description: "d", source: "userInput" }), null);
});

test("bridge-to-outside links point the way the data flows", () => {
  assert.equal(exchangeDirection(["a"], undefined), "out");
  assert.equal(exchangeDirection(undefined, ["a"]), "in");
  assert.equal(exchangeDirection(["a"], ["b"]), "both");
  assert.equal(exchangeDirection(undefined, undefined), "both");
  const layout = computeLayout(apex, "timeline");
  const flow = buildEdges(apex, layout.positions);
  const modal = flow.find((e) => e.id === "ex-bridge-license-checkout-modal")!;
  assert.ok(modal.markerStart && modal.markerEnd, "presents and collects: arrows at both ends");
  const cards = flow.find((e) => e.id === "ex-bridge-available-license-cards")!;
  assert.ok(cards.markerEnd && !cards.markerStart, "presents only: one arrow toward the outside");
  assert.equal(cards.source, "bridge-available-license-cards");
  const form = flow.find((e) => e.id === "ex-bridge-mmdp-window-opening-form")!;
  assert.ok(form.markerEnd && !form.markerStart, "collects only: one arrow toward the bridge");
  assert.equal(form.target, "bridge-mmdp-window-opening-form", "collected-only link runs from the outside to the bridge");
  const issue = flow.find((e) => e.id === "em-issue-10")!;
  assert.equal(modal.style?.strokeWidth, issue.style?.strokeWidth, "same weight, so arrowheads match");
});

test("a bridge card never shows presented or collected groups", () => {
  for (const n of apex.nodes) {
    if (n.type !== "bridge") continue;
    const labels = groupBridgeFields(bridgeFieldsBySource(n)).map((g) => g.label);
    for (const label of labels) assert.ok(!/Presented|Collected/.test(label), `${n.id}: ${label}`);
  }
});

test("outside cards never get a Dev, Live or version pill", () => {
  assert.equal(statusPill({ type: "external", name: "Subscriber", status: "new" }), null);
  assert.equal(statusPill({ type: "external", name: "Paystack", status: "exists" }), null);
  assert.equal(statusPill({ type: "bridge", name: "Form", status: "new" }), "Dev");
  for (const n of apex.nodes) if (n.type === "external") assert.equal(statusPill(n), null);
});

test("Open Window List holds Kobo prices from the data table and shows Naira to the outside user", () => {
  const list = apex.nodes.find((n) => n.id === "bridge-open-window-list");
  assert.ok(list?.type === "bridge");
  assert.deepEqual(
    list.fields?.map((f) => [f.name, f.source]),
    [
      ["cohort_window_name", "dataTable"],
      ["basic_price_in_kobo", "dataTable"],
      ["premium_price_in_kobo", "dataTable"],
    ],
  );
  const user = apex.nodes.find((n) => n.id === "ext-open-window-list");
  assert.ok(user?.type === "external");
  assert.deepEqual(
    externalExchangeFields(apex, user).map((f) => [f.name, f.type, f.category]),
    [
      ["cohort_window_name", "string", "presented"],
      ["basic_price_in_naira", "decimal", "presented"],
      ["premium_price_in_naira", "decimal", "presented"],
    ],
  );
});

test("the Paystack endpoint carries Paystack's exact nested request and response shapes", () => {
  const system = apex.nodes.find((n) => n.id === "ext-subscription-charge");
  assert.ok(system?.type === "external" && system.kind === "api", "the endpoint is an External API");
  const sent = system.sentShape ?? [];
  assert.deepEqual(sent.filter((f) => f.required).map((f) => f.name), ["email", "amount"]);
  assert.ok(sent.some((f) => f.name === "callback_url"), "callback_url is Paystack's name, not success_url");
  assert.equal(sent.some((f) => f.name === "success_url" || f.name === "amount_in_kobo"), false, "not the bridge's flat names");
  assert.deepEqual(sent.map((f) => f.name), ["email", "amount", "callback_url", "metadata"]);
  assert.deepEqual(sent.find((f) => f.name === "metadata")?.children?.map((c) => c.name), ["cancel_action"]);
  assert.deepEqual(system.receivedShapes?.map((c) => c.label), ["Success (200)", "Bad Request (400)", "Unauthorized (401)"]);
  const success = system.receivedShapes?.[0].fields ?? [];
  assert.deepEqual(success.map((f) => f.name), ["status", "message", "data"]);
  assert.deepEqual(success[2].children?.map((c) => c.name), ["authorization_url", "access_code", "reference"]);
  const bad = system.receivedShapes?.[1].fields ?? [];
  assert.deepEqual(bad.map((f) => f.name), ["status", "message", "meta", "type", "code", "errorCodeMappingNotFound"]);
  assert.deepEqual(bad.find((f) => f.name === "meta")?.children?.map((c) => c.name), ["nextStep"]);
  const link = apex.edges.find((e) => e.id === "ex-bridge-subscription-charge");
  assert.ok(link?.presents?.length && link.collects?.length);
  assert.equal(exchangeDirection(link.presents, link.collects), "both");
});

test("the bridge behind the Paystack endpoint reads the purchase ID, license type and both prices; URLs and amount are computed", () => {
  const bridge = apex.nodes.find((n) => n.id === "bridge-subscription-charge");
  assert.ok(bridge?.type === "bridge");
  assert.deepEqual(bridge.fields?.map((f) => f.name), ["email", "license_purchase_id", "license_type", "basic_price_in_kobo", "premium_price_in_kobo", "status", "message", "authorization_url", "access_code", "reference"]);
  assert.deepEqual(bridge.fields?.map((f) => f.source), ["dataTable", "dataTable", "dataTable", "dataTable", "dataTable", "externalApiResponse", "externalApiResponse", "externalApiResponse", "externalApiResponse", "externalApiResponse"]);
  assert.equal(bridge.apiClientResponse, undefined, "no Success / Error parents on the bridge");
  assert.equal(bridge.fields?.some((f) => f.name === "amount_in_kobo"), false, "the amount is computed, not a data table field");
  assert.equal(formatBridgeFieldSourceLabel("externalApiResponse"), "Gotten From External API Response");
  const system = apex.nodes.find((n) => n.id === "ext-subscription-charge");
  assert.ok(system?.type === "external");
  const sent = system.sentShape ?? [];
  assert.match(String(sent.find((f) => f.name === "callback_url")?.description), /derived from the license purchase ID/);
  assert.match(String(sent.find((f) => f.name === "amount")?.description), /Computed from the Basic or Premium price/);
  assert.match(
    String(sent.find((f) => f.name === "metadata")?.children?.find((c) => c.name === "cancel_action")?.description),
    /derived from the license purchase ID/,
  );
});

test("kind labels: User, External API, External System; the checkout page is used by the learner", () => {
  assert.equal(formatUiCategoryLabel({ kind: "external", name: "x", externalKind: "api" }), "External API");
  assert.equal(formatUiCategoryLabel({ kind: "external", name: "x", externalKind: "system" }), "External System");
  assert.equal(formatUiCategoryLabel({ kind: "external", name: "x", externalKind: "person" }), "User");
  assert.equal(formatUiCategoryLabel({ kind: "external", name: "x", externalKind: "webhook" }), "External Webhook");
  assert.equal(formatExternalGroupLabel("collected", "webhook"), "Data Returned From External Webhook");
  assert.equal(formatUiCategoryLabel({ kind: "external", name: "x", externalKind: "internalService" }), "Internal Service");
  assert.equal(resolveUiKindIconKey({ kind: "external", name: "x", externalKind: "internalService" }), "internalService");
  assert.equal(formatExternalGroupLabel("presented", "internalService"), "Data Sent To Internal Service");
  assert.equal(formatExternalGroupLabel("collected", "internalService"), "Data Returned From Internal Service");
  assert.equal(formatUiCategoryLabel({ kind: "external", name: "x", externalKind: "session" }), "Session");
  assert.equal(resolveUiKindIconKey({ kind: "external", name: "x", externalKind: "session" }), "session");
  assert.equal(formatExternalGroupLabel("collected", "session"), "Data Retrieved From Session");
  assert.equal(formatExternalGroupLabel("presented", "session"), "Data Stored In Session");
  for (const id of ["ext-paystack-webhook", "ext-monnify-webhook"]) {
    const hook = apex.nodes.find((n) => n.id === id);
    assert.ok(hook?.type === "external" && hook.kind === "webhook");
  }
  assert.equal(formatExternalGroupLabel("presented", "api"), "Data Sent To External API");
  assert.equal(formatExternalGroupLabel("collected", "api"), "Data Returned From External API");
  const checkout = apex.nodes.find((n) => n.id === "ext-paystack-checkout");
  assert.ok(checkout?.type === "external");
  assert.equal(checkout.kind, "person");
  assert.equal(checkout.name, "Authenticated Learner");
});

test("the Paystack Payment Initiator and its data tables take the context of what it triggers", () => {
  const nodeById = new Map(apex.nodes.map((n) => [n.id, n]));
  const issued = apex.edges.filter((e) => e.rel === "issues" && e.from === "bridge-subscription-charge");
  assert.equal(issued.length, 1);
  const command = nodeById.get(issued[0].to);
  assert.ok(command?.type === "command");
  const event = nodeById.get(command.produces[0]);
  assert.ok(event?.type === "event");
  const stream = apex.streams.find((s) => s.id === event.streamId);
  assert.equal(stream?.name, "company wants profit");
  const feeding = apex.edges.filter((e) => e.rel === "observes" && e.to === "bridge-subscription-charge");
  assert.equal(feeding.length, 2, "two data tables feed it");
});
