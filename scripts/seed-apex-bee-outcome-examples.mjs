// A reference story that shows every way a command can lead to events, using Google sign-in as the subject:
//   one event | one outcome with several events (and) | several outcomes (or) | outcomes that share an event
//   | outcomes with several events each | an API call made by an automation | a chain of automations.
// Examples only: it sits beside the Google onboarding story and never touches it. Idempotent. Run after the other seed scripts.
import { readFileSync, writeFileSync } from "node:fs";

const path = new URL("../samples/apex-bee.json", import.meta.url);
const doc = JSON.parse(readFileSync(path, "utf8"));
const SLICE = "slice-outcome-examples";
const STREAM = "stream-outcome-examples";
// One command writes to one stream, so each command's events share a stream. Events of other streams are reached by chained automations.
const STREAM_ACCOUNT = "stream-outcome-examples-account";
const STREAM_MESSAGES = "stream-outcome-examples-messages";
const STORY = "story-outcome-examples";

for (const [id, name, pattern] of [
  [STREAM, "google sign-in outcome examples", "google-sign-in-example-{exampleId}"],
  [STREAM_ACCOUNT, "google account outcome examples", "google-account-example-{accountId}"],
  [STREAM_MESSAGES, "welcome message outcome examples", "welcome-example-{accountId}"],
]) {
  if (doc.streams.some((x) => x.id === id)) continue;
  const order = Math.max(...doc.streams.map((x) => x.order ?? 0)) + 1;
  doc.streams.push({ id, name, band: "events", order, streamPattern: pattern });
}

const old = new Set(doc.nodes.filter((n) => n.contextId === SLICE).map((n) => n.id));
doc.nodes = doc.nodes.filter((n) => !old.has(n.id));
doc.edges = doc.edges.filter((e) => !old.has(e.from) && !old.has(e.to) && !e.id.startsWith("oex-"));
doc.stories = doc.stories.filter((s) => s.id !== STORY);

const base = { contextId: SLICE, status: "new" };
const f = (name, type, description) => ({ name, type, description });
const tableField = (name, type, eventId) => ({ name, type, optional: false, source: { kind: "fromEvent", eventId, field: name } });
const edge = (rel, from, to, extra = {}) => doc.edges.push({ id: `oex-${rel}-${from}-${to}`, from, to, rel, ...extra });

const ev = {
  req: "evt-oex-google-sign-in-requested",
  acc: "evt-oex-google-sign-in-response-accepted",
  ref: "evt-oex-google-sign-in-response-refused",
  unr: "evt-oex-unrecognised-google-sign-in-response",
  chk: "evt-oex-google-profile-check-completed",
  conf: "evt-oex-google-profile-confirmed",
  rej: "evt-oex-google-profile-rejected",
  unav: "evt-oex-google-profile-check-unavailable",
  reg: "evt-oex-google-user-registered",
  session: "evt-oex-google-session-started",
  signed: "evt-oex-google-user-signed-in",
  blocked: "evt-oex-google-sign-in-blocked",
  alert: "evt-oex-google-sign-in-block-alert-raised",
  mail: "evt-oex-welcome-email-queued",
  note: "evt-oex-welcome-notification-queued",
};
const cmd = {
  req: "cmd-oex-record-google-sign-in-requested",
  resp: "cmd-oex-record-google-sign-in-response",
  chk: "cmd-oex-record-google-profile-check",
  resolve: "cmd-oex-resolve-google-account",
  welcome: "cmd-oex-queue-welcome-messages",
};
const br = {
  reqRoute: "bridge-oex-request-google-sign-in-route",
  respRoute: "bridge-oex-receive-google-sign-in-response-route",
  checker: "bridge-oex-google-profile-checker",
  resolver: "bridge-oex-google-account-resolver",
  welcome: "bridge-oex-welcome-sender",
};
const tbl = {
  acc: "data-table-oex-accepted-google-responses",
  conf: "data-table-oex-confirmed-google-profiles",
  newUsers: "data-table-oex-new-google-users",
  checkLog: "data-table-oex-google-profile-check-log",
};
const EXT = "ext-oex-google-profile-checker";

