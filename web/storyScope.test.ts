import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BlueprintDocumentSchema, type BlueprintDocument } from "../src/document.js";
import { storiesCalling, storiesContainingEvent, storyEventIds } from "../src/stories.js";
import { validateBlueprint } from "../src/validate.js";
import { scopeDocumentToStory } from "./storyScope.js";

const sample: BlueprintDocument = BlueprintDocumentSchema.parse(
  JSON.parse(readFileSync(new URL("../samples/apex-bee.json", import.meta.url), "utf8")),
);

function withStories(stories: BlueprintDocument["stories"]): BlueprintDocument {
  return { ...sample, stories };
}

test("the sample model validates with its stories", () => {
  assert.deepEqual(validateBlueprint(sample), []);
});

test("a called story is expanded in place, in order", () => {
  const ids = storyEventIds(sample, "story-license-purchase");
  assert.deepEqual(ids, [
    "evt-user-registered",
    "evt-mmdp-cohort-window-opened",
    "evt-license-purchase-initiated",
    "evt-single-charge-initiated",
    "evt-customer-redirected-to-success",
    "evt-customer-redirected-to-cancel",
    "evt-charge-status-verified",
    "evt-charge-succeeded",
    "evt-license-issued",
    "evt-cohort-window-closed",
  ]);
});

test("one event can belong to several stories", () => {
  const names = storiesContainingEvent(sample, "evt-user-registered").map((s) => s.id);
  assert.deepEqual(names, ["story-license-purchase", "story-google-auth"]);
});

test("a sub-story knows who calls it and can be viewed alone", () => {
  assert.deepEqual(
    storiesCalling(sample, "story-paystack-checkout").map((s) => s.id),
    ["story-license-purchase"],
  );
  const alone = scopeDocumentToStory(sample, "story-paystack-checkout");
  const eventIds = alone.nodes.filter((n) => n.type === "event").map((n) => n.id);
  assert.equal(eventIds.length, 5);
  assert.ok(!eventIds.includes("evt-user-registered"));
  assert.ok(alone.nodes.some((n) => n.id === "bridge-subscription-charge"), "initiator bridge comes along");
  assert.ok(alone.nodes.some((n) => n.id === "bridge-paystack-checkout"), "external checkout page comes along");
});

test("scoping narrows the model without copying it", () => {
  const scoped = scopeDocumentToStory(sample, "story-license-purchase");
  const original = sample.nodes.find((n) => n.id === "evt-user-registered");
  assert.strictEqual(scoped.nodes.find((n) => n.id === "evt-user-registered"), original);
  assert.deepEqual(scoped.meta.narrativeOrder, storyEventIds(sample, "story-license-purchase"));
  for (const e of scoped.edges) {
    assert.ok(scoped.nodes.some((n) => n.id === e.from) && scoped.nodes.some((n) => n.id === e.to));
  }
  // The full model is untouched.
  assert.equal(sample.nodes.filter((n) => n.type === "event").length, 46);
});

test("no story, or an unknown story, means the whole model", () => {
  assert.strictEqual(scopeDocumentToStory(sample, null), sample);
  assert.strictEqual(scopeDocumentToStory(sample, "story-nope"), sample);
});

test("validation catches missing references and loops", () => {
  const bad = withStories([
    { id: "a", name: "A", steps: [{ event: "evt-nope" }, { story: "b" }] },
    { id: "b", name: "B", steps: [{ story: "a" }] },
    { id: "c", name: "C", steps: [{ story: "missing" }, { event: "cmd-register-device" }] },
  ]);
  const codes = validateBlueprint(bad).map((i) => i.code);
  assert.ok(codes.includes("story_unknown_event"));
  assert.ok(codes.includes("story_cycle"));
  assert.ok(codes.includes("story_unknown_story"));
  assert.ok(codes.includes("story_step_not_event"));
});

test("a looping story does not hang event expansion", () => {
  const loop = withStories([
    { id: "a", name: "A", steps: [{ event: "evt-user-registered" }, { story: "b" }] },
    { id: "b", name: "B", steps: [{ story: "a" }, { event: "evt-device-registered" }] },
  ]);
  assert.deepEqual(storyEventIds(loop, "a"), ["evt-user-registered", "evt-device-registered"]);
});

test("suggesting a story from one event follows causes across streams", async () => {
  const { suggestStoryEvents } = await import("./storyDraft.js");
  const ids = suggestStoryEvents(sample, "evt-single-charge-initiated");
  // Reaches back through the bridge's views to the events that feed it.
  for (const id of ["evt-mmdp-cohort-window-opened", "evt-license-purchase-initiated"]) {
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
  assert.deepEqual(redirects(register), [signIn], "register redirects to sign in and does not sign anyone in itself");
  assert.deepEqual(issued(fetch), [], "the fetch route issues no command");
  assert.deepEqual(issued(register), ["cmd-save-google-account-profile", "cmd-register-user", "cmd-link-google-account-with-user"]);
  assert.deepEqual(issued(signIn), ["cmd-sign-in-user", "cmd-record-google-account-sign-in"]);
  const registerRoute = sample.nodes.find((n) => n.id === register);
  assert.ok(registerRoute?.type === "bridge" && !registerRoute.fields?.some((f) => f.source === "sessionSaved"), "register saves nothing that signs anyone in");
});
