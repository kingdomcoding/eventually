import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BlueprintDocumentSchema, type BlueprintDocument } from "../src/document.js";
import { workflowsCalling, workflowsContainingEvent, workflowEventIds, workflowEventOnlyIds } from "../src/workflows.js";
import { validateBlueprint } from "../src/validate.js";
import { scopeDocumentToWorkflow } from "./workflowScope.js";

const sample: BlueprintDocument = BlueprintDocumentSchema.parse(
  JSON.parse(readFileSync(new URL("../samples/apex-bee.json", import.meta.url), "utf8")),
);

function withWorkflows(workflows: BlueprintDocument["workflows"]): BlueprintDocument {
  return { ...sample, workflows };
}

test("the sample model validates with its workflows", () => {
  assert.deepEqual(validateBlueprint(sample), []);
});

test("a called workflow is expanded in place, in order", () => {
  const ids = workflowEventIds(sample, "workflow-license-purchase");
  assert.deepEqual(ids, [
    "evt-user-registered",
    "evt-mmdp-cohort-window-opened",
    "evt-trial-mmdp-license-granted",
    "evt-basic-mmdp-license-purchase-initiated",
    "evt-premium-mmdp-license-purchase-initiated",
    "evt-single-charge-initiated",
    "evt-customer-redirected-to-success",
    "evt-customer-redirected-to-cancel",
    "evt-charge-status-verified",
    "evt-charge-succeeded",
    "evt-license-issued",
    "evt-cohort-window-closed",
  ]);
});

test("one event can belong to several workflows", () => {
  const names = workflowsContainingEvent(sample, "evt-user-registered").map((s) => s.id);
  assert.deepEqual(names, ["workflow-license-purchase", "workflow-google-auth"]);
});

test("a sub-workflow knows who calls it and can be viewed alone", () => {
  assert.deepEqual(
    workflowsCalling(sample, "workflow-paystack-checkout").map((s) => s.id),
    ["workflow-license-purchase"],
  );
  const alone = scopeDocumentToWorkflow(sample, "workflow-paystack-checkout");
  const eventIds = alone.nodes.filter((n) => n.type === "event").map((n) => n.id);
  assert.equal(eventIds.length, 5);
  assert.ok(!eventIds.includes("evt-user-registered"));
  assert.ok(alone.nodes.some((n) => n.id === "bridge-subscription-charge"), "initiator bridge comes along");
  assert.ok(alone.nodes.some((n) => n.id === "bridge-paystack-checkout"), "external checkout page comes along");
});

test("scoping narrows the model without copying it", () => {
  const scoped = scopeDocumentToWorkflow(sample, "workflow-license-purchase");
  const original = sample.nodes.find((n) => n.id === "evt-user-registered");
  assert.strictEqual(scoped.nodes.find((n) => n.id === "evt-user-registered"), original);
  assert.deepEqual(scoped.meta.narrativeOrder, workflowEventIds(sample, "workflow-license-purchase"));
  for (const e of scoped.edges) {
    assert.ok(scoped.nodes.some((n) => n.id === e.from) && scoped.nodes.some((n) => n.id === e.to));
  }
  // The full model is untouched.
  assert.equal(sample.nodes.filter((n) => n.type === "event").length, 50);
});

test("no workflow, or an unknown workflow, means the whole model", () => {
  assert.strictEqual(scopeDocumentToWorkflow(sample, null), sample);
  assert.strictEqual(scopeDocumentToWorkflow(sample, "workflow-nope"), sample);
});

test("validation catches missing references and loops", () => {
  const bad = withWorkflows([
    { id: "a", name: "A", steps: [{ event: "evt-nope" }, { workflow: "b" }] },
    { id: "b", name: "B", steps: [{ workflow: "a" }] },
    { id: "c", name: "C", steps: [{ workflow: "missing" }, { event: "cmd-register-device" }] },
  ]);
  const codes = validateBlueprint(bad).map((i) => i.code);
  assert.ok(codes.includes("workflow_unknown_event"));
  assert.ok(codes.includes("workflow_cycle"));
  assert.ok(codes.includes("workflow_unknown_workflow"));
  assert.ok(codes.includes("workflow_step_not_event"));
});

