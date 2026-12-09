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
  assert.deepEqual(names, ["story-license-purchase", "story-google-onboarding"]);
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
  assert.equal(sample.nodes.filter((n) => n.type === "event").length, 42);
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
  for (const id of ["evt-user-registered", "evt-mmdp-cohort-window-opened", "evt-license-purchase-initiated"]) {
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
