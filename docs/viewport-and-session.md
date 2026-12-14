# Viewport and session

## Persistence (`localStorage` key `event-model-blueprint.session.v1`)

- Board: show-all, open event ids, open order, **focus anchor id** (any sticky type), **active workflow id** (null = whole model)
- Legacy snapshots may store `focusEventId`; loaded as `focusAnchorId`. Old `workflowFromEventId` / `workflowToEventId` are ignored.
- Viewport: pan x/y, zoom
- Not persisted: hover preview

## Focus anchor

- **Event** — open/pin slice + focus; emphasis = event detail cluster
- **Command / view** — toggle focus only; emphasis = command or view neighborhood (includes events where applicable)
- **Screen** — toggle focus only; emphasis = screen + commands/views on it (**no events**)

**Focus hold:** workflow mode with no open slices but a non-event anchor (e.g. hover-then-click) keeps the emphasis closure visible without pinning events.

## Camera intents

| Transition | Intent |
|------------|--------|
| Load + saved viewport | Restore viewport (no interface-fit) |
| Load + no viewport + focus anchor | Frame focus closure |
| Load + no viewport | Frame workflow timeline (events) |
| Open / refocus event | Frame focus-fit closure |
| Toggle focus anchor on | Frame focus closure |
| Toggle focus anchor off, no opens | Frame workflow timeline |
| Toggle focus anchor off, opens remain | Frame visible nodes |
| Close last open event | Frame workflow timeline (or focus closure if anchor remains) |
| Close focused event, others open | Frame visible nodes |
| Show all on | Frame full board |
| Switch workflow | Preserve in the reducer; the canvas re-frames the full board once the scoped layout exists |
| Reset workflow / toggle off show-all / focus hold | Frame workflow timeline |

Focus-fit closure: type-specific; events/views expand shared views via `fedBy` where applicable; screen/command use shallow emphasis sets.
