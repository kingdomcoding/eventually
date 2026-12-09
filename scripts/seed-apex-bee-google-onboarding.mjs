// A rough sketch of Google onboarding as events (the target design, not today's single-request code).
// Visitor signs in with Google -> the response is recorded (code accepted, or attempt failed) -> an automation checks
// the profile with Google's API (verified, or check failed) -> an account resolver registers a new user or signs a
// returning one in -> chained automations start the trial and register the device. Each decision is one command with
// outcomes. Idempotent. Run after the other seed scripts.
import { readFileSync, writeFileSync } from "node:fs";

const path = new URL("../samples/apex-bee.json", import.meta.url);
const doc = JSON.parse(readFileSync(path, "utf8"));
const SLICE = "slice-google-onboarding";
const CONTEXT_STREAM = "stream-google-sign-in";
const EXTERNAL_LANE = "lane-external";

const ids = {
  button: "bridge-google-sign-in-button",
  route: "bridge-google-sign-in-route",
  consent: "bridge-google-consent-screen",
  ret: "bridge-google-sign-in-return",
  fetcher: "bridge-google-profile-fetcher",
  resolver: "bridge-google-account-resolver",
  trial: "bridge-trial-starter",
  registrar: "bridge-device-registrar",
  cmdStarted: "cmd-record-google-sign-in-started",
  evtStarted: "evt-google-sign-in-started",
  cmdResponse: "cmd-record-google-sign-in-response",
  cmdCheck: "cmd-record-google-profile-check",
  cmdResolve: "cmd-resolve-google-account",
  evtCode: "evt-google-authorization-code-received",
  evtVerified: "evt-google-profile-verified",
  evtFailed: "evt-google-sign-in-failed",
  evtCheckFailed: "evt-google-profile-check-failed",
  evtSignedIn: "evt-google-user-signed-in",
  tblPending: "data-table-pending-google-sign-ins",
  tblVerified: "data-table-verified-google-profiles",
};

if (!doc.streams.some((x) => x.id === CONTEXT_STREAM)) {
  const order = Math.max(...doc.streams.map((x) => x.order ?? 0)) + 1;
  doc.streams.push({ id: CONTEXT_STREAM, name: "customer signs in with google", band: "events", order, streamPattern: "google-sign-in-{googleSignInId}" });
}

// Start clean so re-running changes nothing.
const mine = (id) => id.includes("google") || id === ids.resolver || id === ids.trial;
const old = new Set(
  doc.nodes.filter((n) => n.contextId === SLICE).map((n) => n.id),
);
doc.nodes = doc.nodes.filter((n) => !old.has(n.id));
doc.edges = doc.edges.filter((e) => !old.has(e.from) && !old.has(e.to) && !e.id.startsWith("gob-"));
doc.stories = doc.stories.filter((s) => s.id !== "story-google-onboarding");
void mine;

const base = { contextId: SLICE, status: "new" };
const f = (name, type, description) => ({ name, type, description });
const tableField = (name, type, eventId) => ({ name, type, optional: false, source: { kind: "fromEvent", eventId, field: name } });
const edge = (rel, from, to, extra = {}) => doc.edges.push({ id: `gob-${rel}-${from}-${to}`, from, to, rel, ...extra });

