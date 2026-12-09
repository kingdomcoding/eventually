// A rough sketch of Google onboarding as events (the target design, not today's single-request code).
// Visitor signs in with Google -> code received -> profile verified by an automation calling Google's API
// -> new user detected -> User Registered -> trial started. Idempotent. Run after the other seed scripts.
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
  okRoute: "bridge-google-authorization-success-route",
  failRoute: "bridge-google-authorization-failure-route",
  unidRoute: "bridge-google-unidentified-failure-route",
  fetcher: "bridge-google-profile-fetcher",
  detector: "bridge-new-user-detector",
  trial: "bridge-trial-starter",
  cmdStarted: "cmd-record-google-sign-in-started",
  evtStarted: "evt-google-sign-in-started",
  cmdCode: "cmd-record-google-authorization-code-received",
  cmdVerified: "cmd-record-google-profile-verified",
  cmdFailed: "cmd-record-google-sign-in-failed",
  cmdUnid: "cmd-record-unidentified-google-sign-in-failure",
  cmdRegister: "cmd-register-user",
  evtCode: "evt-google-authorization-code-received",
  evtVerified: "evt-google-profile-verified",
  evtFailed: "evt-google-sign-in-failed",
  evtUnid: "evt-unidentified-google-sign-in-failed",
  tblPending: "data-table-pending-google-sign-ins",
  tblVerified: "data-table-verified-google-profiles",
};

if (!doc.streams.some((x) => x.id === CONTEXT_STREAM)) {
  const order = Math.max(...doc.streams.map((x) => x.order ?? 0)) + 1;
  doc.streams.push({ id: CONTEXT_STREAM, name: "customer signs in with google", band: "events", order, streamPattern: "google-sign-in-{googleSignInId}" });
}

// Start clean so re-running changes nothing.
const mine = (id) => id.includes("google") || id === ids.detector || id === ids.trial || id === ids.cmdRegister;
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
const command = (id, name, produces, fields, notes) => ({
  ...base, type: "command", id, name, streamId: "lane-writes", input: [], produces: [produces], rejections: [], fields, notes,
});
doc.nodes.push(
  command(ids.cmdStarted, "Record Google Sign-In Initiated", ids.evtStarted, [
    f("google_sign_in_attempt_id", "uuid", "ID of this Google sign-in attempt: the random value the route made. It is also sent to Google as state and comes back on the return."),
    f("return_to", "string", "Where to send the visitor once they are signed in."),
  ], "Issued by Initiate Google Sign-In Route. Records the attempt. Its ID doubles as the state sent to Google, so the return identifies the attempt on its own."),
  command(ids.cmdCode, "Record Google Authorization Code Received", ids.evtCode, [
    f("google_sign_in_attempt_id", "uuid", "The sign-in attempt this return belongs to: the returned state."),
    f("authorization_code", "string", "The one-time code Google put in the redirect back to ApexBee."),
  ], "Issued by Handle Google Sign-In Success Route, once a code arrived and the state matched the session."),
  command(ids.cmdVerified, "Record Google Profile Verified", ids.evtVerified, [
    f("google_sign_in_attempt_id", "uuid", "The sign-in attempt this profile belongs to."),
    f("email", "string", "Verified email address from Google."),
    f("display_name", "string", "Name from the Google profile."),
  ], "Issued by Google Profile Fetcher after Google accepts the code."),
  command(ids.cmdFailed, "Record Google Sign-In Attempt Failed", ids.evtFailed, [
    f("google_sign_in_attempt_id", "uuid", "The sign-in attempt that failed."),
    f("reason", "string", "Why it failed: the visitor refused, or Google rejected the code."),
  ], "Issued by Handle Identified Google Sign-In Failure Route (the visitor refused, with a matching state) or by Google Profile Fetcher when Google rejects the code."),
  command(ids.cmdUnid, "Record Unidentified Google Sign-In Failure", ids.evtUnid, [
    f("reason", "string", "Why it failed: Google's error value, no state came back, or the state did not match the session."),
  ], "Issued by Handle Unidentified Google Sign-In Failure Route when the failed return cannot be tied to a known attempt."),
  command(ids.cmdRegister, "Register User", "evt-user-registered", [
    f("user_id", "uuid", "User ID of the person registering."),
    f("hashed_email", "string", "Email address of the person registering. Open question: hashed or plain."),
  ], "Issued by New User Detector when a verified Google profile has an email that is not registered yet."),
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
  event(ids.evtFailed, "Google Sign-In Attempt Failed", [
    f("google_sign_in_attempt_id", "uuid", "ID of the sign-in attempt."),
    f("reason", "string", "Why it failed: the visitor refused, or Google rejected the code."),
  ], 3),
  event(ids.evtUnid, "Unidentified Google Sign-In Failed", [
    f("reason", "string", "Why it failed: Google's error value, no state came back, or the state did not match the session."),
  ], 4),
);

