// A rough sketch of Google authentication as events (the target design, not today's single-request code).
// Visitor signs in with Google -> the response is recorded (consent granted, refused, or the request failed) -> the verify route
// fetches the user's details from Google's API (a failure goes to the app logs) -> an account resolver registers a new user or signs a
// returning one in. Starting a trial or registering a device is not part of this workflow. Each decision is one command with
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
  table: "data-table-google-accounts",
  tableLink: "data-table-google-account-links",
  cmdSave: "cmd-save-google-account-profile",
  cmdLink: "cmd-link-google-account-with-user",
  cmdRegister: "cmd-register-user",
  routeRegister: "bridge-register-google-user-route",
  routeSignIn: "bridge-sign-in-google-user-route",
  cmdFetch: "cmd-record-google-account-sign-in",
  evtAttemptOk: "evt-google-account-sign-in-attempt-successful",
  streamAccount: "stream-google-account",
  cmdSignIn: "cmd-sign-in-user",
  cmdSignInReg: "cmd-register-sign-in-user",
  cmdFetchReg: "cmd-register-record-google-account-sign-in",
  evtSignedInReg: "evt-register-user-signed-in",
  evtAttemptOkReg: "evt-register-google-account-sign-in-attempt-successful",
  evtGranted: "evt-google-consent-granted",
  evtFetched: "evt-google-account-profile-saved",
  evtRefused: "evt-google-consent-refused",
  evtRequestFailed: "evt-google-consent-request-failed",
  evtSignedIn: "evt-user-signed-in",
  evtLinked: "evt-google-account-linked-with-user",
};

// User Registered holds the user's personal values encrypted, not hashed: each is encrypted with Cloak using the
// user's own privacy key, so it can be decrypted and shown again, and is lost for good once the key is deleted.
{
  const reg = doc.nodes.find((n) => n.id === "evt-user-registered");
  const personal = [["email", "Email address"], ["first_name", "First name"], ["last_name", "Last name"]];
  for (const [name, text] of personal) {
    const field = reg.fields.find((x) => x.name === `hashed_${name}` || x.name === `encrypted_${name}`);
    const description = `${text} of the person who registered. Stored encrypted with the user's privacy key (Cloak), not plain.${name === "email" ? "" : " Empty when Google did not give it."}`;
    if (field) Object.assign(field, { name: `encrypted_${name}`, description });
    else reg.fields.push({ name: `encrypted_${name}`, type: "string", description });
  }
  reg.notes = "Standalone for now. The personal values are stored encrypted with the user's privacy key, not plain. Not wired to a command yet.";
}

// User Registered is a fact about the user, so it lives in the user's stream (the key is the user ID).
doc.nodes.find((n) => n.id === "evt-user-registered").streamId = "stream-user";

if (!doc.streams.some((x) => x.id === CONTEXT_STREAM)) {
  const order = Math.max(...doc.streams.map((x) => x.order ?? 0)) + 1;
  doc.streams.push({ id: CONTEXT_STREAM, name: "customer signs in with google", band: "events", order, streamPattern: "google-sign-in-{googleSignInId}" });
}

if (!doc.streams.some((x) => x.id === ids.streamAccount)) {
  const order = Math.max(...doc.streams.map((x) => x.order ?? 0)) + 1;
  doc.streams.push({ id: ids.streamAccount, name: "google user account", band: "events", order, streamPattern: "google-user-account-{googleUserAccountId}" });
}

{
  const account = doc.streams.find((x) => x.id === ids.streamAccount);
  account.name = "google user account";
  account.streamPattern = "google-user-account-{googleUserAccountId}";
}

// Every stream in this workflow sits in one context: a visitor wanting access to the app.
for (const id of [CONTEXT_STREAM, "stream-user", ids.streamAccount]) doc.streams.find((x) => x.id === id).context = "visitor wants access to the app";