// --- Commands
// A command with several outcomes: side by side is "or" (exactly one happens); events inside one outcome all happen.
const command = (id, name, outcomes, fields, notes) => ({
  ...base, type: "command", id, name, streamId: "lane-writes", input: [], rejections: [], fields, notes,
  produces: [...new Set(outcomes.flatMap((o) => o.produces))],
  ...(outcomes.length === 1 && outcomes[0].produces.length === 1 ? {} : { outcomes }),
});
doc.nodes.push(
  command(ids.cmdStarted, "Record Google Sign-In Initiated", [{ label: "Initiated", produces: [ids.evtStarted] }], [
    f("google_sign_in_attempt_id", "uuid", "ID of this Google sign-in attempt: the random value the route made. It is also sent to Google as state and comes back on the return."),
    f("return_to", "string", "Where to send the visitor once they are signed in."),
  ], "Issued by Initiate Google Sign-In Route. Records the attempt. Its ID doubles as the state sent to Google, so the return identifies the attempt on its own."),
  command(ids.cmdResponse, "Record Google Sign-In Response", [
    { label: "Code accepted", produces: [ids.evtCode] },
    { label: "Attempt failed", produces: [ids.evtFailed] },
    { label: "Unidentified response", produces: [], returns: "Sign-in could not be completed" },
  ], [
    f("google_sign_in_attempt_id", "uuid", "The sign-in attempt this return belongs to: the returned state, which matched the session."),
    f("authorization_code", "string", "The one-time code Google put in the redirect back to ApexBee. Present when the visitor approved."),
    f("error", "string", "Google's error value. Present when the visitor refused or Google hit a problem."),
  ], "Issued by Handle Google Sign-In Response Route. With a state that matches the session the attempt is known: either the code is accepted or the attempt is recorded as failed, both in the attempt's stream. A missing or mismatched state cannot be tied to an attempt, so nothing is recorded and the visitor is told sign-in could not be completed."),
  command(ids.cmdCheck, "Record Google Profile Check", [
    { label: "Profile verified", produces: [ids.evtVerified] },
    { label: "Check failed", produces: [ids.evtCheckFailed] },
  ], [
    f("google_sign_in_attempt_id", "uuid", "The sign-in attempt this check belongs to."),
    f("email", "string", "Verified email address from Google. Present when the profile was verified."),
    f("display_name", "string", "Name from the Google profile. Present when the profile was verified."),
    f("reason", "string", "Why the check failed: Google rejected the code, or Google could not be reached."),
  ], "Issued by Google Profile Fetcher after it calls Google. Either the profile is verified or the check fails (rejected or unavailable)."),
  command(ids.cmdResolve, "Resolve Google Account", [
    { label: "New user", produces: ["evt-user-registered"] },
    { label: "Returning user", produces: [ids.evtSignedIn] },
  ], [
    f("user_id", "uuid", "The new user's ID when registering, or the existing user's ID when signing in."),
    f("hashed_email", "string", "Email address. Open question: hashed or plain."),
  ], "Issued by Google Account Resolver for a verified Google profile: a new email registers a user, a known email signs the user in."),
);

// --- Events
const event = (id, name, fields, timelineIndex, notes) => ({
  ...base, type: "event", id, name, streamId: CONTEXT_STREAM, timelineIndex, payload: [], fields, notes,
});
doc.nodes.push(
  event(ids.evtStarted, "Google Sign-In Initiated", [
    f("google_sign_in_attempt_id", "uuid", "ID of this Google sign-in attempt."),
    f("return_to", "string", "Where to send the visitor afterwards."),
  ], 0),
  event(ids.evtCode, "Google Authorization Code Received", [
    f("google_sign_in_attempt_id", "uuid", "ID of this Google sign-in attempt."),
    f("authorization_code", "string", "The one-time code Google sent back in the redirect. A ticket to trade for the profile, not the profile itself."),
  ], 1),
  event(ids.evtVerified, "Google Profile Verified", [
    f("google_sign_in_attempt_id", "uuid", "ID of the sign-in attempt."),
    f("email", "string", "Verified email address from Google."),
    f("display_name", "string", "Name from the Google profile."),
  ], 2),
  event(ids.evtCheckFailed, "Google Profile Check Failed", [
    f("google_sign_in_attempt_id", "uuid", "ID of the sign-in attempt."),
    f("reason", "string", "Why the check failed: Google rejected the code, or Google could not be reached."),
  ], 3),
  event(ids.evtFailed, "Google Sign-In Attempt Failed", [
    f("google_sign_in_attempt_id", "uuid", "ID of the sign-in attempt."),
    f("error", "string", "Why it failed: Google's error value, for example the visitor refused."),
  ], 4),
  // Joins the user's stream, next to User Registered.
  {
    ...base, type: "event", id: ids.evtSignedIn, name: "Google User Signed In",
    streamId: doc.nodes.find((n) => n.id === "evt-user-registered").streamId,
    timelineIndex:
      1 + Math.max(...doc.nodes.filter((n) => n.type === "event" && n.id !== ids.evtSignedIn && n.streamId === doc.nodes.find((m) => m.id === "evt-user-registered").streamId).map((n) => n.timelineIndex)),
    payload: [],
    fields: [f("user_id", "uuid", "The existing user who signed in with Google.")],
    notes: "Not in ApexBee yet: today a returning user's Google sign-in is not recorded as an event.",
  },
);

// --- Data tables
doc.nodes.push(
  { ...base, type: "dataTable", id: ids.tblPending, name: "Pending Google Sign-Ins", streamId: "lane-writes",
    fedBy: [ids.evtCode, ids.evtVerified, ids.evtCheckFailed],
    fields: [
      tableField("google_sign_in_attempt_id", "uuid", ids.evtCode),
      tableField("authorization_code", "string", ids.evtCode),
      { name: "status", type: "string", optional: false, source: { kind: "derived", note: "Pending until a profile check outcome is recorded; then done, so the fetcher does not pick the attempt up again." } },
    ] },
  { ...base, type: "dataTable", id: ids.tblVerified, name: "Verified Google Profiles", streamId: "lane-writes",
    fedBy: [ids.evtVerified], fields: [tableField("google_sign_in_attempt_id", "uuid", ids.evtVerified), tableField("email", "string", ids.evtVerified), tableField("display_name", "string", ids.evtVerified)] },
);

