# Workflows

A **workflow** is a named, ordered path through the model, such as *License purchase* or *Paystack checkout*.
The model holds every event, command, view and screen once; a workflow only **references** them. So:

- One event can be in many workflows (`User Registered` is in *Onboarding* and *License purchase*).
- A workflow can **call** another workflow as a step (*License purchase* calls *Paystack checkout*), and the called
  workflow can still be opened on its own.
- Each workflow has its own order. `meta.narrativeOrder` is only the default order for the whole model.

Vocabulary: a **slice** is one command + events + interface/view; a **workflow** is a path of events through the
model; a **context** (`contextId` on a node) is a business area such as billing.

## Schema (`src/document.ts`)

```json
"workflows": [
  {
    "id": "workflow-license-purchase",
    "name": "License purchase",
    "description": "optional",
    "steps": [
      { "event": "evt-user-registered" },
      { "workflow": "workflow-paystack-checkout" }
    ]
  }
]
```

A step is `{ "event": id }` or `{ "workflow": id }`. An event step with `"eventOnly": true` shows just that event,
without the command that produces it, the interface that issues that command or the tables it feeds: for an event
that comes from somewhere else and that this workflow starts from or depends on (*License purchase* starts from
`User Registered`, which the *Google Auth* workflow produces). If the same event is also a full step somewhere in
the workflow, including a called workflow, it is shown in full. A table that an `eventOnly` event fills still shows when an
interface in the workflow reads it. The other way round, a table an event in the workflow fills is left out when only
automations outside the workflow read it: one event can fill tables for several workflows. `validateBlueprint` rejects unknown events, unknown workflows,
non-event ids, duplicate workflow ids and workflows that call each other in a loop.
`src/workflows.ts` has `workflowEventIds` (calls expanded in place, cycle-safe), `workflowEventOnlyIds`, `workflowsContainingEvent`, `workflowsCalling`.

Nodes also have an optional `status`: `exists` or `new` (in ApexBee yet?). Each card shows it as a small pill
(`web/statusPill.ts`): a built event shows its version (read from the `V1` suffix of its name, ApexBee's existing
event versioning); a built command, view, screen or interface shows **Live**; anything not built yet
shows **Dev**; unset status shows no pill.

## In the app

Timeline mode has a **Workflow** bar: *Whole model*, one chip per workflow, and **+ New workflow**.

- Picking a workflow **scopes the document** (`web/workflowScope.ts`): its events plus the commands, views, screens,
  interfaces that directly serve them (nothing for an `eventOnly` step), laid out in the workflow's own order. Streams and Design
  always show the whole model.
- The chosen workflow is saved in the session (`activeWorkflowId`). A saved id that no longer exists falls back to the
  whole model.

### Creating a workflow

**+ New workflow** opens a builder: pick a starting event and it drafts the steps from the events causally linked to it
(`web/workflowDraft.ts`: follows `produces`, `updates`, `observes`, `issues`, `rendersOn`, `redirectsTo` across
streams, not walking through very connected nodes). Remove, add and reorder steps, name it, save.

Saving needs the dev server: `POST /__api/workflows` (in `vite.config.ts`, dev only) appends the workflow to
`samples/apex-bee.json` after checking the result still validates. Nothing else in the file is touched.

## Not built yet

- Collapsed sub-workflow steps: a called workflow is currently expanded in place in its parent.
- Extract a run of steps into a sub-workflow; edit or delete a workflow in the app (edit the JSON for now).
- The map view that shows all workflows at once, the workflow × event overlap matrix, and side-by-side workflows
  (see `timeline-focus-options.md`).

## Seeding

`node scripts/seed-apex-bee-workflows.mjs` (idempotent) sets `status` on ApexBee nodes and writes the first
three workflows. `new` = not in the ApexBee codebase; events were diffed against its `*V1` event modules.