// Start clean so re-running changes nothing.
const old = new Set(
  doc.nodes.filter((n) => n.contextId === SLICE).map((n) => n.id),
);
doc.nodes = doc.nodes.filter((n) => !old.has(n.id));
doc.edges = doc.edges.filter((e) => !old.has(e.from) && !old.has(e.to) && !e.id.startsWith("gob-"));
doc.workflows = doc.workflows.filter((s) => s.id !== "workflow-google-onboarding" && s.id !== "workflow-google-auth");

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
  command(ids.cmdSave, "Save Google Account Profile", [{ label: "Saved", produces: [ids.evtFetched] }], [
    f("google_user_account_id", "string", "The Google user account ID: Google's own stable ID for the person's Google account. The key of the Google user account stream."),
    f("encrypted_email", "encrypted", "The user's email address, already encrypted with the Google user account's privacy key by the Personal Information Encryption Service. Required."),
    f("verified_email", "boolean", "True when Google has verified the email."),
    f("encrypted_name", "encrypted", "The user's full name, already encrypted with the Google user account's privacy key by the Personal Information Encryption Service. Google may leave it out; when it is not sent the field stays empty."),
    f("encrypted_given_name", "encrypted", "The user's first name, already encrypted with the Google user account's privacy key by the Personal Information Encryption Service. Google may leave it out; when it is not sent the field stays empty."),
    f("encrypted_family_name", "encrypted", "The user's last name, already encrypted with the Google user account's privacy key by the Personal Information Encryption Service. Google may leave it out; when it is not sent the field stays empty."),
    f("encrypted_picture", "encrypted", "Link to the user's profile picture, already encrypted with the Google user account's privacy key by the Personal Information Encryption Service. Google may leave it out; when it is not sent the field stays empty."),
    f("locale", "string", "The user's preferred language, for example en."),
    f("encrypted_hd", "encrypted", "The user's Google Workspace domain, already encrypted with the Google user account's privacy key by the Personal Information Encryption Service. Only sent for Workspace accounts; when it is not sent the field stays empty."),
  ], "Issued first by Register Google User Route, for a new user. It is dispatched to the Google user account's own stream (keyed by the Google user account ID) and saves the profile Google handed over. The personal values arrive already encrypted: the command checks each is non-empty and in the Personal Information Personal Information Encryption Service's format, and never sees the plain value. It has no error outcome: the route only runs for a new user."),
  command(ids.cmdRegister, "Register User", [{ label: "Registered", produces: ["evt-user-registered"] }], [
    f("user_id", "uuid", "The new user's ID. A fresh ID generated by Register Google User Route; nothing is worked out from the email."),
    f("encrypted_email", "encrypted", "The user's email address from Google, already encrypted with the user's privacy key by the Personal Information Encryption Service."),
    f("encrypted_first_name", "encrypted", "The user's first name from Google (its given_name), already encrypted with the user's privacy key by the Personal Information Encryption Service. Google may leave it out; when it is not sent the field stays empty."),
    f("encrypted_last_name", "encrypted", "The user's last name from Google (its family_name), already encrypted with the user's privacy key by the Personal Information Encryption Service. Google may leave it out; when it is not sent the field stays empty."),
  ], "Issued second by Register Google User Route, after the profile is saved. It is dispatched to the user's own stream (keyed by the user ID) and registers the user. The personal values arrive already encrypted, in fields of type encrypted (either empty or encrypted text), and are never seen in plain. It has no error outcome: the route only runs for a new user. It runs before the link, so the user exists when the Google account is linked to them."),
  command(ids.cmdLink, "Link Google Account With User", [{ label: "Linked", produces: [ids.evtLinked] }], [
    f("google_user_account_id", "string", "The Google user account ID: Google's own stable ID for the person's Google account. The key of the Google user account stream."),
    f("user_id", "uuid", "The user the Google account is linked to. Already registered by Register User."),
  ], "Issued third by Register Google User Route, once the user is registered. It is dispatched to the Google user account's own stream and links the account with the user."),
  command(ids.cmdFetch, "Record Google Account Sign-In", [{ label: "Successful", produces: [ids.evtAttemptOk] }], [
    f("google_sign_in_attempt_id", "uuid", "The sign-in attempt this came from. Carried as a plain field on Google Account Sign-In Attempt Successful."),
    f("google_user_account_id", "string", "The Google user account ID: Google's own stable ID for the person's Google account. The key of the Google user account stream."),
  ], "Issued second by Sign In Google User Route, after Sign In User, for an existing user. Register Google User Route has its own copy of this command. It is dispatched to the Google user account's own stream and records that the sign-in attempt got this Google account."),
  command(ids.cmdSignIn, "Sign In User", [{ label: "Signed in", produces: [ids.evtSignedIn] }], [
    f("user_id", "uuid", "The user to sign in."),
  ], "Issued first by Sign In Google User Route, for an existing user. Register Google User Route has its own copy of this command. It only records that the user signed in; keeping them signed in is the route's job, by saving the user ID in the session."),
  command(ids.cmdFetchReg, "Record Google Account Sign-In", [{ label: "Successful", produces: [ids.evtAttemptOkReg] }], [
    f("google_sign_in_attempt_id", "uuid", "The sign-in attempt this came from. Carried as a plain field on Google Account Sign-In Attempt Successful."),
    f("google_user_account_id", "string", "The Google user account ID: Google's own stable ID for the person's Google account. The key of the Google user account stream."),
  ], "Issued last by Register Google User Route, after Sign In User, for a new user. This is Register's own copy; Sign In Google User Route has its own. It is dispatched to the Google user account's own stream and records that the sign-in attempt got this Google account."),
  command(ids.cmdSignInReg, "Sign In User", [{ label: "Signed in", produces: [ids.evtSignedInReg] }], [
    f("user_id", "uuid", "The user to sign in."),
  ], "Issued fourth by Register Google User Route, once the user is registered and linked. This is Register's own copy; Sign In Google User Route has its own. It only records that the user signed in; keeping them signed in is the route's job, by saving the user ID in the session.")
);

