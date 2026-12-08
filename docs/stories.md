# Stories

A **story** is a named, ordered path through the model, such as *License purchase* or *Paystack checkout*.
The model holds every event, command, view and screen once; a story only **references** them. So:

- One event can be in many stories (`User Registered` is in *Onboarding* and *License purchase*).
- A story can **call** another story as a step (*License purchase* calls *Paystack checkout*), and the called
  story can still be opened on its own.
- Each story has its own order. `meta.narrativeOrder` is only the default order for the whole model.

Vocabulary: a **slice** is one command + events + trigger/view; a **story** is a path of events through the
model; a **context** (`contextId` on a node) is a business area such as billing.

## Schema (`src/document.ts`)

```json
"stories": [
  {
    "id": "story-license-purchase",
    "name": "License purchase",
    "description": "optional",
    "steps": [
      { "event": "evt-user-registered" },
      { "story": "story-paystack-checkout" }
    ]
  }
]
```

A step is `{ "event": id }` or `{ "story": id }`. `validateBlueprint` rejects unknown events, unknown stories,
non-event ids, duplicate story ids and stories that call each other in a loop.
`src/stories.ts` has `storyEventIds` (calls expanded in place, cycle-safe), `storiesContainingEvent`, `storiesCalling`.

Nodes also have an optional `status`: `exists` or `new` (in ApexBee yet?). Each card shows it as a small pill
(`web/statusPill.ts`): a built event shows its version (read from the `V1` suffix of its name, ApexBee's existing
event versioning); a built command, view, screen, trigger or automation shows **Live**; anything not built yet
shows **Dev**; unset status shows no pill.

## In the app

Timeline mode has a **Story** bar: *Whole model*, one chip per story, and **+ New story**.

- Picking a story **scopes the document** (`web/storyScope.ts`): its events plus the commands, views, screens,
  triggers and automations that directly serve them, laid out in the story's own order. Streams and Design
  always show the whole model.
- Events that are also in other stories show **Also in: …**.
- The chosen story is saved in the session (`activeStoryId`). A saved id that no longer exists falls back to the
  whole model.

### Creating a story

**+ New story** opens a builder: pick a starting event and it drafts the steps from the events causally linked to it
(`web/storyDraft.ts`: follows `produces`, `updates`, `observes`, `issues`, `rendersOn`, `redirectsTo` across
streams, not walking through very connected nodes). Remove, add and reorder steps, name it, save.

Saving needs the dev server: `POST /__api/stories` (in `vite.config.ts`, dev only) appends the story to
`samples/apex-bee.json` after checking the result still validates. Nothing else in the file is touched.

## Not built yet

- Collapsed sub-story steps: a called story is currently expanded in place in its parent.
- Extract a run of steps into a sub-story; edit or delete a story in the app (edit the JSON for now).
- The map view that shows all stories at once, the story × event overlap matrix, and side-by-side stories
  (see `timeline-focus-options.md`).

## Seeding

`node scripts/seed-apex-bee-stories.mjs` (idempotent) sets `status` on ApexBee nodes and writes the first
three stories. `new` = not in the ApexBee codebase; events were diffed against its `*V1` event modules.
