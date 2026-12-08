# Bridges

A **bridge** connects the system to something outside it, or one part of the system to another.
It replaces the two older card types, **trigger** and **automation**, which turned out to be the same
thing seen from two sides.

A bridge does up to three things:

1. **Presents** information the system holds to the far side (Data Presented).
2. **Collects** information from the far side (Data Collected).
3. **Issues a command** in the system (an `issues` edge).

## Faces

`faces` says what sits on the far side:

| faces | Far side | Examples in ApexBee |
| --- | --- | --- |
| `person` | A human using a page, form or app | Window Opening Form, License Checkout Modal, Success Auto-Redirect URL |
| `external` | Another system's API, page or webhook | Paystack Payment Initiator, Paystack webhook, Monnify webhook |
| `internal` | Another part of this system, reacting to events through a view | Device cap, Billing reconcile, Billing poll, Ops migration |

## Reactive and waiting bridges

A bridge is **reactive** when it watches a view (`observes` is not empty) or faces `internal`. A reactive
bridge acts when events happen (the old automation). Any other bridge waits for the far side to act (the
old trigger). The card layout and focus behavior follow this: reactive bridges have a dashed border, show
their Who in the header, and show `External:` (from `externalName`) under the divider; waiting bridges show
Location and their data presented / collected / metadata groups. See `isReactiveBridge` in `src/bridges.ts`.

## Fields

| Field | Meaning |
| --- | --- |
| `faces` | person, external or internal (required) |
| `actor` | the person on the far side (person bridges) |
| `observes` | data tables watched (reactive) |
| `externalName` | outside system called, shown as `External:` |
| `hostedExternally` | the page lives outside the product (kind label External Web Page) |
| `autoRedirect` | return URL such as Paystack success or failure (kind label Auto-Redirect URL) |
| `parents` | page names this control sits on |
| `fields` | grouped by `category`: presented, collected, metadata |

## Kind labels on cards

Derived, not stored: External Web Page, Auto-Redirect URL, Web Page, webpage components, Element On Mobile
App (waiting bridges); Internal Bridge and External Bridge (reactive bridges). The timeline row that held
the old Triggers is now **Bridges**.

## Migration

`samples/apex-bee.json` was converted in place: 7 triggers became person bridges (the Paystack checkout page
also sets `hostedExternally`), and 7 automations became external bridges (Paystack charge and the two
webhooks) or internal bridges (device cap, reconcile, poll, ops migration). Ids moved from `trg-…` and
`auto-…` to `bridge-…`.