// --- Events, in story order
let index = 0;
const event = (id, name, fields, notes, streamId = STREAM) => ({
  ...base, type: "event", id, name, streamId, timelineIndex: index++, payload: [], fields, notes,
});
doc.nodes.push(
  event(ev.req, "Google Sign-In Requested", [f("return_to", "string", "Where to send the visitor afterwards.")],
    "Example 1. One command, one event."),
  event(ev.acc, "Google Sign-In Response Accepted", [f("authorization_code", "string", "The one-time code Google sent back.")],
    "Example 2. One of three outcomes of the response command."),
  event(ev.ref, "Google Sign-In Response Refused", [f("error", "string", "Google's error value, for example access_denied.")],
    "Example 2. Another outcome of the same command."),
  event(ev.unr, "Unrecognised Google Sign-In Response", [f("error", "string", "What was wrong: no code, no state, or a state that did not match.")],
    "Example 2. The third outcome of the same command."),
  event(ev.chk, "Google Profile Check Completed", [f("authorization_code", "string", "The code that was checked with Google.")],
    "Example 3. Recorded in every outcome of the profile check, so it is drawn on every row."),
  event(ev.conf, "Google Profile Confirmed", [f("email", "string", "Verified email from Google."), f("display_name", "string", "Name from Google.")],
    "Example 3. Only when Google confirms the profile."),
  event(ev.rej, "Google Profile Rejected", [f("error", "string", "Why Google refused the code.")],
    "Example 3. Only when Google rejects the code."),
  event(ev.unav, "Google Profile Check Unavailable", [f("error", "string", "What went wrong reaching Google.")],
    "Example 3. Only when Google could not be reached; the check can be retried."),
  event(ev.reg, "Google User Registered", [f("email", "string", "Email of the new user."), f("display_name", "string", "Name of the new user.")],
    "Example 4. First of two events recorded together for a new user.", STREAM_ACCOUNT),
  event(ev.session, "Google Session Started", [f("email", "string", "Email of the user the session belongs to.")],
    "Example 4. Recorded for new and returning users, so it is drawn in both rows.", STREAM_ACCOUNT),
  event(ev.signed, "Google User Signed In", [f("email", "string", "Email of the returning user.")],
    "Example 4. Only for a returning user.", STREAM_ACCOUNT),
  event(ev.blocked, "Google Sign-In Blocked", [f("email", "string", "Email of the blocked account.")],
    "Example 4. Only for a blocked account.", STREAM_ACCOUNT),
  event(ev.alert, "Google Sign-In Block Alert Raised", [f("email", "string", "Email of the blocked account.")],
    "Example 4. Recorded together with Google Sign-In Blocked.", STREAM_ACCOUNT),
  event(ev.mail, "Welcome Email Queued", [f("email", "string", "Where the email will go.")],
    "Example 5. One outcome that records two events together.", STREAM_MESSAGES),
  event(ev.note, "Welcome Notification Queued", [f("email", "string", "Whose device gets the notification.")],
    "Example 5. Recorded together with Welcome Email Queued.", STREAM_MESSAGES),
);

// --- Commands
const command = (id, name, fields, outcomes, notes) => ({
  ...base, type: "command", id, name, streamId: "lane-writes", input: [], rejections: [], fields, notes,
  produces: [...new Set(outcomes.flatMap((o) => o.produces))],
  ...(outcomes.length === 1 && outcomes[0].produces.length === 1 ? {} : { outcomes }),
});
doc.nodes.push(
  command(cmd.req, "Record Google Sign-In Requested", [f("return_to", "string", "Where to send the visitor afterwards.")],
    [{ label: "Requested", produces: [ev.req] }],
    "Example 1. One outcome, one event: drawn as a plain link, with no outcome rows."),
  command(cmd.resp, "Record Google Sign-In Response", [
    f("state", "string", "The value Google sent back."),
    f("authorization_code", "string", "The one-time code, when Google sent one."),
    f("error", "string", "Google's error value, when there is one."),
  ], [
    { label: "Code accepted", produces: [ev.acc] },
    { label: "Visitor refused", produces: [ev.ref] },
    { label: "Unrecognised response", produces: [ev.unr] },
    { label: "Malformed response", produces: [], returns: "Sign-in could not be completed" },
  ], "Example 2. Pure or: one of three events, or an error returned to the visitor with nothing recorded."),
  command(cmd.chk, "Record Google Profile Check", [
    f("authorization_code", "string", "The code that was checked."),
    f("email", "string", "Verified email, when Google confirms."),
    f("display_name", "string", "Name, when Google confirms."),
    f("error", "string", "Google's error value, when it refuses or cannot be reached."),
  ], [
    { label: "Profile confirmed", produces: [ev.chk, ev.conf] },
    { label: "Profile rejected", produces: [ev.chk, ev.rej] },
    { label: "Google unavailable", produces: [ev.chk, ev.unav] },
  ], "Example 3. Outcomes that share an event: the check is always recorded, plus exactly one result."),
  command(cmd.resolve, "Resolve Google Account", [
    f("email", "string", "Verified email."),
    f("display_name", "string", "Name from Google."),
  ], [
    { label: "New user", produces: [ev.reg, ev.session] },
    { label: "Returning user", produces: [ev.signed, ev.session] },
    { label: "Blocked account", produces: [ev.blocked, ev.alert] },
  ], "Example 4. Several outcomes, each with several events, and one event shared by two of them. All of them are in the account stream: events of other streams (a trial, a device) follow as chained automations, as in Example 5."),
  command(cmd.welcome, "Queue Welcome Messages", [f("email", "string", "Who to welcome.")],
    [{ label: "Welcome queued", produces: [ev.mail, ev.note] }],
    "Example 5. One outcome with two events recorded together (and)."),
);

