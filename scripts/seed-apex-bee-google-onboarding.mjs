// A rough sketch of Google authentication as events (the target design, not today's single-request code).
// Visitor signs in with Google -> the response is recorded (code accepted, or attempt failed) -> an automation checks
// the profile with Google's API (verified, or check failed) -> an account resolver registers a new user or signs a
// returning one in. Starting a trial or registering a device is not part of this story. Each decision is one command with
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
  verify: "bridge-verify-google-profile-route",
  complete: "bridge-complete-google-sign-in-route",
  landing: "scr-google-sign-in-landing",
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
};

if (!doc.streams.some((x) => x.id === CONTEXT_STREAM)) {
  const order = Math.max(...doc.streams.map((x) => x.order ?? 0)) + 1;
  doc.streams.push({ id: CONTEXT_STREAM, name: "customer signs in with google", band: "events", order, streamPattern: "google-sign-in-{googleSignInId}" });
}

// Start clean so re-running changes nothing.
const old = new Set(
  doc.nodes.filter((n) => n.contextId === SLICE).map((n) => n.id),
);
doc.nodes = doc.nodes.filter((n) => !old.has(n.id));
doc.edges = doc.edges.filter((e) => !old.has(e.from) && !old.has(e.to) && !e.id.startsWith("gob-"));
doc.stories = doc.stories.filter((s) => s.id !== "story-google-onboarding" && s.id !== "story-google-auth");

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
  ], "Issued by Handle Google Sign-In Response Route, which works out the case from Google's redirect: a code means the code is accepted, an error means the attempt failed, both in the attempt's stream. A missing or mismatched state cannot be tied to an attempt, so nothing is recorded and the visitor is told sign-in could not be completed."),
  command(ids.cmdCheck, "Record Google Profile Check", [
    { label: "Profile verified", produces: [ids.evtVerified] },
    { label: "Check failed", produces: [ids.evtCheckFailed] },
  ], [
    f("google_sign_in_attempt_id", "uuid", "The sign-in attempt this check belongs to."),
    f("email", "string", "Verified email address from Google. Present when the profile was verified."),
    f("display_name", "string", "Name from the Google profile. Present when the profile was verified."),
    f("reason", "string", "Why the check failed: Google rejected the code, or Google could not be reached."),
  ], "Issued by Verify Google Profile Route after it calls Google, which tells it the case: the profile is verified, or the check fails (code rejected or Google unreachable)."),
  command(ids.cmdResolve, "Resolve Google Account", [
    { label: "New user", produces: ["evt-user-registered"] },
    { label: "Returning user", produces: [ids.evtSignedIn] },
  ], [
    f("user_id", "uuid", "The new user's ID when registering, or the existing user's ID when signing in."),
    f("hashed_email", "string", "Email address. Open question: hashed or plain."),
  ], "Issued by Complete Google Sign-In Route for a verified Google profile. The route looks the email up in Registered Emails: a new email registers a user, a known email signs the user in."),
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

