# Module `departures`

A departure is one group trip on fixed dates (an Umrah, an organised tour): its tiers, stays, flights, price grid, extras,
room inventory and staff, and its life from draft to completed.
All addresses are under `/api`. Reading needs `departures.read`, every change needs `departures.write`.
Field names are the table columns (`db/migrations/0004_departures.sql`, plus `0104_departures_baggage_cancellation.sql`).
Every change writes the journal on the departure (`entity_type` `departure`, `entity_id` the departure's id).

Conventions:

- Dates are `YYYY-MM-DD` and must exist in the calendar. Instants (`departs_at`, `arrives_at`) are ISO 8601 with their offset.
  Amounts are integers in minor units (`*_minor`), in the departure's `currency`.
- An optional text field sent as `""` is stored as `null`. In a `PATCH`, a field that is not sent is left as it is.
  A `PATCH` that changes nothing answers the current record and writes no journal line.
- Codes (`code` of a departure, of a tier) are stored in capitals: letters, digits, `.`, `-`, `_`, `/`, 40 at most.
- An id of another agency, of a departure in a branch the user does not work in, or one that does not exist: 404 `not_found`.
  A body that does not fit: 400 `validation`. A code already used: 409 `duplicate`. A rule refused: 422 with one of the codes below.
- A departure that is `completed` or `cancelled` is locked: every change to it or to its parts answers 422 `departure_locked`.
  `draft`, `open`, `closed` and `departed` departures can be edited.
- An `open` departure must stay sellable. A change that would leave it without a tier, without an adult price or without a
  capacity answers 422 `not_ready` (close it first).
- Costs (`cost_minor` of an extra, `cost_per_night_minor` and `cost_currency` of an inventory line) are left out of every answer
  for a user without `departures.costs`, and sending one of them without that permission answers 403 `forbidden`.

## The departure

`kind`: `umrah`, `organised_tour`. `status`: `draft`, `open`, `closed`, `departed`, `completed`, `cancelled` (changed only by `/status`).

Body fields: `kind`*, `code`*, `title`* (≤ 200), `departs_on`*, `returns_on`*, `title_ar`, `branch_id`, `destination_country`
(2 letters, stored in capitals), `destination_label`, `season_label`, `capacity` (0–10000 or null), `min_pax`, `currency`
(default: the agency's), `deposit_percent` (0–100; default: agency setting), `balance_due_days_before` (0–365; default: agency setting),
`cancellation_policy` (`[{ days_before, percent }]`, 12 steps at most, stored furthest first), `saudi_company_id`, `nusuk_contract_id`,
`visa_deadline`, `documents_deadline`, `description`, `inclusions`, `exclusions`, `meeting_point`, `notes`. (* required on create)

Umrah links: sending `nusuk_contract_id` alone also sets `saudi_company_id` to the contract's company; changing the company alone
drops a contract that belongs to another company; changing `kind` to `organised_tour` clears both.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/departures` | departures.read | query `q` (code, title, Arabic title), `kind`, `status` (one or several, comma separated), `from`, `to` (on `departs_on`, inclusive), `branch_id`, `order` (`desc` default, or `asc`, by `departs_on`), `limit` (≤ 500, default 50), `offset` | `{ items, total }`; each item is the departure row + the summary fields below + `price_from_minor` (lowest adult price or null) + `tier_count` |
| GET | `/departures/:id` | departures.read | — | the departure (detail, below) |
| POST | `/departures` | departures.write | the fields above | the created departure (detail), `status` `draft` |
| PATCH | `/departures/:id` | departures.write | any of the fields above | the updated departure (detail) |
| DELETE | `/departures/:id` | departures.write | — | `{ ok: true }`; only a draft without any booking file |
| POST | `/departures/:id/status` | departures.write | `to`*, `reason` (≤ 1000; required when `to` is `cancelled`) | the departure (detail) |
| POST | `/departures/:id/duplicate` | departures.write | `code`*, `departs_on`*, `title` | the new departure (detail), `status` `draft` |
| POST | `/departures/:id/reschedule` | departures.write | `departs_on`* | the moved departure (detail) |

**Detail** = the departure row + `saudi_company` (`{ id, name, is_active }` or null) + `nusuk_contract`
(`{ id, reference, season_label, starts_on, ends_on, status }` or null) + `tiers`, `stays`, `flights`, `prices` (raw rows), `extras`,
`inventory`, `staff` (each as its list endpoint answers it) + `summary` + `readiness`.

**Summary fields** (`summary` in the detail, flat on each list item): `capacity`, `pax_confirmed`, `pax_option`, `pax_quote`,
`beds_confirmed`, `bookings_confirmed`, `sold_minor`, `paid_minor`, `balance_minor`, `bookings_cancelled`, `to_refund_minor` (from
`v_departure_summary`), `beds_option_held`, `seats_left`. Heads and beds count live files. The money counts confirmed and completed
files and the cancelled files that keep a fee or still hold money: `sold_minor` adds their totals (a cancelled file's fee),
`paid_minor` what was received less refunds, `balance_minor` what customers still owe, `to_refund_minor` what is owed back to them. `seats_left` = `capacity` − `beds_confirmed` − `beds_option_held`, never below 0, and `null` when the departure has no
capacity. `beds_option_held` counts the active travellers with a bed (occupancy ≥ 1) of files in status `option` whose
`option_expires_at` is in the future; an option without an expiry date, an expired option and a quote hold nothing.

**Readiness** = `{ can_open, complete, items: [{ code, ok, blocking, message }] }`. `can_open`: every blocking item is ok.
`complete`: every item is ok. It is information on a draft and never stops it from being edited. Items, in this order:

| code | blocking | ok when |
|---|---|---|
| `tiers` | yes | the departure has at least one tier |
| `prices` | yes | at least one adult price is set |
| `capacity` | yes | `capacity` > 0 |
| `prices_every_tier` | no | every tier has an adult price |
| `stays` | no | for every tier, stays cover every night from `departs_on` to `returns_on` |
| `flights` | no | an outbound and a return flight are recorded |
| `inventory` | no | every stay has rooms held (`rooms_count` − `rooms_released` > 0) |
| `saudi_company` | no | Umrah only: the Saudi company is chosen |
| `nusuk_contract` | no | Umrah only: a Nusuk contract is chosen, `active`, and its dates cover the travel dates |
| `visa_deadline` | no | Umrah only: the visa deadline is set |

**Status** — allowed moves: `draft` → `open`, `cancelled`; `open` → `closed`, `cancelled`; `closed` → `open`, `departed`, `cancelled`;
`departed` → `completed`; nothing leaves `completed` or `cancelled`. Opening (from draft or closed) needs the three blocking
readiness items. `departed` is refused before `departs_on` and `completed` before `returns_on` (the agency's calendar day).
Cancelling needs a `reason`, is refused while a file in status `confirmed` or `completed` is on the departure (quotes and options do
not hold it back), and sets `cancelled_at`, `cancelled_by`, `cancel_reason`.

**Duplicate** copies the departure (any status) as a new draft under `code`, leaving on `departs_on`. Every date moves by the same
number of days: `returns_on`, `visa_deadline`, `documents_deadline`, stay dates, flight times (whole 24-hour days), inventory
`release_date`. Copied: the departure's fields (`title` unless given), tiers, price grid, stays, room inventory (`rooms_released`
back to 0), flights (without `pnr`), extras, staff, the departure's own document requirements. Not copied: booking files, costs
(`departure_cost`), rooming lists, the cancellation fields.

**Reschedule** moves a `draft`, `open` or `closed` departure to another `departs_on` with everything dated in it (same list as
duplicate, `rooms_released` and `pnr` kept). When quote, option or confirmed files are on the departure it raises one open work item
(`kind` `departure_rescheduled`, priority `high`, on the departure): the files' own travel dates and payment schedules are not changed.

## Tiers

Body fields: `code`*, `name`* (≤ 200), `description`, `sort_order` (0–10000; default: after the last one).

| method | address | permission | body | answers |
|---|---|---|---|---|
| GET | `/departures/:id/tiers` | departures.read | — | `{ items: tier[] }` by `sort_order`, `code` |
| POST | `/departures/:id/tiers` | departures.write | the fields above | the created tier |
| PATCH | `/departures/:id/tiers/:partId` | departures.write | any of the fields above | the updated tier |
| DELETE | `/departures/:id/tiers/:partId` | departures.write | — | `{ ok: true }`; its prices and its own stays go with it |

## Stays

A stay with `tier_id` null is for every tier; with a `tier_id` it is that tier's hotel for those nights.
Body fields: `check_in`*, `check_out`*, `city` (≤ 100; required unless `hotel_id` is given, then it defaults to the hotel's city),
`hotel_id`, `tier_id`, `meal_plan` (`RO` default, `BB`, `HB`, `FB`, `AI`), `notes`. `seq` is set by the server (add = last; see reorder).
`nights` is computed.

| method | address | permission | body | answers |
|---|---|---|---|---|
| GET | `/departures/:id/stays` | departures.read | — | `{ items: stay[] }` by `seq`; each stay + `tier_code`, `hotel_name`, `hotel_stars`, `hotel_distance_m` |
| POST | `/departures/:id/stays` | departures.write | the fields above | the created stay (as listed) |
| PATCH | `/departures/:id/stays/:partId` | departures.write | any of the fields above | the updated stay (as listed) |
| POST | `/departures/:id/stays/reorder` | departures.write | `ids`*: every stay id of the departure, once, in the wanted order | `{ items: stay[] }` renumbered 1…n |
| DELETE | `/departures/:id/stays/:partId` | departures.write | — | `{ ok: true }`; its inventory lines go with it, the others are renumbered |

## Flights

`direction`: `outbound`, `return`, `internal` (the table's values; there is no `inbound`).
Body fields: `direction`*, `from_airport`*, `to_airport`* (2–60; a 3-letter code is stored in capitals), `seq` (1–20; default: next in
its direction), `airline_supplier_id`, `airline_name` (default: the supplier's name), `flight_no` (≤ 12, capitals), `departs_at`,
`arrives_at`, `baggage` (free text, e.g. `2 x 23 kg`), `pnr` (group reference, ≤ 20, capitals), `seats_blocked`, `notes`.

| method | address | permission | body | answers |
|---|---|---|---|---|
| GET | `/departures/:id/flights` | departures.read | — | `{ items: flight[] }`, outbound then internal then return, by `seq`; each + `airline_supplier_name` |
| POST | `/departures/:id/flights` | departures.write | the fields above | the created flight (as listed) |
| PATCH | `/departures/:id/flights/:partId` | departures.write | any of the fields above | the updated flight (as listed) |
| DELETE | `/departures/:id/flights/:partId` | departures.write | — | `{ ok: true }` |

## Price grid

A cell is `{ tier_id, pax_type, occupancy, price_minor }`. `pax_type`: `adult`, `child_with_bed`, `child_no_bed`, `infant`.
`occupancy` (people per room) is 1–6 for `adult` and `child_with_bed`, and 0 for `child_no_bed` and `infant`.
A cell that is absent is "not sold". Writing the grid never touches booking files: they keep the price they were sold at.

| method | address | permission | body | answers |
|---|---|---|---|---|
| GET | `/departures/:id/prices` | departures.read | — | the grid (below) |
| PUT | `/departures/:id/prices` | departures.write | `cells`*: the whole grid (≤ 500 cells); cells not sent are removed | the grid |
| PATCH | `/departures/:id/prices` | departures.write | `tier_id`*, `pax_type`*, `occupancy`*, `price_minor`* (`null` removes the cell) | the grid |

Grid = `{ departure_id, currency, occupancies: [1,2,3,4,5,6], pax_types: [...], tiers: [{ tier_id, code, name, sort_order,
adult: [6 values], child_with_bed: [6 values], child_no_bed, infant }] }`. `adult[i]` is the price at occupancy `i + 1`.
A value is the amount, or `null` when the cell is not sold. Tiers are in `sort_order`.

## Extras

`per`: `person` (default), `booking`, `room`. `is_optional` false = every traveller pays it.
Body fields (all optional on create): `service_catalog_id`, `name` (≤ 200), `price_minor`, `cost_minor` (needs `departures.costs`),
`per`, `is_optional` (default true), `sort_order` (default: after the last one). With a `service_catalog_id`, a missing `name` is the
service's name, and missing `price_minor` / `cost_minor` are the service's defaults when the service is in the departure's currency
(otherwise price 0, no cost). Without a service, `name` is required (400).

| method | address | permission | body | answers |
|---|---|---|---|---|
| GET | `/departures/:id/extras` | departures.read | — | `{ items: extra[] }` by `sort_order`, name; each + `service_code`, `service_kind` |
| POST | `/departures/:id/extras` | departures.write | the fields above | the created extra (as listed) |
| PATCH | `/departures/:id/extras/:partId` | departures.write | any of the fields above | the updated extra (as listed) |
| DELETE | `/departures/:id/extras/:partId` | departures.write | — | `{ ok: true }` |

## Room inventory

One line per stay and room size. Line fields: `stay_id`*, `room_capacity`* (1–6), `rooms_count`* (rooms held from the hotel),
`rooms_released` (rooms handed back; default 0), `release_date` (day unsold rooms go back), `cost_per_night_minor`, `cost_currency`
(default `SAR`; both need `departures.costs`), `contract_id` (a supplier contract), `notes`.

| method | address | permission | body | answers |
|---|---|---|---|---|
| GET | `/departures/:id/inventory` | departures.read | — | `{ items: line[] }` by stay then room size; each + `stay_seq`, `stay_city`, `hotel_name`, `rooms_held` (`rooms_count` − `rooms_released`), `beds_held` |
| PUT | `/departures/:id/inventory` | departures.write | `items`*: the whole inventory (≤ 600 lines) | `{ items: line[] }` |

`PUT` replaces the inventory: a (stay, room size) pair that is not sent is removed; for a pair that already exists, an optional
field that is not sent keeps its value (send `null` or `""` to clear it); `items: []` clears everything.

## Staff

`role`: `group_leader`, `mourchid` (religious guide), `guide`, `doctor`, `assistant`.
Body fields: `role`*, and at least one of `user_id` (an active user of the agency), `person_id` (a person of the customer file),
`full_name` (a guide known by name only); `phone`, `notes`.

| method | address | permission | body | answers |
|---|---|---|---|---|
| GET | `/departures/:id/staff` | departures.read | — | `{ items: staff[] }` by role (order above); each + `user_name`, `person_name`, `display_name` |
| POST | `/departures/:id/staff` | departures.write | the fields above | the created assignment (as listed) |
| PATCH | `/departures/:id/staff/:partId` | departures.write | any of the fields above | the updated assignment (as listed) |
| DELETE | `/departures/:id/staff/:partId` | departures.write | — | `{ ok: true }` |

## Rule codes (422)

| code | meaning | `details` |
|---|---|---|
| `departure_locked` | the departure is completed or cancelled: nothing in it changes any more | `status` |
| `not_ready` | opening refused, or a change would leave an open departure without tier, adult price or capacity | `missing: [{ code, message }]` |
| `bad_status` | this status move is not allowed; deleting something other than a draft; rescheduling a departed, completed or cancelled departure | `from`, `to`, `allowed` (status) or `status` |
| `too_early` | `departed` before the departure day, or `completed` before the return day | `earliest` |
| `reason_required` | cancelling without a reason | — |
| `has_confirmed_bookings` | cancelling while confirmed files travel on the departure | `bookings` |
| `has_bookings` | changing `kind` or `currency`, or deleting, once any booking file exists | `bookings` |
| `departure_in_use` | deleting a draft that leads, supplier invoices, expenses… refer to | — |
| `capacity_below_sold` | capacity lower than the beds held by confirmed files and unexpired options | `held`, `capacity` |
| `bad_dates` | return before departure; a stay's check-out not after its check-in | — |
| `min_pax_over_capacity` | `min_pax` larger than `capacity` | — |
| `deadline_after_departure` | visa or documents deadline after the departure date | `field` |
| `bad_cancellation_policy` | two steps of the scale have the same `days_before` | — |
| `branch_not_allowed` | filing the departure under a branch the user does not work in | — |
| `umrah_only` | Saudi company or Nusuk contract on a departure that is not an Umrah | — |
| `not_saudi_company` | `saudi_company_id` is a supplier of another kind | `supplier_kind` |
| `not_nusuk_contract` | `nusuk_contract_id` is a contract of another kind | `contract_kind` |
| `contract_other_company` | the Nusuk contract belongs to another company than the one sent | `supplier_id` |
| `supplier_archived` | the Saudi company or the airline is archived | `id` (airline) |
| `stay_outside_trip` | a stay before `departs_on` or after `returns_on`; or new travel dates that would leave stays outside | `departs_on`, `returns_on` or `stays` |
| `stay_overlap` | two stays of the same tier scope share a night (a stay for every tier clashes with every stay) | `stay_id`, `check_in`, `check_out` of the stay in the way |
| `hotel_archived` | the hotel is archived | `id` |
| `bad_order` | reorder: `ids` is not exactly the departure's stays, each once | `expected` (the stay ids, current order) |
| `stay_in_use` | deleting a stay (or a tier with a stay) that has a rooming list | — |
| `stay_has_buses` | deleting a stay that has buses (module buses) | — |
| `tier_in_use` | deleting a tier that booking files or travellers use (cancelled ones included) | `bookings` |
| `bad_times` | a flight arrives before it leaves | — |
| `flight_outside_trip` | a flight time earlier than the day before `departs_on` or later than the day after `returns_on` (UTC days) | `departs_on`, `returns_on` |
| `bad_occupancy` | a price cell with an occupancy its traveller kind cannot have | `cells: [{ index, tier_id, pax_type, occupancy }]` |
| `duplicate_cell` | the same cell twice in one `PUT` | `index`, `tier_id`, `pax_type`, `occupancy` |
| `service_archived` | the price-list service is archived | `id` |
| `duplicate_line` | the same (stay, room size) twice in one inventory `PUT` | `index`, `stay_id`, `room_capacity` |
| `released_over_count` | more rooms handed back than held | `index`, `stay_id`, `room_capacity`, `rooms_count`, `rooms_released` |
| `staff_needs_identity` | an assignment without user, person or name | — |
| `already_assigned` | the same user, person or name twice in the same role | — |
| `user_inactive` | the user is deactivated | `id` |

## Journal actions

`departure.created`, `.updated`, `.deleted`, `.opened`, `.reopened`, `.closed`, `.departed`, `.completed`, `.cancelled`, `.duplicated`,
`.rescheduled`, `.tier_added` / `_updated` / `_deleted`, `.stay_added` / `_updated` / `_deleted`, `.stays_reordered`,
`.flight_added` / `_updated` / `_deleted`, `.prices_replaced`, `.price_set`, `.extra_added` / `_updated` / `_deleted`,
`.inventory_replaced`, `.staff_assigned` / `_updated` / `_removed`.

## Not built

- `/departures/:id/costs`, `/pnl` and rooming belong to other modules.
- No job moves a departure to `closed`, `departed` or `completed` by itself: the status is changed by a user.
- Changing the travel dates (`PATCH` or `/reschedule`) does not change the booking files' own `travel_start` / `travel_end` or their
  payment schedules; `/reschedule` raises a work item instead.
- `departure_cost` lines are not copied by `/duplicate`.