test("a looping workflow does not hang event expansion", () => {
  const loop = withWorkflows([
    { id: "a", name: "A", steps: [{ event: "evt-user-registered" }, { workflow: "b" }] },
    { id: "b", name: "B", steps: [{ workflow: "a" }, { event: "evt-device-registered" }] },
  ]);
  assert.deepEqual(workflowEventIds(loop, "a"), ["evt-user-registered", "evt-device-registered"]);
});

test("suggesting a workflow from one event follows causes across streams", async () => {
  const { suggestWorkflowEvents } = await import("./workflowDraft.js");
  const ids = suggestWorkflowEvents(sample, "evt-single-charge-initiated");
  // Reaches back through the bridge's views to the events that feed it.
  for (const id of ["evt-basic-mmdp-license-purchase-initiated", "evt-premium-mmdp-license-purchase-initiated"]) {
    assert.ok(ids.includes(id), `${id} should be suggested`);
  }
  // Stays out of unrelated areas.
  assert.ok(!ids.includes("evt-member-joined"));
  assert.ok(!ids.includes("evt-exam-submitted"));
  // Narrative order, anchor included.
  assert.ok(ids.includes("evt-single-charge-initiated"));
  assert.deepEqual([...ids].sort(), [...new Set(ids)].sort());
});

test("status pills: version for built events, Live for other built cards, Dev when not built", async () => {
  const { statusPill, eventVersion } = await import("./statusPill.js");
  assert.equal(eventVersion("Device Registered V1"), "V1");
  assert.equal(eventVersion("Thing V12"), "V12");
  assert.equal(eventVersion("User Registered"), null);
  const byId = (id: string) => sample.nodes.find((n) => n.id === id)!;
  assert.equal(statusPill(byId("evt-device-registered")), "V1");
  assert.equal(statusPill(byId("evt-user-registered")), "Dev");
  assert.equal(statusPill(byId("cmd-register-device")), "Live");
  assert.equal(statusPill(byId("bridge-paystack-checkout")), "Dev");
  assert.equal(statusPill({ type: "screen", name: "x", status: undefined }), null);
});

test("command outcomes: each outcome's events are recorded together, and outcomes are alternatives", () => {
  const response = sample.nodes.find((n) => n.id === "cmd-record-google-sign-in-response");
  assert.equal(response?.type, "command");
  if (response?.type !== "command") return;
  const outcomes = response.outcomes ?? [];
  assert.equal(outcomes.length, 4, "granted, refused, request failed and unidentified are alternatives");
  assert.ok(outcomes.every((o) => o.produces.length <= 1), "each outcome records at most one event");
  const unique = new Set(outcomes.flatMap((o) => o.produces));
  assert.deepEqual([...unique].sort(), [...response.produces].sort(), "outcomes cover exactly what the command produces");
});

test("an outcome that records nothing shows the error it returns, and the model keeps one event each", async () => {
  const { expandOutcomes } = await import("./outcomes.js");
  const expanded = expandOutcomes(sample);
  const boxes = expanded.boxes.filter((b) => b.commandId === "cmd-record-google-sign-in-response");
  assert.equal(boxes.length, 4, "one box per outcome");
  assert.ok(boxes.every((b) => b.eventIds.length === 1), "each box holds one card: an event or the error");
  assert.ok(boxes.some((b) => b.eventIds[0]!.includes("~error~")), "the outcome that records nothing shows an error card");
  assert.equal(sample.nodes.filter((n) => n.id === "evt-google-consent-granted").length, 1, "the model itself holds a single event");
});

test("a command that records one event has no outcome boxes, and the register and sign-in commands have no error outcomes", async () => {
  const { expandOutcomes } = await import("./outcomes.js");
  const expanded = expandOutcomes(sample);
  const ids = [
    "cmd-save-google-account-profile",
    "cmd-register-user",
    "cmd-link-google-account-with-user",
    "cmd-record-google-account-sign-in",
    "cmd-sign-in-user",
  ];
  for (const id of ids) {
    const command = sample.nodes.find((n) => n.id === id);
    assert.equal(command?.type, "command", id);
    if (command?.type !== "command") continue;
    assert.equal(command.produces.length, 1, `${id} records one event`);
    assert.equal(expanded.boxes.some((b) => b.commandId === id), false, `${id} has no outcome boxes`);
  }
});