// --- Bridges
doc.nodes.push(
  { ...base, type: "bridge", faces: "person", id: ids.button, name: "Sign In With Google Button", streamId: "lane-visitor", actor: "Visitor",
    parents: ["Landing Page"], notes: "The visitor clicks this on the Landing Page. It calls the app's sign-in route in the browser." },
  { ...base, type: "bridge", faces: "internal", id: ids.route, name: "Initiate Google Sign-In Route", streamId: "lane-visitor",
    appRoute: true,
    fields: [
      { ...f("client_id", "string", "ApexBee's Google app ID, read from configuration."), source: "config" },
      { ...f("redirect_uri", "string", "ApexBee's return address: https://<host>/auth/google/callback, built from the host of this request when that host is on ApexBee's allowed list, otherwise from configuration."), source: "config" },
      { ...f("response_type", "string", "Always code: ask Google for a one-time code, not tokens."), source: "config" },
      { ...f("scope", "string", "What ApexBee asks to see: openid email profile."), source: "config" },
      { ...f("access_type", "string", "Always online: no long-lived refresh token."), source: "config" },
      { ...f("prompt", "string", "Always select_account: show the account picker."), source: "config" },
      { ...f("state", "auto_generated_uuid", "Random value made by this route. It is the ID of the new sign-in attempt, sent to Google as state and recorded in the Initiated event. Also saved into the session."), source: "sessionSaved" },
      { ...f("return_to", "string", "Where to send the visitor once signed in. Optional return_to query parameter of the request."), source: "url" },
      { ...f("return_to", "string", "Saved into the session so the visitor can be sent there once signed in."), source: "sessionSaved" },
      { ...f("redirect_uri", "string", "Saved into the session so the code exchange later uses the exact same return address."), source: "sessionSaved" },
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
      { ...f("google_sign_in_attempt_id", "uuid", "The attempt ID the Initiate route saved in the session. Compared with the state Google sent back."), source: "session" },
      { ...f("authorization_code", "string", "Saved into the session for Verify Google Profile Route to use."), source: "sessionSaved" },
    ],
    notes: "Where Google sends the visitor back, with a code on success or an error on refusal. Checks the state against the session, then issues Record Google Sign-In Response. A code redirects to Verify Google Profile Route, keeping the attempt ID and the code in the session (never in the URL). A refusal, or a missing or mismatched state, redirects to the Landing Page with a sign-in error." },
  { ...base, type: "bridge", faces: "external", id: ids.verify, name: "Verify Google Profile Route", streamId: "lane-visitor",
    appRoute: true, externalName: "Google's OAuth Token And UserInfo API",
    fields: [
      { ...f("google_sign_in_attempt_id", "uuid", "The attempt ID saved in the session by Initiate Google Sign-In Route."), source: "session" },
      { ...f("authorization_code", "string", "The one-time code saved in the session by Handle Google Sign-In Response Route. Removed from the session once used."), source: "session" },
      { ...f("client_id", "string", "ApexBee's Google app ID, read from configuration."), source: "config" },
      { ...f("client_secret", "string", "ApexBee's Google app secret, read from configuration. Never shown to the visitor."), source: "config" },
      { ...f("redirect_uri", "string", "The same return address used to start the sign-in, saved in the session by Initiate Google Sign-In Route. Google checks that it matches."), source: "session" },
      { ...f("grant_type", "string", "Always the fixed value authorization_code."), source: "config" },
      { ...f("access_token", "string", "Short-lived token from the token call. Used once to ask for the profile and never kept."), source: "externalApiResponse" },
      { ...f("email", "string", "Verified email from Google's response."), source: "externalApiResponse" },
      { ...f("verified_email", "boolean", "True when Google has verified the email. The route fails the check when it is false."), source: "externalApiResponse" },
      { ...f("name", "string", "The visitor's full name from Google's response. Google may leave it out."), source: "externalApiResponse" },
      { ...f("email", "string", "Saved into the session for Complete Google Sign-In Route."), source: "sessionSaved" },
      { ...f("name", "string", "Saved into the session for Complete Google Sign-In Route. Empty when Google gave none."), source: "sessionSaved" },
    ],
    notes: "ApexBee's own route. Trades the code for the profile with Google and works out whether it is verified, then issues Record Google Profile Check. Verified: keeps the profile in the session and redirects to Complete Google Sign-In Route. Failed: redirects to the Landing Page with a sign-in error. A reload skips the call when the check is already recorded, since the code is single-use." },
  { ...base, type: "bridge", faces: "internal", id: ids.complete, name: "Complete Google Sign-In Route", streamId: "lane-visitor",
    appRoute: true, observes: ["data-table-registered-emails"],
    fields: [
      { ...f("email", "string", "The verified email kept in the session by Verify Google Profile Route."), source: "session" },
      { ...f("name", "string", "The name saved in the session by Verify Google Profile Route."), source: "session" },
      { ...f("return_to", "string", "Where to send the visitor once signed in, kept in the session when the attempt began."), source: "session" },
    ],
    notes: "ApexBee's own route. Looks the email up in Registered Emails to tell a new user from a returning one, issues Resolve Google Account, signs the visitor in and redirects to where they were going." },
);

