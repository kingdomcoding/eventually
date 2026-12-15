# Timeline focus: options analysis

Written 2026-12-08 against `eventually` (`samples/apex-bee.json`, modelVersion 10) and
ApexBee (`apex-bee`) at `main` / `87a60fb`.

> **Status:** the foundation (workflows that reference nodes), the per-workflow timeline (option A), the picker,
> the new-vs-exists marker (option G) and a create-from-an-event flow (option D, as a draft) are built.
> See [workflows.md](workflows.md). Not built: the map (B), the overlap matrix (C), side-by-side (H).

## 1. The tension, in my words

The timeline view inherits Event Modeling's original assumption: **one long strip,
every event shown once, left to right.** That made sense when a person drew it by
hand. It breaks down for two reasons you named:

1. **One event, several workflows.** `User Registered` is needed to tell the onboarding
   workflow *and* the license-purchase workflow. A single strip forces you to pick one home
   for it, and the other workflow has to "presume" it from somewhere off-screen.
2. **Workflows nest.** The Paystack checkout is a sub-workflow of license purchase, but
   you also want to open it alone, and the existing subscription checkout already
   uses Paystack too.

Underneath both: **what you want to look at is a *selection* of the model, not the
model.** The model should hold each thing once; the view should be something you
choose, aim and change. The open questions are (a) what is the unit you select,
(b) how do you select it, and (c) what do you call it.

## 2. What the two codebases show

### In `eventually`

- **One global spine.** `meta.narrativeOrder` is a single list of event ids
  ([`src/narrativeOrder.ts`](../src/narrativeOrder.ts)). `docs/stream-shapes.md`
  already anticipates this: *"Future scoped timelines can reuse the same order + a
  subset filter."* `evt-user-registered` is **not in that list**; it only shows up
  because unlisted events get appended.
- **Ordering sources disagree.** `indexForCanvas` sorts by `timelineIndex`
  ([`src/canvas-index.ts`](../src/canvas-index.ts)), the timeline uses
  `narrativeOrder`. `timelineIndex` is per-stream (0, 1, 2…) so it is not a workflow
  order at all.
- **`sliceId` is not a slice.** It is one optional value per node
  ([`src/nodes.ts`](../src/nodes.ts)), and in the sample it is a coarse area:
  `slice-billing` holds 47 nodes and 17 events; `slice-auth` 12; `slice-groups` 17.
  Only two values behave like real slices (`slice-paystack-checkout`: 6 nodes, no
  events; `slice-available-license-cards`: 2 nodes). So the word "slice" is already
  doing two jobs in the data, and because it is single-valued a node cannot belong to
  two chunks.
- **"Workflow" already meant something narrower.** `WorkflowRouteBar` and
  `docs/workflow-route.md` defined a workflow as a From→To path over `ordersBefore`
  edges, and said *"Path and workflow mean the same thing for now."*
  `workflowPath.ts` only walked edges **within one stream**. (All of this has since been removed in favor of workflows.)
- **The license-purchase workflow does not live on `ordersBefore`.** I traced the edges.
  The chain runs `Open Cohort Window` → `Cohort Window Opened` → tables → …, and
  `Get Basic MMDP License Button` → `Get Basic MMDP License` → `Basic MMDP License Purchase Initiated`
  (or the premium equivalents) → table `Initiated License Purchases` → **interface** `Paystack Payment Initiator`
  (the price comes from configuration) → `Record Single Charge Initiation` → `Single Charge Initiated`;
  then `redirectsTo` edges through the external `Paystack Checkout Page` and the two
  return routes back to `Transaction Status Page`. Workflow order is carried by
  `produces`, `updates`, `observes`, `issues` and `redirectsTo`, crossing three
  streams (`stream-user`, `stream-licensing`, `stream-paystack-transaction`). No
  `ordersBefore` edge crosses a stream. **So a cross-stream workflow is a *path through
  the causal graph*, which the From→To tool cannot express today.**
- **Paystack is already a natural unit.** `stream-paystack-transaction` holds exactly
  its five events (`Single Charge Initiated` … `Charge Succeeded`), and
  `slice-paystack-checkout` holds its external interface and redirects.

### In ApexBee

- **What exists vs. what is new is derivable.** The model has 38 events. All 28
  `*V1` events have a matching event module in `lib/apex_bee/**`. The other **10 do
  not exist in code**, and they are exactly the new work: `User Registered`,
  `Cohort Window Opened/Closed`, `License Purchase Initiated`, `License Issued`,
  `Single Charge Initiated`, `Customer Redirected … Success/Cancel URL`,
  `Charge Status Verified`, `Charge Succeeded`. The schema has no field for this
  (`implemented / planned`); today it is only in free-text `notes`.