// --- Data tables
doc.nodes.push(
  { ...base, type: "dataTable", id: tbl.acc, name: "Accepted Google Responses", streamId: "lane-writes",
    fedBy: [ev.acc], fields: [tableField("authorization_code", "string", ev.acc)] },
  { ...base, type: "dataTable", id: tbl.conf, name: "Confirmed Google Profiles", streamId: "lane-writes",
    fedBy: [ev.conf], fields: [tableField("email", "string", ev.conf), tableField("display_name", "string", ev.conf)] },
  { ...base, type: "dataTable", id: tbl.newUsers, name: "New Google Users", streamId: "lane-writes",
    fedBy: [ev.reg], fields: [tableField("email", "string", ev.reg), tableField("display_name", "string", ev.reg)] },
  // Fed by an event that is shared across all three profile-check outcomes.
  { ...base, type: "dataTable", id: tbl.checkLog, name: "Google Profile Check Log", streamId: "lane-writes",
    fedBy: [ev.chk], fields: [tableField("authorization_code", "string", ev.chk)] },
);

// --- Bridges
const bridge = (rest) => ({ ...base, type: "bridge", streamId: "lane-visitor", ...rest });
doc.nodes.push(
  bridge({ faces: "internal", id: br.reqRoute, name: "Request Google Sign-In Route", appRoute: true,
    fields: [{ ...f("return_to", "string", "Optional return_to query parameter of the request."), source: "url" }],
    notes: "Example 1. Records that a sign-in was requested." }),
  bridge({ faces: "internal", id: br.respRoute, name: "Receive Google Sign-In Response Route", appRoute: true,
    fields: [
      { ...f("state", "string", "Value Google sent back."), source: "url" },
      { ...f("authorization_code", "string", "The one-time code. Missing when the visitor refused."), source: "url" },
      { ...f("error", "string", "Google's error value. Missing when a code arrived."), source: "url" },
    ],
    notes: "Example 2. Issues one command; the command decides which of three events to record." }),
  bridge({ faces: "external", id: br.checker, name: "Google Profile Checker", observes: [tbl.acc],
    externalName: "Google's OAuth Token And UserInfo API",
    fields: [
      { ...f("authorization_code", "string", "From Accepted Google Responses."), source: "dataTable" },
      { ...f("email", "string", "Verified email from Google's response."), source: "externalApiResponse" },
      { ...f("display_name", "string", "Name from Google's response."), source: "externalApiResponse" },
      { ...f("error", "string", "Error from Google's response, or why Google could not be reached."), source: "externalApiResponse" },
    ],
    notes: "Example 3. The API call is made here, in the automation, not in the command. The reply goes to the command, which records the outcome." }),
  bridge({ faces: "internal", id: br.resolver, name: "Google Account Resolver", observes: [tbl.conf],
    fields: [
      { ...f("email", "string", "From Confirmed Google Profiles."), source: "dataTable" },
      { ...f("display_name", "string", "From Confirmed Google Profiles."), source: "dataTable" },
    ],
    notes: "Example 4. Reacts to a confirmed profile and issues one command with several outcomes." }),
  bridge({ faces: "internal", id: br.welcome, name: "Welcome Sender", observes: [tbl.newUsers],
    fields: [{ ...f("email", "string", "From New Google Users."), source: "dataTable" }],
    notes: "Example 5. Chains on from User Registered: another automation, another command." }),
);

// --- Outside entity
doc.nodes.push({ ...base, type: "external", id: EXT, name: "Google's OAuth Token And UserInfo API", kind: "api", streamId: "lane-external" });
edge("exchangesWith", br.checker, EXT, { presents: ["authorization_code"], collects: ["email", "display_name", "error"] });

// --- Wiring
edge("issues", br.reqRoute, cmd.req);
edge("produces", cmd.req, ev.req);

edge("issues", br.respRoute, cmd.resp);
for (const e of [ev.acc, ev.ref, ev.unr]) edge("produces", cmd.resp, e);

edge("updates", ev.acc, tbl.acc);
edge("observes", tbl.acc, br.checker);
edge("issues", br.checker, cmd.chk);
for (const e of [ev.chk, ev.conf, ev.rej, ev.unav]) edge("produces", cmd.chk, e);

edge("updates", ev.conf, tbl.conf);
edge("updates", ev.chk, tbl.checkLog);
edge("observes", tbl.conf, br.resolver);
edge("issues", br.resolver, cmd.resolve);
for (const e of [ev.reg, ev.session, ev.signed, ev.blocked, ev.alert]) edge("produces", cmd.resolve, e);

edge("updates", ev.reg, tbl.newUsers);
edge("observes", tbl.newUsers, br.welcome);
edge("issues", br.welcome, cmd.welcome);
for (const e of [ev.mail, ev.note]) edge("produces", cmd.welcome, e);

// --- Story
doc.stories.push({
  id: STORY,
  name: "Command outcomes (Google examples)",
  description:
    "Reference examples of how one command leads to events, using Google sign-in: one event; several outcomes side by side (or); several events inside an outcome (and); outcomes that share an event; an API call made by an automation; and automations chained one after another.",
  steps: Object.values(ev).map((event) => ({ event })),
});

writeFileSync(path, `${JSON.stringify(doc, null, 2)}\n`);
console.log("Outcome examples seeded");
