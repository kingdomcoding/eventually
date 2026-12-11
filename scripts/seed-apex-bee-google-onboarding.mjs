// A rough sketch of Google authentication as events (the target design, not today's single-request code).
// Visitor signs in with Google -> the response is recorded (consent granted, refused, or the request failed) -> the verify route
// fetches the user's details from Google's API (a failure goes to the app logs) -> an account resolver registers a new user or signs a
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
  landing: "scr-google-sign-in-landing",
  cmdStarted: "cmd-record-google-sign-in-started",
  evtStarted: "evt-google-sign-in-started",
  cmdResponse: "cmd-record-google-sign-in-response",
  cmdFetch: "cmd-record-google-account-sign-in",
  evtAttemptOk: "evt-google-account-sign-in-attempt-successful",
  streamAccount: "stream-google-account",
  cmdSignIn: "cmd-sign-in-user",
  evtGranted: "evt-google-consent-granted",
  evtFetched: "evt-google-account-profile-saved",
  evtRefused: "evt-google-consent-refused",
  evtRequestFailed: "evt-google-consent-request-failed",
  evtSignedIn: "evt-user-signed-in",
  evtLinked: "evt-google-account-linked-with-user",
};

// User Registered also carries the user's hashed first and last name.
{
  const reg = doc.nodes.find((n) => n.id === "evt-user-registered");
  for (const [name, text] of [["hashed_first_name", "First name"], ["hashed_last_name", "Last name"]]) {
    if (!reg.fields.some((x) => x.name === name)) reg.fields.push({ name, type: "string", description: `${text} of the person who registered. Stored hashed, not plain. Empty when Google did not give it.` });
  }
}

// User Registered is a fact about the user, so it lives in the user's stream (the key is the user ID).
doc.nodes.find((n) => n.id === "evt-user-registered").streamId = "stream-user";

if (!doc.streams.some((x) => x.id === CONTEXT_STREAM)) {
  const order = Math.max(...doc.streams.map((x) => x.order ?? 0)) + 1;
  doc.streams.push({ id: CONTEXT_STREAM, name: "customer signs in with google", band: "events", order, streamPattern: "google-sign-in-{googleSignInId}" });
}

if (!doc.streams.some((x) => x.id === ids.streamAccount)) {
  const order = Math.max(...doc.streams.map((x) => x.order ?? 0)) + 1;
  doc.streams.push({ id: ids.streamAccount, name: "google account", band: "events", order, streamPattern: "google-account-{googleAccountId}" });
}

// Every stream in this story sits in one context: a customer wanting access to the app.
for (const id of [CONTEXT_STREAM, "stream-user", ids.streamAccount]) doc.streams.find((x) => x.id === id).context = "customer wants access to the app";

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
  command(ids.cmdResponse, "Record Google Consent Response", [
    { label: "Consent granted", produces: [ids.evtGranted] },
    { label: "Consent refused", produces: [ids.evtRefused] },
    { label: "Consent request failed", produces: [ids.evtRequestFailed] },
    { label: "Unidentified response", produces: [], returns: "Sign-in could not be completed" },
  ], [
    f("google_sign_in_attempt_id", "uuid", "The sign-in attempt this return belongs to: the returned state, which matched the session."),
    f("authorization_code", "string", "The one-time code Google put in the redirect back to ApexBee. Present when the visitor approved. Only the route keeps it; no event does."),
    f("error", "string", "Google's error value. access_denied means the visitor refused; any other value means Google could not complete the request."),
  ], "Issued by Handle Google Consent Response Route, which works out the case from Google's redirect: a code means consent was granted, the error access_denied means the visitor refused, any other error means the consent request failed, each in the attempt's stream. A missing or mismatched state cannot be tied to an attempt, so nothing is recorded and the visitor is told sign-in could not be completed."),
  command(ids.cmdFetch, "Record Google Account Sign-In", [
    { label: "New Google account", produces: [ids.evtFetched, ids.evtLinked, ids.evtAttemptOk] },
    { label: "Existing Google account", produces: [ids.evtAttemptOk] },
  ], [
    f("google_sign_in_attempt_id", "uuid", "The sign-in attempt this profile came from. Carried as a plain field on Google Account Sign-In Attempt Successful."),
    f("google_account_id", "string", "Google's own stable ID for the account. The key of the Google account stream."),
    f("user_id", "uuid", "The user this Google account belongs to, worked out from their email. Carried on Google Account Linked With User when the account is new."),
    f("email", "string", "The user's email address."),
    f("verified_email", "boolean", "True when Google has verified the email."),
    f("name", "string", "The user's full name. Google may leave it out."),
    f("given_name", "string", "The user's first name. Google may leave it out."),
    f("family_name", "string", "The user's last name. Google may leave it out."),
    f("picture", "string", "Link to the user's profile picture."),
    f("locale", "string", "The user's preferred language, for example en."),
    f("hd", "string", "The user's Google Workspace domain. Only sent for Workspace accounts."),
  ], "Issued first by Fetch User Google Profile Route once Google has handed over the user's details. It is dispatched to the Google account's own stream (keyed by the Google account ID) and works out for itself whether the account is new. The first time a Google account signs in, it saves the profile and records the attempt as successful. Every later time, it only records the attempt as successful; the profile is saved once. If the fetch itself fails (code rejected, Google unreachable, no email, email not verified) nothing is dispatched: the route writes the failure to the app logs and redirects to the Landing Page with a sign-in error."),
  command(ids.cmdSignIn, "Sign In User", [
    { label: "New user", produces: ["evt-user-registered", ids.evtSignedIn] },
    { label: "Existing user", produces: [ids.evtSignedIn] },
  ], [
    f("user_id", "uuid", "The user's ID, worked out from their email so the same person always gets the same ID."),
    f("email", "string", "The user's email address from Google. Open question: hashed or plain."),
    f("first_name", "string", "The user's first name from Google. Hashed before it is stored on User Registered. Google may leave it out."),
    f("last_name", "string", "The user's last name from Google. Hashed before it is stored on User Registered. Google may leave it out."),
  ], "Issued second by Fetch User Google Profile Route, after the profile is saved. The command works out for itself whether the user is new: it is dispatched to the user's own stream (keyed by their email), and an empty stream means a new user. New user: registers them and signs them in. Existing user: signs them in, with no registration. The route does not look anything up and does not read anything back."),
);