test("one command writes to one stream: events of different streams in one command are flagged", () => {
  const bad = structuredClone(sample);
  const command = bad.nodes.find((n) => n.id === "cmd-record-google-account-sign-in");
  const other = bad.nodes.find((n) => n.id === "evt-user-registered");
  assert.ok(command && command.type === "command" && other);
  command.produces.push(other.id);
  const codes = validateBlueprint(bad).map((i) => i.code);
  assert.ok(codes.includes("command_spans_streams"));
});

test("an outcome that records nothing must say what error it returns", () => {
  const bad = structuredClone(sample);
  const command = bad.nodes.find((n) => n.id === "cmd-record-google-sign-in-response");
  assert.ok(command && command.type === "command" && command.outcomes);
  command.outcomes.push({ label: "Nothing", produces: [] });
  assert.ok(validateBlueprint(bad).some((i) => i.code === "outcome_empty"));
});

test("Google sign-in routes: a new user registers then signs in; an existing user signs in; commands run in order", () => {
  const redirects = (from: string) => sample.edges.filter((e) => e.rel === "redirectsTo" && e.from === from).map((e) => e.to).sort();
  const issued = (from: string) => sample.edges.filter((e) => e.rel === "issues" && e.from === from).map((e) => e.to);
  const fetch = "bridge-verify-google-profile-route";
  const register = "bridge-register-google-user-route";
  const signIn = "bridge-sign-in-google-user-route";
  assert.ok(sample.nodes.some((n) => n.id === register && n.name === "Register Google User Route"));
  assert.ok(sample.nodes.some((n) => n.id === signIn && n.name === "Sign In Google User Route"));
  assert.deepEqual(redirects(fetch), [register, "scr-google-sign-in-landing", signIn].sort(), "fetch goes to register (new), sign in (existing), or the landing page (failure)");
  assert.deepEqual(redirects(register), ["scr-google-sign-in-landing"], "register signs the new user in itself and goes to the landing page");
  assert.deepEqual(issued(fetch), [], "the fetch route issues no command");
  assert.deepEqual(issued(register), ["cmd-save-google-account-profile", "cmd-register-user", "cmd-link-google-account-with-user", "cmd-register-sign-in-user", "cmd-register-record-google-account-sign-in"], "register has its own copies of the sign-in commands");
  assert.deepEqual(issued(signIn), ["cmd-sign-in-user", "cmd-record-google-account-sign-in"]);
  const registerRoute = sample.nodes.find((n) => n.id === register);
  assert.ok(registerRoute?.type === "bridge", "register is a bridge");
});

test("the Privacy Vault is three internal services: encrypt, decrypt and delete a person", () => {
  const services = ["ext-personal-information-encryption-service", "ext-personal-information-decryption-service", "ext-person-deletion-service"].map((id) =>
    sample.nodes.find((n) => n.id === id),
  );
  assert.deepEqual(
    services.map((n) => n?.name),
    ["Personal Information Encryption Service", "Personal Information Decryption Service", "Person Deletion Service"],
  );
  for (const n of services) assert.ok(n?.type === "external" && n.kind === "internalService");
});

test("only an interface may call an internal service, so decrypt is always called from an interface", () => {
  const call = (from: string) =>
    validateBlueprint({
      ...sample,
      edges: [
        ...sample.edges,
        { id: "bad-call", from, to: "ext-personal-information-decryption-service", rel: "exchangesWith" },
      ],
    }).map((i) => i.code);

  assert.ok(call("cmd-register-user").includes("invalid_edge_types"), "a command cannot call it");
  assert.ok(call("evt-user-registered").includes("invalid_edge_types"), "an event cannot call it");
  assert.ok(!call("bridge-register-google-user-route").includes("invalid_edge_types"), "an interface can");
});