// --- Events
// The next free spot on the user's stream, after everything already there except this workflow's own events.
const userStreamNext = () =>
  1 + Math.max(...doc.nodes.filter((n) => n.type === "event" && n.id !== ids.evtSignedIn && n.id !== ids.evtSignedInReg && n.streamId === doc.nodes.find((m) => m.id === "evt-user-registered").streamId).map((n) => n.timelineIndex));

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
    f("google_user_account_id", "string", "The Google user account ID: Google's own stable ID for the person's Google account. A plain identifier, not encrypted."),
    f("encrypted_email", "string", "The user's email address. Stored encrypted with the Google user's privacy key (Cloak), not plain."),
    f("verified_email", "boolean", "True when Google has verified the email."),
    f("encrypted_name", "string", "The user's full name. Stored encrypted with the Google user's privacy key (Cloak), not plain. Empty when Google did not give it."),
    f("encrypted_given_name", "string", "The user's first name. Stored encrypted with the Google user's privacy key (Cloak), not plain. Empty when Google did not give it."),
    f("encrypted_family_name", "string", "The user's last name. Stored encrypted with the Google user's privacy key (Cloak), not plain. Empty when Google did not give it."),
    f("encrypted_picture", "string", "Link to the user's profile picture. Stored encrypted with the Google user's privacy key (Cloak), not plain."),
    f("locale", "string", "The user's preferred language, for example en."),
    f("encrypted_hd", "string", "The user's Google Workspace domain. Stored encrypted with the Google user's privacy key (Cloak), not plain. Only present for Workspace accounts."),
  ], 0),
  event(ids.evtAttemptOk, "Google Account Sign-In Attempt Successful", [
    f("google_user_account_id", "string", "The Google user account ID the attempt got: Google's own stable ID for the person's Google account. The key of the Google user account stream. A plain identifier, not encrypted."),
    f("google_sign_in_attempt_id", "uuid", "ID of the sign-in attempt. Just a plain field here, not the stream key."),
  ], 2),
  event(ids.evtRefused, "Google Consent Refused", [
    f("google_sign_in_attempt_id", "uuid", "ID of the sign-in attempt."),
  ], 4),
  event(ids.evtRequestFailed, "Google Consent Request Failed", [
    f("google_sign_in_attempt_id", "uuid", "ID of the sign-in attempt."),
    f("error", "string", "Google's error value, for example server_error or temporarily_unavailable. Never access_denied: that is a refusal."),
  ], 5),
  // Joins the Google account's stream, keyed by the Google user account ID, next to Google Account Profile Saved.
  event(ids.evtLinked, "Google Account Linked With User", [
    f("google_user_account_id", "string", "The Google user account ID: Google's own stable ID for the person's Google account. The key of the Google user account stream. A plain identifier, not encrypted."),
    f("user_id", "uuid", "The user the Google account was linked to."),
  ], 1, "Not in ApexBee yet. Only happens the first time a Google account signs in: it is linked to its user then."),
  event(ids.evtAttemptOkReg, "Google Account Sign-In Attempt Successful", [
    f("google_user_account_id", "string", "The Google user account ID the attempt got: Google's own stable ID for the person's Google account. The key of the Google user account stream. A plain identifier, not encrypted."),
    f("google_sign_in_attempt_id", "uuid", "ID of the sign-in attempt. Just a plain field here, not the stream key."),
  ], 3, "Register Google User Route's own copy, for a new user's sign-in."),
  {
    ...base, type: "event", id: ids.evtSignedInReg, name: "User Signed In",
    streamId: doc.nodes.find((n) => n.id === "evt-user-registered").streamId,
    timelineIndex: userStreamNext() + 1,
    payload: [],
    fields: [f("user_id", "uuid", "The user who signed in, new or existing.")],
    notes: "Register Google User Route's own copy, for a new user's sign-in.",
  },
  {
    ...base, type: "event", id: ids.evtSignedIn, name: "User Signed In",
    streamId: doc.nodes.find((n) => n.id === "evt-user-registered").streamId,
    timelineIndex: userStreamNext(),
    payload: [],
    fields: [f("user_id", "uuid", "The user who signed in, new or existing.")],
    notes: "Not in ApexBee yet: today a returning user's Google sign-in is not recorded as an event.",
  },
);;