// --- Data tables
doc.nodes.push(
  { ...base, type: "dataTable", id: ids.tblPending, name: "Pending Google Sign-Ins", streamId: "lane-writes",
    fedBy: [ids.evtCode], fields: [tableField("google_sign_in_attempt_id", "uuid", ids.evtCode), tableField("authorization_code", "string", ids.evtCode)] },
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
      { ...f("state", "string", "Value Google sent back: the sign-in attempt ID. Must match the state in the session. Passed on to the success or failure route."), source: "url" },
      { ...f("authorization_code", "string", "The one-time code Google sent back. Missing when the visitor refused."), source: "url" },
      { ...f("error", "string", "Google's error value (for example access_denied) when the visitor refused or Google hit a problem."), source: "url" },
    ],
    notes: "Where Google sends the visitor back, with a code on success or an error on refusal. Checks the state against the session, then redirects to the success route, the identified failure route or the unidentified failure route." },
  { ...base, type: "bridge", faces: "internal", id: ids.okRoute, name: "Handle Google Sign-In Success Route", streamId: "lane-visitor",
    appRoute: true,
    fields: [
      { ...f("authorization_code", "string", "The one-time code, passed on from the handling route."), source: "url" },
      { ...f("state", "uuid", "The returned state, which is the sign-in attempt ID, passed on from the handling route."), source: "url" },
    ],
    notes: "Reached when a code arrived and the state matched. Issues Record Google Authorization Code Received." },
  { ...base, type: "bridge", faces: "internal", id: ids.failRoute, name: "Handle Identified Google Sign-In Failure Route", streamId: "lane-visitor",
    appRoute: true,
    fields: [
      { ...f("error", "string", "Why it failed: Google's error value, passed on from the handling route."), source: "url" },
      { ...f("state", "uuid", "The returned state, which is the sign-in attempt ID, passed on from the handling route. Matched the session."), source: "url" },
    ],
    notes: "Reached when the visitor refused and the returned state matched the session, so the attempt is known. Issues Record Google Sign-In Attempt Failed, then sends the visitor to the home page with a failed-sign-in notice." },
  { ...base, type: "bridge", faces: "internal", id: ids.unidRoute, name: "Handle Unidentified Google Sign-In Failure Route", streamId: "lane-visitor",
    appRoute: true,
    fields: [
      { ...f("error", "string", "Google's error value when there is one. Empty when the failure is a missing or mismatched state."), source: "url" },
    ],
    notes: "Reached when the failure cannot be tied to a known attempt: no state came back, or it did not match the session. The state is not trusted, so it is not passed on. Issues Record Unidentified Google Sign-In Failure, then sends the visitor to the home page with a failed-sign-in notice." },
  { ...base, type: "bridge", faces: "external", id: ids.fetcher, name: "Google Profile Fetcher", streamId: "lane-visitor",
    observes: [ids.tblPending], externalName: "Google's OAuth Token And UserInfo API",
    notes: "Watches Pending Google Sign-Ins, trades the code for the profile with Google, and records the result.",
    fields: [
      { ...f("google_sign_in_attempt_id", "uuid", "From Pending Google Sign-Ins."), source: "dataTable" },
      { ...f("authorization_code", "string", "From Pending Google Sign-Ins."), source: "dataTable" },
      { ...f("email", "string", "Verified email from Google's response."), source: "externalApiResponse" },
      { ...f("display_name", "string", "Name from Google's response."), source: "externalApiResponse" },
    ] },
  { ...base, type: "bridge", faces: "internal", id: ids.detector, name: "New User Detector", streamId: "lane-visitor",
    observes: [ids.tblVerified, "data-table-registered-emails"],
    notes: "Watches Verified Google Profiles against Registered Emails. Registers the user only when the email is new.",
    fields: [
      { ...f("email", "string", "From Verified Google Profiles."), source: "dataTable" },
      { ...f("display_name", "string", "From Verified Google Profiles."), source: "dataTable" },
    ] },
  { ...base, type: "bridge", faces: "internal", id: ids.trial, name: "Trial Starter", streamId: "lane-visitor",
    observes: ["data-table-registered-emails"], notes: "Watches Registered Emails and starts the trial for each newly registered user." },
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
edge("redirectsTo", ids.ret, ids.okRoute, { passes: ["state", "authorization_code"] });
edge("redirectsTo", ids.ret, ids.failRoute, { passes: ["state", "error"] });
edge("issues", ids.okRoute, ids.cmdCode);
edge("redirectsTo", ids.ret, ids.unidRoute, { passes: ["error"] });
edge("issues", ids.failRoute, ids.cmdFailed);
edge("issues", ids.unidRoute, ids.cmdUnid);
edge("produces", ids.cmdCode, ids.evtCode);
edge("updates", ids.evtCode, ids.tblPending);
edge("observes", ids.tblPending, ids.fetcher);
edge("issues", ids.fetcher, ids.cmdVerified);
edge("issues", ids.fetcher, ids.cmdFailed);
edge("produces", ids.cmdVerified, ids.evtVerified);
edge("produces", ids.cmdFailed, ids.evtFailed);
edge("produces", ids.cmdUnid, ids.evtUnid);
edge("updates", ids.evtVerified, ids.tblVerified);
edge("observes", ids.tblVerified, ids.detector);
edge("observes", "data-table-registered-emails", ids.detector);
edge("issues", ids.detector, ids.cmdRegister);
edge("produces", ids.cmdRegister, "evt-user-registered");
edge("observes", "data-table-registered-emails", ids.trial);
edge("issues", ids.trial, "cmd-start-trial");

// --- Story
doc.stories.push({
  id: "story-google-onboarding",
  name: "Google onboarding",
  description:
    "DRAFT sketch: a visitor clicks Sign In With Google, approves on Google's page, and Google sends them back with a one-time code; an automation verifies the profile with Google's API, a new email is registered, the trial starts and the device is registered. Target design for implementing registration; today's code does all of this in one request.",
  steps: [
    { event: ids.evtStarted },
    { event: ids.evtCode },
    { event: ids.evtVerified },
    { event: ids.evtFailed },
    { event: ids.evtUnid },
    { event: "evt-user-registered" },
    { event: "evt-trial-started" },
    { event: "evt-device-registered" },
  ],
});

writeFileSync(path, `${JSON.stringify(doc, null, 2)}\n`);
console.log("Google onboarding sketched");