// --- Bridges
doc.nodes.push(
  { ...base, type: "bridge", faces: "person", id: ids.button, name: "Sign In With Google Button", streamId: "lane-visitor", actor: "Visitor",
    parents: ["Google sign-in"], notes: "The visitor clicks this. It calls the app's sign-in route in the browser." },
  { ...base, type: "bridge", faces: "internal", id: ids.route, name: "Initiate Google Sign-In Route", streamId: "lane-visitor",
    appRoute: true,
    fields: [
      { ...f("client_id", "string", "ApexBee's Google app ID, read from configuration."), source: "config" },
      { ...f("redirect_uri", "string", "ApexBee's return address (/auth/google/callback) on an allowed host, from configuration."), source: "config" },
      { ...f("response_type", "string", "Always code: ask Google for a one-time code, not tokens."), source: "config" },
      { ...f("scope", "string", "What ApexBee asks to see: openid email profile."), source: "config" },
      { ...f("access_type", "string", "Always online: no long-lived refresh token."), source: "config" },
      { ...f("prompt", "string", "Always select_account: show the account picker."), source: "config" },
      { ...f("state", "auto_generated_uuid", "Random value made by this route. It is the ID of the new sign-in attempt, stored in the session, sent to Google as state and recorded in the Initiated event."), source: "session" },
      { ...f("return_to", "string", "Where to send the visitor once signed in. Optional return_to query parameter of the request."), source: "url" },
    ],
    notes: "ApexBee's own route (GET /auth/google), run on the server. Issues Record Google Sign-In Initiated, then redirects the browser to Google's consent screen." },
  { ...base, type: "bridge", faces: "person", id: ids.consent, name: "Google Consent Screen", streamId: "lane-visitor", actor: "Visitor",
    hostedExternally: true,
    fields: [
      { ...f("client_id", "string", "Tells Google which app is asking; Google shows its name."), source: "url" },
      { ...f("redirect_uri", "string", "Where Google sends the browser back to."), source: "url" },
      { ...f("response_type", "string", "code: a one-time code is wanted."), source: "url" },
      { ...f("scope", "string", "What the visitor is asked to share: identity, email, profile."), source: "url" },
      { ...f("access_type", "string", "online: no long-lived refresh token."), source: "url" },
      { ...f("prompt", "string", "select_account: always show the account picker."), source: "url" },
      { ...f("state", "string", "Handed back unchanged when Google returns the browser."), source: "url" },
    ],
    notes: "Hosted by Google. The visitor approves and Google sends them back with a code." },
  { ...base, type: "bridge", faces: "internal", id: ids.ret, name: "Handle Google Sign-In Response Route", streamId: "lane-visitor",
    appRoute: true,
    fields: [
      { ...f("state", "string", "Value Google sent back: the sign-in attempt ID. Must match the state in the session. Passed to the command."), source: "url" },
      { ...f("authorization_code", "string", "The one-time code Google sent back. Missing when the visitor refused."), source: "url" },
      { ...f("error", "string", "Google's error value (for example access_denied) when the visitor refused or Google hit a problem."), source: "url" },
    ],
    notes: "Where Google sends the visitor back, with a code on success or an error on refusal. Checks the state against the session. A matching state issues Record Google Sign-In Response (code accepted or attempt failed); a missing or mismatched state is not recorded: the visitor is told sign-in could not be completed." },
  { ...base, type: "bridge", faces: "external", id: ids.fetcher, name: "Google Profile Fetcher", streamId: "lane-visitor",
    observes: [ids.tblPending], externalName: "Google's OAuth Token And UserInfo API",
    notes: "Watches Pending Google Sign-Ins, trades the code for the profile with Google, and records the outcome: profile verified, or check failed.",
    fields: [
      { ...f("google_sign_in_attempt_id", "uuid", "From Pending Google Sign-Ins."), source: "dataTable" },
      { ...f("authorization_code", "string", "From Pending Google Sign-Ins."), source: "dataTable" },
      { ...f("email", "string", "Verified email from Google's response."), source: "externalApiResponse" },
      { ...f("display_name", "string", "Name from Google's response."), source: "externalApiResponse" },
    ] },
  { ...base, type: "bridge", faces: "internal", id: ids.resolver, name: "Google Account Resolver", streamId: "lane-visitor",
    observes: [ids.tblVerified, "data-table-registered-emails"],
    notes: "Watches Verified Google Profiles against Registered Emails. A new email registers a user; a known email signs the user in.",
    fields: [
      { ...f("email", "string", "From Verified Google Profiles."), source: "dataTable" },
      { ...f("display_name", "string", "From Verified Google Profiles."), source: "dataTable" },
    ] },
  { ...base, type: "bridge", faces: "internal", id: ids.trial, name: "Trial Starter", streamId: "lane-visitor",
    observes: ["data-table-registered-emails"], notes: "Watches Registered Emails and starts the trial for each newly registered user." },
  { ...base, type: "bridge", faces: "internal", id: ids.registrar, name: "Device Registrar", streamId: "lane-visitor",
    observes: ["data-table-registered-emails"],
    notes: "Watches Registered Emails and registers the device for each newly registered user. Open question: the device details must be carried over from the sign-in, since Registered Emails does not hold them." },
);