// --- Events
// The next free spot on the user's stream, after everything already there except this story's own events.
const userStreamNext = () =>
  1 + Math.max(...doc.nodes.filter((n) => n.type === "event" && n.id !== ids.evtSignedIn && n.streamId === doc.nodes.find((m) => m.id === "evt-user-registered").streamId).map((n) => n.timelineIndex));

const event = (id, name, fields, timelineIndex, notes) => ({
  ...base, type: "event", id, name, streamId: CONTEXT_STREAM, timelineIndex, payload: [], fields, notes,
});
doc.nodes.push(
  event(ids.evtStarted, "Google Sign-In Initiated", [
    f("google_sign_in_attempt_id", "uuid", "ID of this Google sign-in attempt."),
    f("return_to", "string", "Where to send the visitor afterwards."),
  ], 0),
  event(ids.evtGranted, "Google Consent Granted", [
    f("google_sign_in_attempt_id", "uuid", "ID of this Google sign-in attempt."),
  ], 1),
  event(ids.evtFetched, "Google Account Profile Saved", [
    f("google_account_id", "string", "Google's own stable ID for the account. A plain identifier, not hashed."),
    f("hashed_email", "string", "The user's email address. Stored hashed, not plain."),
    f("verified_email", "boolean", "True when Google has verified the email."),
    f("hashed_name", "string", "The user's full name. Stored hashed, not plain. Empty when Google did not give it."),
    f("hashed_given_name", "string", "The user's first name. Stored hashed, not plain. Empty when Google did not give it."),
    f("hashed_family_name", "string", "The user's last name. Stored hashed, not plain. Empty when Google did not give it."),
    f("hashed_picture", "string", "Link to the user's profile picture. Stored hashed, not plain."),
    f("locale", "string", "The user's preferred language, for example en."),
    f("hashed_hd", "string", "The user's Google Workspace domain. Stored hashed, not plain. Only present for Workspace accounts."),
  ], 0),
  event(ids.evtAttemptOk, "Google Account Sign-In Attempt Successful", [
    f("google_account_id", "string", "Google's own stable ID for the account the attempt got. The key of the Google account stream. A plain identifier, not hashed."),
    f("google_sign_in_attempt_id", "uuid", "ID of the sign-in attempt. Just a plain field here, not the stream key."),
  ], 2),
  event(ids.evtRefused, "Google Consent Refused", [
    f("google_sign_in_attempt_id", "uuid", "ID of the sign-in attempt."),
  ], 4),
  event(ids.evtRequestFailed, "Google Consent Request Failed", [
    f("google_sign_in_attempt_id", "uuid", "ID of the sign-in attempt."),
    f("error", "string", "Google's error value, for example server_error or temporarily_unavailable. Never access_denied: that is a refusal."),
  ], 5),
  // Joins the Google account's stream, keyed by the Google account ID, next to Google Account Profile Saved.
  event(ids.evtLinked, "Google Account Linked With User", [
    f("google_account_id", "string", "Google's own stable ID for the account. The key of the Google account stream. A plain identifier, not hashed."),
    f("user_id", "uuid", "The user the Google account was linked to."),
  ], 1, "Not in ApexBee yet. Only happens the first time a Google account signs in: it is linked to its user then."),
  {
    ...base, type: "event", id: ids.evtSignedIn, name: "User Signed In",
    streamId: doc.nodes.find((n) => n.id === "evt-user-registered").streamId,
    timelineIndex: userStreamNext(),
    payload: [],
    fields: [f("user_id", "uuid", "The user who signed in, new or existing.")],
    notes: "Not in ApexBee yet: today a returning user's Google sign-in is not recorded as an event.",
  },
);;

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
  { ...base, type: "bridge", faces: "internal", id: ids.ret, name: "Handle Google Consent Response Route", streamId: "lane-visitor",
    appRoute: true,
    fields: [
      { ...f("state", "string", "Value Google sent back: the sign-in attempt ID. Must match the state in the session. Passed to the command."), source: "url" },
      { ...f("code", "string", "The one-time authorization code Google sent back. Missing when the visitor refused."), source: "url" },
      { ...f("error", "string", "Google's error value (for example access_denied) when the visitor refused or Google hit a problem."), source: "url" },
      { ...f("google_sign_in_attempt_id", "uuid", "The attempt ID the Initiate route saved in the session. Compared with the state Google sent back."), source: "session" },
      { ...f("authorization_code", "string", "The code from the URL, saved into the session for Fetch User Google Profile Route to use."), source: "sessionSaved" },
    ],
    notes: "Where Google sends the visitor back, with a code on success or an error on refusal. Checks the state against the session, then issues Record Google Consent Response. A code redirects to Fetch User Google Profile Route, keeping the attempt ID and the code in the session (never in the URL). A refusal, or a missing or mismatched state, redirects to the Landing Page with a sign-in error." },
  { ...base, type: "bridge", faces: "external", id: ids.verify, name: "Fetch User Google Profile Route", streamId: "lane-visitor",
    appRoute: true, externalName: "Google's OAuth Token And UserInfo API",
    fields: [
      { ...f("google_sign_in_attempt_id", "uuid", "The attempt ID saved in the session by Initiate Google Sign-In Route."), source: "session" },
      { ...f("authorization_code", "string", "The one-time code saved in the session by Handle Google Consent Response Route. Removed from the session once used."), source: "session" },
      { ...f("client_id", "string", "ApexBee's Google app ID, read from configuration."), source: "config" },
      { ...f("client_secret", "string", "ApexBee's Google app secret, read from configuration. Never shown to the visitor."), source: "config" },
      { ...f("redirect_uri", "string", "The same return address used to start the sign-in, saved in the session by Initiate Google Sign-In Route. Google checks that it matches."), source: "session" },
      { ...f("grant_type", "string", "Always the fixed value authorization_code."), source: "config" },
      { ...f("access_token", "string", "Short-lived token from the token call. Used once to ask for the profile and never kept."), source: "externalApiResponse" },
      { ...f("id", "string", "Google's own stable ID for the account."), source: "externalApiResponse" },
      { ...f("email", "string", "The user's email address from Google's response."), source: "externalApiResponse" },
      { ...f("verified_email", "boolean", "True when Google has verified the email. The route fails the fetch when it is false."), source: "externalApiResponse" },
      { ...f("name", "string", "The user's full name from Google's response. Google may leave it out."), source: "externalApiResponse" },
      { ...f("given_name", "string", "The user's first name. Google may leave it out."), source: "externalApiResponse" },
      { ...f("family_name", "string", "The user's last name. Google may leave it out, for example for people with one name."), source: "externalApiResponse" },
      { ...f("picture", "string", "Link to the user's profile picture."), source: "externalApiResponse" },
      { ...f("locale", "string", "The user's preferred language, for example en."), source: "externalApiResponse" },
      { ...f("hd", "string", "The user's Google Workspace domain. Only sent for Workspace accounts."), source: "externalApiResponse" },
      { ...f("return_to", "string", "Where to send the visitor once signed in, saved in the session by Initiate Google Sign-In Route."), source: "session" },
      { ...f("user_id", "uuid", "The user's ID, worked out from their email, saved so the visitor is signed in."), source: "sessionSaved" },
    ],
    notes: "ApexBee's own route. Trades the code for the user's details with Google, then issues Record Google Account Sign-In, then Sign In User. Success: saves the user's ID in the session, signing the visitor in, and redirects to where they were going (the Landing Page). Failure (code rejected, Google unreachable, no email, email not verified): writes the failure to the app logs and redirects to the Landing Page with a sign-in error. The code is removed from the session once used, so a reload finds nothing to fetch with." },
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
  { ...external("ext-google-token-api", "Google's OAuth Token API", "api"), returnedFields: [
    f("access_token", "string", "Short-lived token for asking Google for the user's profile."),
    f("expires_in", "integer", "Seconds until the access token expires."),
    f("scope", "string", "The permissions the access token carries, space-separated."),
    f("token_type", "string", "Always Bearer."),
    f("id_token", "string", "A signed token holding the user's identity. Sent because the sign-in asks for openid."),
  ], notes: "POST https://oauth2.googleapis.com/token with a form body (application/x-www-form-urlencoded), not JSON. All five sent fields are required. A refresh_token is also returned, but only when the sign-in asks for offline access, which ApexBee does not." },
  { ...external("ext-google-userinfo-api", "Google's UserInfo API", "api"), returnedFields: [
    f("id", "string", "Google's own stable ID for the account."),
    f("email", "string", "The user's email address."),
    f("verified_email", "boolean", "True when Google has verified the email."),
    f("name", "string", "The user's full name. Google may leave it out."),
    f("given_name", "string", "The user's first name. Google may leave it out."),
    f("family_name", "string", "The user's last name. Google may leave it out."),
    f("picture", "string", "Link to the user's profile picture."),
    f("locale", "string", "The user's preferred language, for example en."),
    f("hd", "string", "The user's Google Workspace domain. Only sent for Workspace accounts."),
  ], notes: "GET https://www.googleapis.com/oauth2/v2/userinfo with the access token in an Authorization: Bearer header." },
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
  collects: ["id", "email", "verified_email", "name", "given_name", "family_name", "picture", "locale", "hd"],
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
edge("produces", ids.cmdResponse, ids.evtGranted);
edge("produces", ids.cmdResponse, ids.evtRefused);
edge("produces", ids.cmdResponse, ids.evtRequestFailed);
// Handle Google Consent Response Route: a code carries on, anything else ends at the landing page.
edge("redirectsTo", ids.ret, ids.verify);
edge("redirectsTo", ids.ret, ids.landing);
// Fetch User Google Profile Route calls Google itself, records the check and redirects by what it found.
edge("issues", ids.verify, ids.cmdFetch);
edge("issues", ids.verify, ids.cmdSignIn);
edge("produces", ids.cmdFetch, ids.evtFetched);
edge("produces", ids.cmdFetch, ids.evtLinked);
edge("produces", ids.cmdFetch, ids.evtAttemptOk);
edge("produces", ids.cmdSignIn, "evt-user-registered");
edge("produces", ids.cmdSignIn, ids.evtSignedIn);
edge("redirectsTo", ids.verify, ids.landing);
// --- Story
doc.stories.push({
  id: "story-google-auth",
  name: "Google Auth",
  description:
    "DRAFT sketch: a visitor clicks Sign In With Google, approves on Google's page, and Google sends them back with a one-time code; the response route records it (consent granted, refused, or the request failed) and redirects to a route that calls Google for the profile (fetched; a failure goes to the app logs, not the event log); a final route registers a new user or signs a returning one in and lands the visitor, and every failure lands on the same page with one error. Each route works out its own outcome and issues one command; nothing reads events back. Nothing after sign-in (trial, entitlement, device) belongs here. Target design for implementing Google authentication; today's code does all of this in one request.",
  steps: [
    { event: ids.evtStarted },
    { event: ids.evtGranted },
    { event: ids.evtFetched },
    { event: ids.evtAttemptOk },
    { event: "evt-user-registered" },
    { event: ids.evtLinked },
    { event: ids.evtSignedIn },
    { event: ids.evtRefused },
    { event: ids.evtRequestFailed },
  ],
});

for (const id of [ids.evtFetched, ids.evtLinked, ids.evtAttemptOk]) doc.nodes.find((n) => n.id === id).streamId = ids.streamAccount;

// --- Stream tags: which stream each command writes to and each event lives in.
const ATTEMPT = "Google Sign-In Attempt";
const tags = new Map([
  ...[ids.cmdStarted, ids.cmdResponse, ids.evtStarted, ids.evtGranted, ids.evtRefused, ids.evtRequestFailed].map((id) => [id, ATTEMPT]),
  ...[ids.cmdFetch, ids.evtFetched, ids.evtLinked, ids.evtAttemptOk].map((id) => [id, "Google Account"]),
  ...[ids.cmdSignIn, ids.evtSignedIn, "evt-user-registered"].map((id) => [id, "User"]),
]);
for (const n of doc.nodes) if (tags.has(n.id)) n.streamTag = tags.get(n.id);

writeFileSync(path, `${JSON.stringify(doc, null, 2)}\n`);
console.log("Google Auth sketched");
