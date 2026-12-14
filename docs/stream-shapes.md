# Stream shapes (partial order)

Each **streams** stream can carry optional `streamShape` metadata beside `streamPattern`. Shapes describe how events on one EventStore stream may relate—not a single global timeline.

## Fields

| Field | Meaning |
| --- | --- |
| `entryOneOf` | First append on an instance may be any one of these (mutually exclusive starts). |
| `exitOneOf` | Instance may end with any one of these terminals. |
| `unorderedPool` | After `afterEventId`, listed events may appear in any order and may repeat. |
| `layoutColumns` | Canvas columns left-to-right; one id per column is the spine; multiple ids in one column stack vertically (OR). |

## Edges

- `ordersBefore` — required precedence on the same stream (then).
- `loopsBack` — optional cycle on a stream when the context allows repeating a step.

Stream shapes describe **one stream only**. A path across streams is a *workflow* (see `workflows.md`).

## Timeline mode

**Stream** layout uses this metadata (multi-row EventStore streams). **Timeline** mode uses `meta.narrativeOrder` (event id list) for a single horizontal workflow spine with commands, views, and screens in their bands; stream spine edges are hidden. A *workflow* (see `workflows.md`) scopes the timeline to a subset with its own order.

## Sample

See `samples/apex-bee.json` for Apex Bee’s eight stream kinds with OR-starts, payment tines, interview spine, study-group chain, and flag OR-starts.