doc.nodes.push({
  ...base, type: "screen", id: ids.landing, name: "Landing Page", streamId: "lane-visitor", actor: "Visitor", bindings: [],
  notes: "Where the flow starts and ends. It holds the Sign In With Google button. The visitor comes back here signed in, or sees one sign-in error message whichever step failed. It does not issue a command.",
});

// --- Outside entities (internal bridges face none)
const external = (id, name, kind) => ({ ...base, type: "external", id, name, kind, streamId: EXTERNAL_LANE });
doc.nodes.push(
  external("ext-google-sign-in-button", "Visitor", "person"),
  external("ext-google-consent-screen", "Visitor", "person"),
  { ...external("ext-google-token-api", "Google's OAuth Token API", "api"), notes: "POST https://oauth2.googleapis.com/token with a form body (application/x-www-form-urlencoded), not JSON. All five sent fields are required." },
  { ...external("ext-google-userinfo-api", "Google's UserInfo API", "api"), notes: "GET https://www.googleapis.com/oauth2/v2/userinfo with the access token in an Authorization: Bearer header." },
);
edge("exchangesWith", ids.button, "ext-google-sign-in-button");
edge("exchangesWith", ids.consent, "ext-google-consent-screen");
edge("exchangesWith", ids.verify, "ext-google-token-api", {
  presents: ["authorization_code", "client_id", "client_secret", "redirect_uri", "grant_type"],
  collects: ["access_token"],
  shownAs: {
    authorization_code: { name: "code", type: "string", description: "The one-time authorization code Google sent back, taken from the session." },
  },
});
edge("exchangesWith", ids.verify, "ext-google-userinfo-api", {
  presents: ["access_token"],
  collects: ["email", "verified_email", "name"],
  shownAs: {
    access_token: { name: "access_token", type: "string", description: "Sent in the Authorization header as a Bearer token, not in the body." },
  },
});

// --- Wiring
edge("calls", ids.button, ids.route, { request: "GET Request" });
edge("issues", ids.route, ids.cmdStarted);
edge("produces", ids.cmdStarted, ids.evtStarted);
edge("redirectsTo", ids.route, ids.consent);
edge("redirectsTo", ids.consent, ids.ret);
edge("issues", ids.ret, ids.cmdResponse);
edge("produces", ids.cmdResponse, ids.evtCode);
edge("produces", ids.cmdResponse, ids.evtFailed);
// Handle Google Sign-In Response Route: a code carries on, anything else ends at the landing page.
edge("redirectsTo", ids.ret, ids.verify);
edge("redirectsTo", ids.ret, ids.landing);
// Verify Google Profile Route calls Google itself, records the check and redirects by what it found.
edge("issues", ids.verify, ids.cmdCheck);
edge("produces", ids.cmdCheck, ids.evtVerified);
edge("produces", ids.cmdCheck, ids.evtCheckFailed);
edge("redirectsTo", ids.verify, ids.complete);
edge("redirectsTo", ids.verify, ids.landing);
// Complete Google Sign-In Route looks the email up, resolves the account and lands the visitor.
edge("observes", "data-table-registered-emails", ids.complete);
edge("issues", ids.complete, ids.cmdResolve);
edge("produces", ids.cmdResolve, "evt-user-registered");
edge("produces", ids.cmdResolve, ids.evtSignedIn);
edge("redirectsTo", ids.complete, ids.landing);

// --- Story
doc.stories.push({
  id: "story-google-auth",
  name: "Google Auth",
  description:
    "DRAFT sketch: a visitor clicks Sign In With Google, approves on Google's page, and Google sends them back with a one-time code; the response route records it (code accepted, or attempt failed) and redirects to a route that calls Google for the profile (verified, or check failed); a final route registers a new user or signs a returning one in and lands the visitor, and every failure lands on the same page with one error. Each route works out its own outcome and issues one command; nothing reads events back. Nothing after sign-in (trial, entitlement, device) belongs here. Target design for implementing Google authentication; today's code does all of this in one request.",
  steps: [
    { event: ids.evtStarted },
    { event: ids.evtCode },
    { event: ids.evtVerified },
    { event: "evt-user-registered" },
    { event: ids.evtSignedIn },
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
console.log("Google Auth sketched");
