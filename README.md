# event-model-blueprint

Minimal **Event Modeling** document schema (TypeScript + Zod). JSON on disk; no app yet.

## Why this shape (canvas next)

- **`nodes[]` + `edges[]`** — canvas renders graph directly; layout lives on nodes as optional `layout: { x, y }`.
- **`streams[]`** with **`band`**: `external` (shown as **Users · External Systems**) | `ui` (**Interfaces**) | `commandView` | `events` — storyboard and timeline rows.
- **Events** carry **`timelineIndex`** — default horizontal ordering before manual layout.
- **`indexForCanvas(doc)`** — grouped read model for the first UI (see `src/canvas-index.ts`).

## Workflows

The timeline can focus on one named path through the model (a *workflow*) instead of the whole thing; one event can sit in many workflows. See `docs/workflows.md`.
Triggers and automations are now one card type, the *interface* (person, external or internal), and each interface that faces outward has its own card on the **Users · External Systems** row. See `docs/bridges.md`.

## Commands

```bash
npm install
npm run validate                    # default sample
npm run validate samples/minimal-hotel.json
npm run typecheck
```

## Review later

- `src/nodes.ts` — sticky-note types
- `src/validate.ts` — semantic rules (completeness, edges)
- `src/patch.ts` — AI proposal shape
- `samples/minimal-hotel.json` — one vertical slice