test("Register Google User Route gets encrypted values from the Personal Information Encryption Service; the commands take them as they are", () => {
  const exchange = sample.edges.find((e) => e.from === "bridge-register-google-user-route" && e.to === "ext-personal-information-encryption-service");
  assert.ok(exchange?.rel === "exchangesWith");
  const route = sample.nodes.find((n) => n.id === "bridge-register-google-user-route");
  assert.ok(route?.type === "bridge");
  assert.deepEqual(exchange.collects, ["google_account_encrypted_values", "user_encrypted_values"]);
  for (const name of exchange.collects ?? []) {
    const field = route.fields?.find((f) => f.name === name);
    assert.equal(field?.source, "internalServiceResponse", name);
    assert.ok(field?.children?.every((c) => c.type === "encrypted"), `${name} holds encrypted entries`);
  }
  const keys = (name: string) => route.fields?.find((f) => f.name === name)?.children?.map((c) => c.name);
  assert.deepEqual(keys("google_account_encrypted_values"), ["email", "name", "given_name", "family_name", "picture", "hd"]);
  assert.deepEqual(keys("user_encrypted_values"), ["email", "given_name", "family_name"]);
  for (const id of ["cmd-save-google-account-profile", "cmd-register-user"]) {
    const command = sample.nodes.find((n) => n.id === id);
    assert.ok(command?.type === "command");
    assert.ok(command.fields?.some((f) => f.name.startsWith("encrypted_")), `${command.name} takes encrypted values`);
    for (const f of command.fields ?? []) {
      if (f.name.startsWith("encrypted_")) assert.equal(f.type, "encrypted", `${command.name}.${f.name} is of type encrypted`);
    }
    assert.ok(!command.fields?.some((f) => ["email", "name", "given_name", "family_name", "picture", "hd", "first_name", "last_name"].includes(f.name)), `${command.name} takes no plain personal value`);
  }
});

test("the Personal Information Encryption Service takes a subject ID and a map of values, and returns encrypted_values", () => {
  const service = sample.nodes.find((n) => n.id === "ext-personal-information-encryption-service");
  assert.ok(service?.type === "external");
  assert.deepEqual(service.sentShape?.map((f) => [f.name, f.type]), [["subject_id", "string"], ["values", "map"]]);
  assert.ok(service.sentShape?.every((f) => !f.children), "the shape names no keys");
  assert.deepEqual(service.receivedShapes?.[0]?.fields.map((f) => [f.name, f.type]), [["encrypted_values", "map"]]);
  // The subject ID is the key, so it is shown as one, never inside the map of values.
  const exchange = sample.edges.find((e) => e.to === service.id && e.rel === "exchangesWith");
  assert.ok(exchange?.rel === "exchangesWith");
  assert.equal(exchange.shownAs?.["user_id"]?.name, "subject_id");
  assert.equal(exchange.shownAs?.["google_user_account_id"]?.name, "subject_id");
});

test("each interface has its own session card, and lists only what it reads", () => {
  const sessions = sample.nodes.filter((n) => n.type === "external" && n.kind === "session");
  assert.equal(sessions.length, 8);
  for (const session of sessions) {
    const links = sample.edges.filter((e) => e.rel === "exchangesWith" && e.to === session.id);
    assert.equal(links.length, 1, `${session.id} has one interface`);
  }
  // Every interface that reads from the session shows its own session card.
  const sessionIds = new Set(sessions.map((n) => n.id));
  for (const n of sample.nodes) {
    if (n.type !== "bridge" || !n.fields?.some((f) => f.source === "session")) continue;
    assert.ok(
      sample.edges.some((e) => e.rel === "exchangesWith" && e.from === n.id && sessionIds.has(e.to)),
      `${n.name} reads the session, so it has its own session card`,
    );
  }
  const initiate = sample.nodes.find((n) => n.id === "ext-session-initiate");
  assert.ok(initiate?.type === "external");
  assert.deepEqual(initiate.sessionKeys?.map((k) => k.name), ["google_sign_in_attempt_id", "return_to", "redirect_uri"]);

  // Nothing is "saved to the session" on an interface card: that lives on its session card's link.
  for (const n of sample.nodes) {
    if (n.type !== "bridge") continue;
    assert.ok(!n.fields?.some((f) => f.source === "sessionSaved"), `${n.name} lists no saved-to-session field`);
  }
  const link = sample.edges.find((e) => e.to === "ext-session-return");
  assert.deepEqual(link?.writes, ["authorization_code"]);
});