// --- Outside entities (internal bridges face none)
const external = (id, name, kind) => ({ ...base, type: "external", id, name, kind, streamId: EXTERNAL_LANE });
doc.nodes.push(
  external("ext-google-sign-in-button", "Visitor", "person"),
  external("ext-google-consent-screen", "Visitor", "person"),
  external("ext-google-profile-fetcher", "Google's OAuth Token And UserInfo API", "api"),
);
edge("exchangesWith", ids.button, "ext-google-sign-in-button");
edge("exchangesWith", ids.consent, "ext-google-consent-screen");
edge("exchangesWith", ids.fetcher, "ext-google-profile-fetcher", {
  presents: ["authorization_code"],
  collects: ["email", "display_name"],
});

// --- Wiring
edge("calls", ids.button, ids.route, { request: "GET Request" });
edge("issues", ids.route, ids.cmdStarted);
edge("produces", ids.cmdStarted, ids.evtStarted);
edge("redirectsTo", ids.route, ids.consent, { passes: ["client_id", "redirect_uri", "response_type", "scope", "access_type", "prompt", "state"] });
edge("redirectsTo", ids.consent, ids.ret);
edge("issues", ids.ret, ids.cmdResponse);
edge("produces", ids.cmdResponse, ids.evtCode);
edge("produces", ids.cmdResponse, ids.evtFailed);
edge("updates", ids.evtCode, ids.tblPending);
edge("observes", ids.tblPending, ids.fetcher);
edge("issues", ids.fetcher, ids.cmdCheck);
edge("produces", ids.cmdCheck, ids.evtVerified);
edge("produces", ids.cmdCheck, ids.evtCheckFailed);
// Finished attempts leave the to-do list.
edge("updates", ids.evtVerified, ids.tblPending);
edge("updates", ids.evtCheckFailed, ids.tblPending);
edge("updates", ids.evtVerified, ids.tblVerified);
edge("observes", ids.tblVerified, ids.resolver);
edge("observes", "data-table-registered-emails", ids.resolver);
edge("issues", ids.resolver, ids.cmdResolve);
edge("produces", ids.cmdResolve, "evt-user-registered");
edge("produces", ids.cmdResolve, ids.evtSignedIn);
edge("observes", "data-table-registered-emails", ids.trial);
edge("issues", ids.trial, "cmd-start-trial");
edge("observes", "data-table-registered-emails", ids.registrar);
edge("issues", ids.registrar, "cmd-register-device");

// --- Story
doc.stories.push({
  id: "story-google-onboarding",
  name: "Google onboarding",
  description:
    "DRAFT sketch: a visitor clicks Sign In With Google, approves on Google's page, and Google sends them back with a one-time code; the response is recorded (code accepted, or attempt failed), an automation checks the profile with Google's API (verified, or check failed), and an account resolver registers a new user or signs a returning one in; chained automations then start the trial and register the device. Target design for implementing registration; today's code does all of this in one request.",
  steps: [
    { event: ids.evtStarted },
    { event: ids.evtCode },
    { event: ids.evtVerified },
    { event: "evt-user-registered" },
    { event: ids.evtSignedIn },
    { event: "evt-trial-started" },
    { event: "evt-device-registered" },
    { event: ids.evtCheckFailed },
    { event: ids.evtFailed },
  ],
});

// --- Stream tags: which stream each command writes to and each event lives in.
const ATTEMPT = "Google Sign-In Attempt";
const tags = new Map([
  ...[ids.cmdStarted, ids.cmdResponse, ids.cmdCheck, ids.evtStarted, ids.evtCode, ids.evtVerified, ids.evtCheckFailed, ids.evtFailed].map((id) => [id, ATTEMPT]),
  ...[ids.cmdResolve, ids.evtSignedIn, "evt-user-registered"].map((id) => [id, "Licensing"]),
]);
for (const n of doc.nodes) if (tags.has(n.id)) n.streamTag = tags.get(n.id);

writeFileSync(path, `${JSON.stringify(doc, null, 2)}\n`);
console.log("Google onboarding sketched");