const sessionKeyDefs = [
      { name: "google_sign_in_attempt_id", type: "uuid", description: "The ID of the sign-in attempt in progress. Google sends it back as state, and it is compared with this." },
      { name: "return_to", type: "string", description: "Where to send the visitor once signed in. Only a path on this site is ever kept." },
      { name: "redirect_uri", type: "string", description: "The return address used to start the sign-in, so the code exchange uses exactly the same one." },
      { name: "authorization_code", type: "string", description: "The one-time code Google sent back. Removed from the session once used." },
      { name: "google_profile", type: "map", description: "The profile Google handed over, kept until the register route has taken it, and then removed. The session cookie is signed but not encrypted, so these personal values are readable by the visitor's browser.",
        children: [
          { name: "google_user_account_id", type: "string", description: "Google's own stable ID for the person's Google account." },
          { name: "email", type: "string", description: "The email address." },
          { name: "verified_email", type: "boolean", description: "True when Google has verified the email." },
          { name: "name", type: "string", description: "The full name. Google may leave it out." },
          { name: "given_name", type: "string", description: "The first name. Google may leave it out." },
          { name: "family_name", type: "string", description: "The last name. Google may leave it out." },
          { name: "picture", type: "string", description: "Link to the profile picture." },
          { name: "locale", type: "string", description: "The preferred language, for example en." },
          { name: "hd", type: "string", description: "The Google Workspace domain. Only for Workspace accounts." },
        ] },
      { name: "user_id", type: "uuid", description: "The signed-in user's ID. Saving it here is what signs the visitor in." }
];
const sessionCards = [
  { id: "ext-session-initiate", route: ids.route, keys: ["google_sign_in_attempt_id", "return_to", "redirect_uri"], writes: ["google_sign_in_attempt_id", "return_to", "redirect_uri"], reads: [] },
  { id: "ext-session-return", route: ids.ret, keys: ["google_sign_in_attempt_id", "authorization_code"], writes: ["authorization_code"], reads: ["google_sign_in_attempt_id"] },
  { id: "ext-session-fetch", route: ids.verify, keys: ["authorization_code", "redirect_uri", "google_profile"], writes: ["google_profile"], reads: ["authorization_code", "redirect_uri"] },
  { id: "ext-session-register", route: ids.routeRegister, keys: ["google_sign_in_attempt_id", "google_profile", "return_to", "user_id"], writes: ["user_id"], reads: ["google_sign_in_attempt_id", "google_user_account_id", "email", "verified_email", "name", "given_name", "family_name", "picture", "locale", "hd", "return_to"] },
  { id: "ext-session-sign-in", route: ids.routeSignIn, keys: ["google_sign_in_attempt_id", "google_profile", "return_to", "user_id"], writes: ["user_id"], reads: ["google_sign_in_attempt_id", "google_user_account_id", "return_to"] },
];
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
      { ...f("state", "auto_generated_uuid", "Random value made by this route. It is the ID of the new sign-in attempt, sent to Google as state and recorded in the Initiated event."), source: "generated" },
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
  { ...base, type: "bridge", faces: "internal", id: ids.ret, name: "Handle Google Consent Response Route", streamId: "lane-visitor",
    appRoute: true,
    fields: [
      { ...f("state", "string", "Value Google sent back: the sign-in attempt ID. Must match the state in the session. Passed to the command."), source: "url" },
      { ...f("code", "string", "The one-time authorization code Google sent back. Missing when the visitor refused."), source: "url" },
      { ...f("error", "string", "Google's error value (for example access_denied) when the visitor refused or Google hit a problem."), source: "url" },
      { ...f("google_sign_in_attempt_id", "uuid", "The attempt ID the Initiate route saved in the session. Compared with the state Google sent back."), source: "internalServiceResponse" },
    ],
    notes: "Where Google sends the visitor back, with a code on success or an error on refusal. Checks the state against the session, then issues Record Google Consent Response. A code redirects to Fetch User Google Profile Route, keeping the attempt ID and the code in the session (never in the URL). A refusal, or a missing or mismatched state, redirects to the Landing Page with a sign-in error." },
  { ...base, type: "bridge", faces: "external", id: ids.verify, name: "Fetch User Google Profile Route", streamId: "lane-visitor",
    appRoute: true, externalName: "Google's OAuth Token And UserInfo API", observes: [ids.table],
    fields: [
      { ...f("authorization_code", "string", "The one-time code saved in the session by Handle Google Consent Response Route. Removed from the session once used."), source: "internalServiceResponse" },
      { ...f("client_id", "string", "ApexBee's Google app ID, read from configuration."), source: "config" },
      { ...f("client_secret", "string", "ApexBee's Google app secret, read from configuration. Never shown to the visitor."), source: "config" },
      { ...f("redirect_uri", "string", "The same return address used to start the sign-in, saved in the session by Initiate Google Sign-In Route. Google checks that it matches."), source: "internalServiceResponse" },
      { ...f("grant_type", "string", "Always the fixed value authorization_code."), source: "config" },
      { ...f("access_token", "string", "Short-lived token from the token call. Used once to ask for the profile and never kept."), source: "externalApiResponse" },
      { ...f("id", "string", "The Google user account ID: Google's own stable ID for the person's Google account."), source: "externalApiResponse" },
      { ...f("email", "string", "The user's email address from Google's response."), source: "externalApiResponse" },
      { ...f("verified_email", "boolean", "True when Google has verified the email. The route fails the fetch when it is false."), source: "externalApiResponse" },
      { ...f("name", "string", "The user's full name from Google's response. Google may leave it out."), source: "externalApiResponse" },
      { ...f("given_name", "string", "The user's first name. Google may leave it out."), source: "externalApiResponse" },
      { ...f("family_name", "string", "The user's last name. Google may leave it out, for example for people with one name."), source: "externalApiResponse" },
      { ...f("picture", "string", "Link to the user's profile picture."), source: "externalApiResponse" },
      { ...f("locale", "string", "The user's preferred language, for example en."), source: "externalApiResponse" },
      { ...f("hd", "string", "The user's Google Workspace domain. Only sent for Workspace accounts."), source: "externalApiResponse" },
      { ...f("google_user_account_id", "string", "The Google user account ID, looked up here. If a row exists the person is an existing user; if not, a new one."), source: "dataTable" },
    ],
    notes: "ApexBee's own route. Trades the code for the user's details with Google. It issues no command: it keeps the details in the session and redirects. It looks the Google user account ID up in the Is This Google Account Already Registered? table, only to tell whether the person is new or existing; it does not read a user ID and keeps none. A new user goes to Register Google User Route, which then redirects to Sign In Google User Route. An existing user goes straight to Sign In Google User Route. Failure (code rejected, Google unreachable, no email, email not verified): writes the failure to the app logs and redirects to the Landing Page with a sign-in error. The code is removed from the session once used, so a reload finds nothing to fetch with. The details sit in the session cookie, which is signed but not encrypted." },
  { ...base, type: "bridge", faces: "internal", id: ids.routeRegister, name: "Register Google User Route", streamId: "lane-visitor",
    appRoute: true,
    fields: [
      { ...f("google_user_account_id", "string", "The Google user account ID: Google's own stable ID for the person's Google account, saved by Fetch User Google Profile Route."), source: "internalServiceResponse" },
      { ...f("email", "string", "The user's email address, saved by Fetch User Google Profile Route."), source: "internalServiceResponse" },
      { ...f("verified_email", "boolean", "True when Google has verified the email, saved by Fetch User Google Profile Route."), source: "internalServiceResponse" },
      { ...f("name", "string", "The user's full name, saved by Fetch User Google Profile Route."), source: "internalServiceResponse" },
      { ...f("given_name", "string", "The user's first name, saved by Fetch User Google Profile Route."), source: "internalServiceResponse" },
      { ...f("family_name", "string", "The user's last name, saved by Fetch User Google Profile Route."), source: "internalServiceResponse" },
      { ...f("picture", "string", "Link to the user's profile picture, saved by Fetch User Google Profile Route."), source: "internalServiceResponse" },
      { ...f("locale", "string", "The user's preferred language, saved by Fetch User Google Profile Route."), source: "internalServiceResponse" },
      { ...f("hd", "string", "The user's Google Workspace domain, saved by Fetch User Google Profile Route."), source: "internalServiceResponse" },
      { ...f("google_sign_in_attempt_id", "uuid", "The attempt ID saved in the session by Initiate Google Sign-In Route. Record Google Account Sign-In carries it."), source: "internalServiceResponse" },
      { ...f("return_to", "string", "Where to send the visitor once signed in, saved in the session by Initiate Google Sign-In Route. The Landing Page when there is none."), source: "internalServiceResponse" },
      { ...f("user_id", "uuid", "The new user's ID, generated here. It is also the subject of the user's privacy key."), source: "generated" },
      { ...f("google_account_encrypted_values", "map", "What the first call returned: the Google user account's personal information, each value encrypted with the Google user account's privacy key. An entry Google did not give is not in the map. Save Google Account Profile takes these, each as its encrypted_ field."), source: "internalServiceResponse",
        children: [
          { name: "email", type: "encrypted", required: true, description: "The email address." },
          { name: "name", type: "encrypted", description: "The full name. Not in the map when Google gave none." },
          { name: "given_name", type: "encrypted", description: "The first name. Not in the map when Google gave none." },
          { name: "family_name", type: "encrypted", description: "The last name. Not in the map when Google gave none." },
          { name: "picture", type: "encrypted", description: "The link to the profile picture. Not in the map when Google gave none." },
          { name: "hd", type: "encrypted", description: "The Workspace domain. Only for Workspace accounts." },
        ] },
      { ...f("user_encrypted_values", "map", "What the second call returned: the user's personal information, each value encrypted with the user's own privacy key. An entry Google did not give is not in the map. Register User takes these, each as its encrypted_ field."), source: "internalServiceResponse",
        children: [
          { name: "email", type: "encrypted", required: true, description: "The email address." },
          { name: "given_name", type: "encrypted", description: "The first name, which Register User takes as encrypted_first_name. Not in the map when Google gave none." },
          { name: "family_name", type: "encrypted", description: "The last name, which Register User takes as encrypted_last_name. Not in the map when Google gave none." },
        ] },
    ],
    notes: "ApexBee's own route. Only reached for a new user. It generates the new user's ID itself and has every personal value encrypted by the Personal Information Encryption Service in two calls, one with the Google user account ID as the subject and one with the user ID, before any command runs. Each call's encrypted_values are kept as one field, Google account encrypted values and user encrypted values, with an entry for every value. The commands only ever get encrypted values. Then it issues five commands in order: Save Google Account Profile, Register User, Link Google Account With User, then its own copies of Sign In User and Record Google Account Sign-In (the Sign In Google User Route has its own), and saves the user ID in the session by its own write, not shared with the Sign In route. It then saves the user's ID in the session, signing the visitor in, and redirects to where they were going (the Landing Page) with a success flash. It has no error outcome." },
  { ...base, type: "bridge", faces: "internal", id: ids.routeSignIn, name: "Sign In Google User Route", streamId: "lane-visitor",
    appRoute: true,
    fields: [
      { ...f("google_sign_in_attempt_id", "uuid", "The attempt ID saved in the session by Initiate Google Sign-In Route."), source: "internalServiceResponse" },
      { ...f("google_user_account_id", "string", "The Google user account ID: Google's own stable ID for the person's Google account, saved by Fetch User Google Profile Route."), source: "internalServiceResponse" },
      { ...f("user_id", "uuid", "The user this Google user account ID is linked to, read from the Which User Does This Google Account Belong To table. It is what the route signs in."), source: "dataTable" },
      { ...f("return_to", "string", "Where to send the visitor once signed in, saved in the session by Initiate Google Sign-In Route."), source: "internalServiceResponse" },
    ],
    notes: "ApexBee's own route. Only reached by an existing user, straight from Fetch User Google Profile Route (a new user is signed in by Register Google User Route). Reads the user ID from the Which User Does This Google Account Belong To table by the Google user account ID, then issues two commands in order: Sign In User, then Record Google Account Sign-In, with its own copies of those commands and its own session write. Success: saves the user's ID in the session, signing the visitor in, and redirects to where they were going (the Landing Page) with a success flash. Failure: writes the failure to the app logs and redirects to the Landing Page with a sign-in error." },
);

