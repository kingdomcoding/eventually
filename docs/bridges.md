# Interfaces

A **interface** connects the system to something outside it, or one part of the system to another.
It replaces the two older card types, **trigger** and **automation**, which turned out to be the same
thing seen from two sides.

An interface does up to three things:

1. **Presents** information the system holds to the far side.
2. **Collects** information from the far side.
3. **Issues a command** in the system (an `issues` edge).

## Faces

`faces` says what sits on the far side:

| faces | Far side | Examples in ApexBee |
| --- | --- | --- |
| `person` | A human using a page, form or app | Window Opening Form, License Checkout Modal, Paystack Success Return Route |
| `external` | Another system's API, page or webhook | Paystack Payment Initiator, Paystack webhook, Monnify webhook |
| `internal` | Another part of this system, reacting to events through a view | Device cap, Billing reconcile, Billing poll, Ops migration |

## Reactive and waiting interfaces

An interface is **reactive** when it watches a view (`observes` is not empty) or faces `internal`. A reactive
interface acts when events happen (the old automation). Any other interface waits for the far side to act (the
old trigger). The card layout and focus behavior follow this: reactive interfaces have a dashed border, show
a `Context:` line (the actor) in the header, plus a second `Context:` line from `externalName` for the outside system called;
waiting interfaces show a `Context: <who>` line in the header. Every interface shows `Location:` under the name. Both group their fields by source. See `isReactiveBridge` in `src/bridges.ts`.

## Fields

| Field | Meaning |
| --- | --- |
| `faces` | person, external or internal (required) |
| `actor` | the person on the far side (person interfaces) |
| `observes` | data tables watched (reactive) |
| `externalName` | outside system called, shown as a `Context:` line |
| `hostedExternally` | the page lives outside the product (kind label External Web Page) |
| `appRoute` | one of the app's own routes that a page element calls (kind label App Route); linked from the element by a `calls` edge |
| `parents` | page names this control sits on |
| `fields` | everything the interface has, each with a `source` (below). Which ones cross is on its links |

## Where a field's value comes from

Every interface field has a `source`, and an interface card groups its fields by it. On the outside card, fields that
cross also carry a small source tag:

| source | Card label | Meaning |
| --- | --- | --- |
| `dataTable` | Gotten From Data Table | read from a data table in the system |
| `session` | Gotten From Session | read from the session (for example the user id) |
| `sessionSaved` | Saved To Session | put into the session by this interface, for a later route to read |
| `url` | Gotten From URL | from the page URL, path or query |
| `config` | Gotten From Configuration | a configured constant |
| `userInput` | Gotten From User Input | typed or chosen by a person |
| `externalApiResponse` | Gotten From External API Response | picked from what an outside API returns (e.g. the checkout URL and reference Paystack sends back) |

## Externals and links

An **external** is the person or outside system on the far side of an interface (`kind`: `person` or `system`).
Externals are **per slice**: every interface that faces outward has its own external, even when two interfaces face
the same person or system (two Subscriber externals, one per interface). That way each external shows only what
crosses in its own slice.

Externals sit in their own timeline row, **Outside Entities**, directly above their interface.

An interface connects to its external with an `exchangesWith` edge. The edge carries two lists of the interface's
field names: `presents` (shown to the external) and `collects` (taken from it). The external card shows those
fields named from the external's side: *Info Shown To User* and *Fields Collected From User* for a person,
*Data Sent To External System* and *Data Returned From External System* for a system, with *API* or *Webhook* in place of *System* for an External API or External Webhook. Interface cards have no presented / collected
groups: they only group fields by source (below). What crosses is read off the outside card.

System externals are named by the exact endpoint, page or webhook, not the company: Paystack Initialize
Transaction API Endpoint, Paystack Hosted Checkout Page, Paystack Webhook Events, Monnify Webhook Notifications.

Internal interfaces have no external and no link. The Paystack checkout page faces Paystack, which hosts it; the
learner who uses it stays as the interface's actor.

`scripts/seed-apex-bee-externals.mjs` creates the externals and links for the ApexBee sample and moves the old
presented / collected / metadata categories onto the links. Run it after the enrich and story scripts.

## Kind labels on cards

Derived, not stored: External Web Page, Web Page, Component In Web Page, Element On Mobile
App (waiting interfaces); Automation (reactive interfaces); User, External API, External Webhook and External System (externals). The timeline row that held
the old Triggers is now **Interfaces**.

## Migration

`samples/apex-bee.json` was converted in place: 7 triggers became person interfaces (the Paystack checkout page
also sets `hostedExternally`), and 7 automations became external interfaces (Paystack charge and the two
webhooks) or internal interfaces (device cap, reconcile, poll, ops migration). Ids moved from `trg-…` and
`auto-…` to `bridge-…`.