- **`User Registered` really is missing.** Users are created with a plain
  `Repo.insert!(%User{...})` in `lib/apex_bee/accounts.ex:46` (Google) and `:64`
  (guest). No command, no event. The event model note says it is *"Not wired to a
  command yet."*
- **Paystack is shared with existing code.** `lib/apex_bee/billing.ex:280-291` calls
  `ApexBee.Paystack.initialize(...)` for the current subscription checkout.
  So "collect a payment through Paystack" is already a reusable capability two
  workflows want, which strengthens the case for treating it as a unit that is
  *referenced*, not copied.
- **Modeling gaps I noticed** (not asked, but they matter for any workflow view):
  `User Registered`, `Charge Status Verified`, `Charge Succeeded`, `License Issued`
  and `Cohort Window Closed` have no producing command in the model yet, so any
  traversal-based workflow will dead-end there.

## 3. The one design move everything else depends on

**Separate the model from the workflows.** Keep one graph where each event, command and
screen exists once. Add a thin layer: a **named, ordered selection that *references*
nodes** instead of owning them. Reference, don't copy, which gives you:

- **Many-to-many membership:** `User Registered` is a step in Onboarding *and* in
  License Purchase; edit it once.
- **Nesting:** a step can be "run workflow X here", so License Purchase contains
  Paystack Checkout, and the subscription flow can contain it too.
- **Per-workflow order:** each workflow states its own sequence. The global
  `narrativeOrder` stops being the truth and becomes the default "everything" workflow.

This is the same shape as three things in the wild:

- **BPMN call activities.** A *call activity* points at an external, reusable
  process, while an *embedded sub-process* is defined inside its parent and can't be
  reused. Tools draw a call activity collapsed with a thick border, expandable on
  demand ([Camunda](https://docs.camunda.org/manual/7.7/reference/bpmn20/subprocesses/call-activity/),
  [Flowable](https://documentation.flowable.com/latest/model/bpmn/reference/call-activity)).
  Paystack is a call activity.
- **Structurizr/C4 views.** One model, many views; a view includes or excludes
  elements and relationships by tag
  ([filtered views](https://docs.structurizr.com/dsl/cookbook/filtered-view/)).
  One difference worth noting: Structurizr shares element positions across filtered
  views. You need **per-workflow ordering**, so you can borrow the model/view split but
  not the shared layout.
- **Playlists / labels.** An ordered list of references into one library, not folders.

## 4. What to call the chunks

Decided: **workflow**. (I first recommended *workflow*; you preferred *workflow*, and the structure is identical.)

| Candidate | For | Against |
|---|---|---|
| **Workflow** (chosen) | Your own word ("tell the workflow of"). Business-level, has a start and a result, nests ("sub workflow"), fits both License Purchase and Paystack. | Collides with agile "user workflow"; here it means a named path through the model, not a requirement. |
| Workflow | Common in Event Modeling write-ups, though I couldn't find an authoritative definition. | The code already used it for the From→To path. |
| Feature | Good for planning and the exists/new split. | Implies something shipped; `User Registered` and Paystack are capabilities. |
| Journey | Right for user-facing flows. | Wrong for Paystack, which is mostly interfaces to an external party. |
| Flow / Process | Neutral. | Vague; "process" collides with event-sourcing process managers. |

Surrounding words, so each means one thing:

| Layer | Term | In the code |
|---|---|---|
| Whole model | *Model* | one blueprint |
| Business area | *Context* | `contextId` (was `sliceId`) |
| Named, reusable path | **Workflow** (may call other workflows) | `workflows[]` |
| Atomic piece | **Slice** (command, events, interface or view) | unchanged |
| Highlighted From→To walk | *Route* | **removed**; workflows replace it |

## 5. Options

All options assume the §3 foundation (workflows as references). They differ in how
you **choose** what to look at and how it is **drawn**.

### A. Per-workflow timeline (re-lay the strip for one workflow)

Pick a workflow; the timeline shows only its steps, in its own order, left to right.
This is the original Event Modeling strip, just scoped.

- *Example 1:* `User Registered` appears in the Onboarding strip and the License
  Purchase strip as the **same node**. A small "also in: Onboarding" badge links them.
- *Example 2:* Open "Paystack Checkout" alone and you get the five events, the
  initiator interface, the external checkout interface and the redirects.
- *Good:* keeps the reading direction you already have; smallest change to the
  renderer (docs say it was designed for a subset filter).
- *Cost:* you lose the sense of where it sits in the larger system; each workflow
  needs a layout.

### B. Global map with focus (your Google Maps idea)

All workflows live on one pannable canvas. You zoom to one; others fade. Zoom is
**semantic**: zoomed out you see workflows as labeled regions or lines, further in
the slices, further the fields (Pad++-style, where *"the rendering of an object
changes with the zoom level"*; see
[Bederson & Hollan](https://www.cs.umd.edu/projects/hcil/pad++/papers/jvlc-96-pad/zoom-3.html)).
It is Shneiderman's mantra: [overview first, zoom and filter, details on demand](https://data.europa.eu/apps/data-visualisation-guide/the-information-seeking-mantra).

A strong variant is the **metro map**: each workflow is a line, each shared event is
an interchange station. Storyline-visualization research uses this metaphor for
exactly "one character appears in many workflows" (e.g.
[Storylines with a Protagonist](https://drops.dagstuhl.de/storage/00lipics/lipics-vol320-gd2024/LIPIcs.GD.2024.26/LIPIcs.GD.2024.26.pdf)).

- *Example 1:* `User Registered` is one station where the Onboarding and License
  Purchase lines meet. Select either line and the other dims.
- *Example 2:* Paystack is a short branch line you can zoom into or collapse to one
  station on the License Purchase line.
- *Good:* the only option that answers "where am I in the whole system?"; matches
  your "not strict about from and to".
- *Cost:* an event has one position, so a workflow is no longer guaranteed to read
  left to right. Global layout (even with interface-layout) is the hardest piece to get
  tidy, and it is the largest build.

### C. Workflow picker / table (your second idea)

A list of workflows; ticking rows brings them into focus. Make it a **matrix**:
workflows as rows, events as columns, a dot where a workflow uses an event. A column
with two dots *is* a shared event, visible at a glance. Add columns for context and
status (exists / new / mixed).

- *Example 1:* the `User Registered` column shows dots under Onboarding and License
  Purchase, so you can see the shared dependency without opening either.
- *Example 2:* tick only Paystack Checkout; or tick Paystack plus Subscription
  Checkout and see what they share.
- *Good:* precise, repeatable, cheap to build, ideal for multi-select (union of two
  workflows). Works as the "layer control" of a map.
- *Cost:* no spatial context on its own. Best paired with A or B for the drawing.

### D. Derived focus from an anchor (neighborhood / "degree of interest")

Pick any node (say `Paystack Checkout Page`) and expand N hops along causal edges.
Nothing is declared in advance. Furnas's fisheye idea is that each element has a
*degree of interest* relative to the focus and is shown if it clears a threshold
([course notes](https://webhome.cs.uvic.ca/~mstorey/teaching/infovis/course_notes/context_and_detail.pdf)).
You already have the beginnings: `focusEmphasisClosure` and `eventDetailCluster` in
`web/graphIndex.ts`.

- *Example 1:* anchor on `User Registered` and you see every workflow that touches it,
  which is a good way to *discover* which workflows depend on it.
- *Example 2:* anchor on the Paystack stream.
- *Good:* zero upkeep, finds dependencies you forgot to declare.
- *Cost:* not a stable workflow (the answer changes as the model grows) and it dead-ends
  at the events with no producing command. Use it as exploration, and let a good
  result be **promoted to a workflow** with one click.

### E. Group by existing stream or context

Treat each event stream or context as the chunk. Free, because the data exists:
`stream-paystack-transaction` *is* the Paystack sub-workflow.

- *Example 2:* works exactly.
- *Example 1:* fails. License Purchase spans three streams, so a stream is not a
  workflow. Useful as a seed list (interface-suggest candidate workflows), not as the
  answer.

### F. Workflow-map layout with a status axis

Jeff Patton's workflow map puts the **backbone** (activities, then steps, left to
right) on top and the detail beneath, with horizontal **release slices** cutting
across ([Atlassian](https://www.atlassian.com/agile/product-management/workflow-mapping),
[NN/g](https://www.nngroup.com/articles/user-workflow-mapping/)). Applied here: the
workflow's steps are the backbone; the horizontal cuts are *exists in ApexBee* vs
*new*.

- *Example 1:* `User Registered` sits in the "new" band of both workflows.
- *Good:* directly shows build scope, which you said matters ("some parts exist,
  some are new").
- *Cost:* an alternative layout, not a way of choosing. Better as an overlay (G).

### G. Status overlay layer

A toggle, not a chunk: color or badge every node as `exists`, `new`, or `changed`.
Add a `status` field per node, and let AI keep it honest by diffing against
`lib/apex_bee/**`, as I did for the 10 missing events. Works on top of A, B, C, F.

### H. Side-by-side workflows

Two workflows at once, in split panes, with shared nodes linked by a line or a shared
highlight. Same idea as small multiples. Good for the one question A and B answer
poorly: *"do Onboarding and License Purchase agree about User Registered?"*

### Comparison

| | Example 1 (shared event) | Example 2 (standalone sub-workflow) | Keeps left-to-right | Build size |
|---|---|---|---|---|
| A per-workflow timeline | ✔ same node, badge | ✔ open alone, or collapse in parent | ✔ | small–medium |
| B global map | ✔ interchange station | ✔ branch line, semantic zoom | ✘ approximate | large |
| C picker / matrix | ✔ visible column | ✔ pick it | n/a | small |
| D derived focus | ✔ discovers it | ✔ | partial | small (partly built) |
| E by stream/context | ✘ | ✔ | ✔ | tiny |
| F workflow-map | ✔ | ✔ | ✔ | medium |
| G status overlay | complements | complements | n/a | small |
| H side-by-side | ✔ best at comparing | ✔ | ✔ | medium |

## 6. How the two examples play out

**Example 1, `User Registered`.** In the model it is a single node (`stream-user`).
Define **Onboarding** and **License Purchase** as workflows that both list it. In A
it appears in each strip with an "also in" badge; in C it is a column with two dots;
in B it is a transfer station. Because it is a reference, finishing the onboarding
work later (replacing the raw `Repo.insert!` in `accounts.ex:46,64` with a command
that emits it) improves both workflows at once. Meanwhile G marks it `new`, so the
License Purchase workflow honestly says "presumes an event that does not exist yet"
instead of hiding it.

**Example 2, Paystack.** Define **Paystack Checkout** as its own workflow: the
initiator interface, `Record Single Charge Initiation`, its five events, the external
checkout interface and the two redirects. In License Purchase it is **one step that
calls it** (collapsed, BPMN-style); drill in and you get workflow A on its own. The
existing subscription checkout can call the same workflow. Your planned "modify"
work belongs inside this workflow, so it appears in every workflow that calls it.

## 7. Recommendation

Not either of your two ideas alone; they are two halves of one design.

1. **Foundation:** first-class **workflows** that *reference* nodes, may nest, and
   carry their own order. Rename `sliceId` to *context*; drop the From→To route.
2. **Drawing:** option **A** (per-workflow timeline) as the default view, with
   collapsed sub-workflow steps that open on click. It fixes both examples with the
   least new rendering code.
3. **Choosing and overview:** option **C** (picker as an overlap matrix) now; grow it
   into option **B** (the map, your first idea) later, as the zoomed-out level that
   sits above A. Zoom-out = map, zoom-in = timeline.
4. **Exploration:** option **D** for "what touches this?", with *promote to
   workflow*.
5. **Overlay:** option **G** so exists vs new is always visible.

First slice (done): `workflows[]` in the schema (id, name, ordered steps that are events or calls to other
workflows), seeded with License Purchase, Paystack Checkout and a draft Onboarding; the From/To bar replaced by a
workflow picker; a create-from-an-event builder. Collapsed sub-workflow steps are the next gap (a called workflow is
currently expanded in place).

## 8. Decisions

- **Declared or derived membership?** Declared (stable, reviewable), with option D drafting candidates.
- **Order per workflow, or a filter of the global order?** Per workflow.
- **The word:** *workflow*.

## Sources

- [Camunda: call activity](https://docs.camunda.org/manual/7.7/reference/bpmn20/subprocesses/call-activity/) · [Flowable: call activity](https://documentation.flowable.com/latest/model/bpmn/reference/call-activity)
- [Structurizr: filtered views](https://docs.structurizr.com/dsl/cookbook/filtered-view/)
- [Atlassian: workflow mapping](https://www.atlassian.com/agile/product-management/workflow-mapping) · [NN/g: user workflow mapping](https://www.nngroup.com/articles/user-workflow-mapping/)
- [Shneiderman's mantra (EU data-viz guide)](https://data.europa.eu/apps/data-visualisation-guide/the-information-seeking-mantra)
- [Bederson & Hollan, Pad++ semantic zoom](https://www.cs.umd.edu/projects/hcil/pad++/papers/jvlc-96-pad/zoom-3.html) · [Furnas degree of interest, course notes](https://webhome.cs.uvic.ca/~mstorey/teaching/infovis/course_notes/context_and_detail.pdf)
- [Storylines with a Protagonist (GD 2024)](https://drops.dagstuhl.de/storage/00lipics/lipics-vol320-gd2024/LIPIcs.GD.2024.26/LIPIcs.GD.2024.26.pdf)
- [Cratis: Event Modeling guide](https://www.cratis.io/event-modeling/) (swimlanes per context, vertical slices)