doc.nodes.push({
  ...base, type: "screen", id: ids.landing, name: "Landing Page", streamId: "lane-visitor", actor: "Visitor", bindings: [],
  notes: "Where the flow starts and ends. It holds the Sign In With Google button. The visitor comes back here signed in, or sees one sign-in error message whichever step failed. It does not issue a command.",
});

// --- Data table: which Google accounts are known
doc.nodes.push({
  ...base, type: "dataTable", id: ids.table, name: "Is This Google Account Already Registered?", streamId: "lane-writes",
  fields: [
    tableField("google_user_account_id", "string", ids.evtLinked),
  ],
  fedBy: [ids.evtLinked],
  notes: "One row per Google account that has been linked to a user: just the Google user account ID, from Google Account Linked With User, the only event that fills it. Fetch User Google Profile Route looks the Google user account ID up in it to tell a new person from an existing one. Open point: a table is filled after the events, so the row might not be there yet when Sign In Google User Route runs right after Register Google User Route.",
});

// --- Data table: the user each Google account is linked to. One table per interface: this one is only for Sign In Google User Route.
doc.nodes.push({
  ...base, type: "dataTable", id: ids.tableLink, name: "Which User Does This Google Account Belong To?", streamId: "lane-writes",
  fields: [
    tableField("google_user_account_id", "string", ids.evtLinked),
    tableField("user_id", "uuid", ids.evtLinked),
  ],
  fedBy: [ids.evtLinked],
  notes: "One row per Google account linked to a user: the Google user account ID and the user ID, both from Google Account Linked With User, the only event that fills it. Sign In Google User Route reads the user ID from it by the Google user account ID. It is kept apart from Is This Google Account Already Registered? because each table serves one interface. Open point: a table is filled after the events, so the row might not be there yet when Sign In Google User Route runs right after Register Google User Route.",
});