test("a session read nobody saves, and a save of an unknown key, are caught", () => {
  const codes = (edges: BlueprintDocument["edges"]) => validateBlueprint({ ...sample, edges }).map((i) => i.code);
  const saves = (e: BlueprintDocument["edges"][number]) => e.to === "ext-session-return";
  const noSaver = sample.edges.map((e) => (saves(e) ? { ...e, writes: [] } : e));
  assert.ok(codes(noSaver).includes("session_key_never_written"));
  const badWrite = sample.edges.map((e) => (saves(e) ? { ...e, writes: ["nope"] } : e));
  assert.ok(codes(badWrite).includes("session_write_unknown_key"));
  const badRead = sample.edges.map((e) => (e.to === "ext-session-fetch" ? { ...e, collects: ["nope"] } : e));
  assert.ok(codes(badRead).includes("session_read_unknown_key"));
  assert.deepEqual(validateBlueprint(sample), []);
});

test("the Google sign-in data tables each feed one interface", () => {
  const googleTables = ["Is This Google Account Already Registered?", "Which User Does This Google Account Belong To?"].map((name) => sample.nodes.find((n) => n.name === name));
  for (const table of googleTables) {
    assert.ok(table?.type === "dataTable", "the table exists");
    const readers = sample.edges.filter((e) => e.rel === "observes" && e.from === table.id);
    assert.equal(readers.length, 1, `${table.name} feeds exactly one interface`);
  }
});

test("a file saved with a stories list (before the rename) still loads, as workflows", () => {
  const { workflows, ...rest } = sample as unknown as Record<string, unknown>;
  const old = BlueprintDocumentSchema.parse({ ...rest, stories: workflows });
  assert.equal(old.workflows.length, (workflows as unknown[]).length);
  assert.ok(old.workflows.length > 0);
});

test("an eventOnly step shows just its event, not what produces it", () => {
  const scoped = scopeDocumentToWorkflow(sample, "workflow-license-purchase");
  const ids = new Set(scoped.nodes.map((n) => n.id));
  assert.ok(ids.has("evt-user-registered"), "User Registered is shown");
  for (const id of ["cmd-register-user", "bridge-register-google-user-route", "ext-session-register"]) {
    assert.ok(!ids.has(id), `${id} is not pulled in`);
  }
  assert.ok(ids.has("cmd-open-mmdp-cohort-window"), "the purchase flow from the window opening on is shown in full");
});

test("an event that is also a full step is shown in full", () => {
  const doc = {
    ...sample,
    workflows: [
      ...sample.workflows,
      { id: "both", name: "Both", steps: [{ event: "evt-user-registered", eventOnly: true }, { workflow: "workflow-google-auth" }] },
    ],
  };
  assert.ok(!workflowEventOnlyIds(doc, "both").has("evt-user-registered"));
  assert.ok(scopeDocumentToWorkflow(doc, "both").nodes.some((n) => n.id === "cmd-register-user"));
});

test("a table an eventOnly event fills shows when an interface in the workflow reads it", () => {
  const scoped = scopeDocumentToWorkflow(sample, "workflow-license-purchase");
  const ids = new Set(scoped.nodes.map((n) => n.id));
  assert.ok(ids.has("data-table-which-encrypted-email-does-this-user-have"));
  assert.ok(scoped.edges.some((e) => e.rel === "updates" && e.from === "evt-user-registered"));
  assert.ok(ids.has("ext-personal-information-decryption-service"));
});

test("a table only automations outside the workflow read stays out of it", () => {
  const googleAuth = new Set(scopeDocumentToWorkflow(sample, "workflow-google-auth").nodes.map((n) => n.id));
  assert.ok(googleAuth.has("evt-user-registered"), "Google Auth produces User Registered");
  assert.ok(!googleAuth.has("data-table-which-encrypted-email-does-this-user-have"), "only License purchase reads it");
  assert.ok(googleAuth.has("data-table-google-accounts"), "a table read by a route in the flow stays");
});