// --- Outside entities (internal bridges face none)
const external = (id, name, kind) => ({ ...base, type: "external", id, name, kind, streamId: EXTERNAL_LANE });
doc.nodes.push(
  external("ext-google-sign-in-button", "Visitor", "person"),
  external("ext-google-consent-screen", "Visitor", "person"),
  { ...external("ext-personal-information-encryption-service", "Personal Information Encryption Service", "internalService"),
    sentShape: [
      { name: "subject_id", type: "string", required: true, description: "The person the values belong to: the unique ID of the user or of the Google user account. It picks the privacy key, which is created the first time the person is seen." },
      { name: "values", type: "map", required: true, description: "The personal information to encrypt: a map of keys to plain values, such as email, name, address or picture. Entries with nothing to encrypt are left out." },
    ],
    receivedShapes: [
      { label: "Encrypted", fields: [
        { name: "encrypted_values", type: "map", required: true, description: "The same keys that were sent, each with its value encrypted with the subject's privacy key, as text. An entry with nothing to encrypt in it (no value, or only blanks) is not in the map." },
      ] },
    ],
    notes: "One operation of the Privacy Vault, an internal service every interface may use. It takes the general shape only, a subject ID and a map of keys to personal values, and returns the same keys with encrypted values. What the personal information is (email, name, address, picture and so on) is up to the caller. One call covers one subject, so a caller with values for two subjects, such as a user and a Google user account, calls it twice. The subject ID is never in the map: it is the key, not a value to encrypt. The key lives in the vault's key table, which is not event sourced and is not drawn on the model." },
  { ...external("ext-personal-information-decryption-service", "Personal Information Decryption Service", "internalService"),
    sentShape: [
      { name: "subject_id", type: "string", required: true, description: "The person the values belong to: the unique ID of the user or of the Google user account." },
      { name: "encrypted_values", type: "map", required: true, description: "A map of keys to encrypted values, as the Personal Information Encryption Service returned them." },
    ],
    receivedShapes: [
      { label: "Decrypted", fields: [
        { name: "values", type: "map", required: true, description: "The same keys, each with its plain value." },
      ] },
    ],
    notes: "Another operation of the Privacy Vault. It takes what the Personal Information Encryption Service returns, with the keys unchanged, and returns the plain values under the same keys. Always called from an interface, which includes automations. Not used by any interface yet." },
  { ...external("ext-person-deletion-service", "Person Deletion Service", "internalService"),
    sentShape: [
      { name: "subject_id", type: "string", required: true, description: "The person to delete: the unique ID of the user or of the Google user account." },
    ],
    notes: "A third operation of the Privacy Vault. Given a subject ID, it deletes that person's privacy key, so everything encrypted with it stays in the events but can never be read again. It returns nothing. Always called from an interface. Not used by any interface yet." },
  ...sessionCards.map(({ id, keys }) => ({ ...external(id, "Current Browser Session", "internalService"),
    sessionKeys: sessionKeyDefs.filter((k) => keys.includes(k.name)),
    notes: "This interface's own copy of the visitor's session: a signed cookie that lives in their browser and travels with every request. It lists only the keys this interface saves or reads." })),
  { ...external("ext-google-token-api", "Google's OAuth Token API", "api"), returnedFields: [
    f("access_token", "string", "Short-lived token for asking Google for the user's profile."),
    f("expires_in", "integer", "Seconds until the access token expires."),
    f("scope", "string", "The permissions the access token carries, space-separated."),
    f("token_type", "string", "Always Bearer."),
    f("id_token", "string", "A signed token holding the user's identity. Sent because the sign-in asks for openid."),
  ], notes: "POST https://oauth2.googleapis.com/token with a form body (application/x-www-form-urlencoded), not JSON. All five sent fields are required. A refresh_token is also returned, but only when the sign-in asks for offline access, which ApexBee does not." },
  { ...external("ext-google-userinfo-api", "Google's UserInfo API", "api"), returnedFields: [
    f("id", "string", "The Google user account ID: Google's own stable ID for the person's Google account."),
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
edge("exchangesWith", ids.routeRegister, "ext-personal-information-encryption-service", {
  presents: ["google_user_account_id", "user_id", "email", "name", "given_name", "family_name", "picture", "hd"],
  shownAs: {
    google_user_account_id: { name: "subject_id", type: "string", description: "First call: the Google user account ID, the subject for the Google user account's values (email, name, given name, family name, picture, Workspace domain)." },
    user_id: { name: "subject_id", type: "string", description: "Second call: the new user's ID, the subject for the user's values (email, first name, last name). Never one of the values." },
  },
  collects: ["google_account_encrypted_values", "user_encrypted_values"],
});
for (const c of sessionCards) edge("exchangesWith", c.route, c.id, { ...(c.reads.length ? { collects: c.reads } : {}), ...(c.writes.length ? { writes: c.writes } : {}) });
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
// Fetch User Google Profile Route calls Google, issues nothing, and redirects by whether the user is new.
edge("updates", ids.evtLinked, ids.table);
edge("updates", ids.evtLinked, ids.tableLink);
edge("observes", ids.table, ids.verify);
edge("observes", ids.tableLink, ids.routeSignIn);
edge("redirectsTo", ids.verify, ids.routeRegister);
edge("redirectsTo", ids.verify, ids.routeSignIn);
edge("redirectsTo", ids.verify, ids.landing);
edge("issues", ids.routeRegister, ids.cmdSave);
edge("issues", ids.routeRegister, ids.cmdRegister);
edge("issues", ids.routeRegister, ids.cmdLink);
edge("produces", ids.cmdSave, ids.evtFetched);
edge("produces", ids.cmdRegister, "evt-user-registered");
edge("produces", ids.cmdLink, ids.evtLinked);
edge("issues", ids.routeRegister, ids.cmdSignInReg);
edge("issues", ids.routeRegister, ids.cmdFetchReg);
edge("produces", ids.cmdFetchReg, ids.evtAttemptOkReg);
edge("produces", ids.cmdSignInReg, ids.evtSignedInReg);
edge("redirectsTo", ids.routeRegister, ids.landing);
edge("issues", ids.routeSignIn, ids.cmdSignIn);
edge("issues", ids.routeSignIn, ids.cmdFetch);
edge("produces", ids.cmdFetch, ids.evtAttemptOk);
edge("produces", ids.cmdSignIn, ids.evtSignedIn);
edge("redirectsTo", ids.routeSignIn, ids.landing);
// --- Workflow
doc.workflows.push({
  id: "workflow-google-auth",
  name: "Google Auth",
  description:
    "DRAFT sketch: a visitor clicks Sign In With Google, approves on Google's page, and Google sends them back with a one-time code; the response route records it (consent granted, refused, or the request failed) and redirects to a route that calls Google for the profile (a failure goes to the app logs, not the event log); that route issues no command; it sends a new user to a register route (save the Google account's profile, register the user, link them) and then on to a sign-in route, and sends an existing user straight to the sign-in route (sign the user in, record the attempt as successful), before landing the visitor. Every failure lands on the same page with one error. Nothing after sign-in (trial, entitlement, device) belongs here. Target design for implementing Google authentication; today's code does all of this in one request.",
  steps: [
    { event: ids.evtStarted },
    { event: ids.evtGranted },
    { event: ids.evtFetched },
    { event: "evt-user-registered" },
    { event: ids.evtLinked },
    { event: ids.evtSignedInReg },
    { event: ids.evtAttemptOkReg },
    { event: ids.evtSignedIn },
    { event: ids.evtAttemptOk },
    { event: ids.evtRefused },
    { event: ids.evtRequestFailed },
  ],
});

for (const id of [ids.evtFetched, ids.evtLinked, ids.evtAttemptOk, ids.evtAttemptOkReg]) doc.nodes.find((n) => n.id === id).streamId = ids.streamAccount;

// --- Stream tags: which stream each command writes to and each event lives in.
const ATTEMPT = "Google Sign-In Attempt";
const tags = new Map([
  ...[ids.cmdStarted, ids.cmdResponse, ids.evtStarted, ids.evtGranted, ids.evtRefused, ids.evtRequestFailed].map((id) => [id, ATTEMPT]),
  ...[ids.cmdSave, ids.cmdLink, ids.cmdFetch, ids.cmdFetchReg, ids.evtFetched, ids.evtLinked, ids.evtAttemptOk, ids.evtAttemptOkReg].map((id) => [id, "Google User Account"]),
  ...[ids.cmdRegister, ids.cmdSignIn, ids.cmdSignInReg, ids.evtSignedIn, ids.evtSignedInReg, "evt-user-registered"].map((id) => [id, "User"]),
]);
for (const n of doc.nodes) if (tags.has(n.id)) n.streamTag = tags.get(n.id);

// The landing page and its Sign In With Google button are already in ApexBee (the landing page links to /auth/google).
for (const id of [ids.landing, ids.button]) doc.nodes.find((n) => n.id === id).status = "exists";

writeFileSync(path, `${JSON.stringify(doc, null, 2)}\n`);
console.log("Google Auth sketched");
