# bookings — the booking file (dossier)

One file serves five kinds of sale. `umrah` and `organised_tour` are seats on a departure, priced from its grid
(tier × occupancy × pax type): one `booking_traveller` per person with `price_minor`, one `package` `booking_line` per traveller.
`alacarte`, `umrah_service` and `single_service` have no departure: they are made of free lines, each with a sale price and a cost;
their travellers are people only (no price).

Money never moves here: payments, refunds and the plan's endpoints belong to the money module. This module only writes the
default plan at confirmation (through `domain/schedule`) when the file has none.

## What every answer looks like

**The file** — `GET /bookings/:id` and every write on a file (create, patch, travellers, lines, discount, status actions) answer the
same object, so the screen replaces its copy and holds the new `version`:

| field | content |
|---|---|
| booking columns | the `booking` row as stored (`ref`, `kind`, `status`, `total_minor`, `discount_minor`, `version`, …) |
| `is_departure_sale` | true for `umrah` / `organised_tour` |
| `customer`, `organisation`, `partner`, `sales_user`, `branch`, `tier` | the linked records (identity fields only) or null |
| `departure` | id, kind, code, title, title_ar, status, destination_label, departs_on, returns_on, nights, capacity, currency, deposit_percent, balance_due_days_before, cancellation_policy, `days_before` (from the agency's today); null for free kinds |
| `travellers[]` | `booking_traveller` rows (active first, in the order they were added) + `tier_code`, `tier_name`, `person` {id, civility, sex, first_name, last_name, first_name_ar, last_name_ar, birth_date, nationality, cin, phone}, `passport` (the person's passport with the latest expiry: {id, number, issuing_country, issued_on, expires_on, verified_at} or null), `age_at_departure`, `cancellation` (fee proposal if this traveller were cancelled today, null when not active) |
| `lines[]` | `booking_line` rows by `sort_order` + `supplier_name`, `margin_minor` (= total_minor − cost_mad_minor; null on a package line, whose cost is the departure's) |
| `extras[]` | the departure's `departure_extra` rows (id, name, price_minor, cost_minor, per, is_optional, sort_order, service_catalog_id) + `booked_quantity` on this file; `[]` for free kinds. Extras bought are lines of kind `extra` with `details.departure_extra_id` |
| `tickets[]` | `ticket` rows + `line_label`, `traveller_name` |
| `documents[]` | `contract_document` rows without `snapshot` + `issued_by_name` |
| `balance` | from `v_booking_balance`: total_minor, paid_minor, pending_instrument_minor, refunded_minor, balance_minor; plus `overdue_minor`, `overdue_since` from `v_schedule_status` |
| `totals` | sale_minor (live lines, penalties apart), penalties_minor, discount_minor, total_minor, cost_mad_minor, margin_minor (null when the file is not in MAD, and on a seat on a departure: read the departure's P&L), margin_source (`file` or `departure`) |
| `cancellation` | what cancelling the file today would keep: {days_before, percent, base_minor, fee_minor, max_fee_minor}; null once cancelled/completed |
| `warnings[]` | never blocking, see below |

Cost fields (`cost_minor`, `cost_currency`, `fx_rate`, `cost_mad_minor`, `margin_minor`, on lines, extras and totals) are left out
for callers holding none of `bookings.write`, `departures.costs`, `finance.read`.

Writes that create or designate a row add its id beside the file: `traveller_id` (add, patch, price, cancel, replace → the successor),
`line_id` (add, patch, cancel) or `ticket_id` (add, patch).

**`version`** — every write moves `booking.version`. `PATCH /bookings/:id` requires the `version` last read; every other write on a
file accepts it (`version` in the body, `?version=` on DELETE) and checks it when sent. A stale one is `409 conflict` with
`details.current_version`. Documents (issue, sign, void) are not writes on the file: they take no `version` and do not move it.

**Branch scope** — lists and reads show the files of the caller's branches (and files without a branch); another branch's file is 404.

**Today** is the agency's calendar day (`agency.timezone`).

## Endpoints

### File

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| POST | `/bookings/price-preview` | `bookings.read` or `bookings.write` | `departure_id`, `tier_id?` (default tier), `travellers[]` {`pax_type?` (adult), `occupancy?` (required with a bed, 0 without), `tier_id?`}, `extras[]?` {`departure_extra_id`, `quantity?`} | No write. `departure`, `sellable`, `travellers[]` {index, pax_type, occupancy, tier_id, tier_code, tier_name, price_minor (null if not sold), not_sold}, `extras[]` {departure_extra_id, name, per, quantity, unit_price_minor, total_minor}, `not_sold` (any cell), `travellers_total_minor`, `extras_total_minor`, `total_minor` (sold cells only), `deposit_percent`, `balance_due_days_before`, `deposit_minor`, `balance_minor`, `balance_due_on`, `payment_plan[]` (what confirmation would write), `seats` {capacity, taken, left, needed, enough} |
| POST | `/bookings` | `bookings.write` (+ `bookings.discount` when `discount` is sent) | `kind` (required), `status?` `quote` (default) or `option`, `customer_person_id?`, `organisation_id?`, `partner_id?`, `sales_user_id?` (default: caller), `lead_id?`, `quote_valid_until?` (default: today + settings.quote_valid_days), `source?`, `notes?`, `internal_notes?`, `discount?` {amount_minor, reason}, `travellers[]?` {`person_id`, `pax_type?`, `occupancy?`, `tier_id?`, `share_group?`, `is_lead?`, `mahram_person_id?`, `notes?`, `age_override_reason?`}, `lines[]?` (line fields below + `person_id?` of one of the travellers). **Departure kinds**: `departure_id` (required), `tier_id?` (default tier of the travellers), `extras[]?` {`departure_extra_id`, `quantity?`, `person_id?`}; no travel dates. **Free kinds**: `travel_start?`, `travel_end?`, `destination_label?`; no departure, tier or extras; travellers carry no price | the file. `ref` from the `booking` sequence with settings.booking_ref_prefix; branch = the caller's home branch; dates, destination and currency of a departure file come from the departure |
| GET | `/bookings` | `bookings.read` | `q` (ref, customer name / phone / CIN / email, organisation name), `status` (one or several, comma-separated), `kind`, `departure_id`, `partner_id`, `sales_user_id`, `customer_person_id`, `from`, `to` (days), `date_field` `created_at` (default) or `travel_start`, `with_balance=true` (balance > 0 only), `limit`, `offset` | `{ items, total }`, most recent first; each item = booking row + `customer_name`, `customer_phone`, `departure_code`, `departure_title`, `sales_user_name`, `partner_name`, `pax_count` (active travellers), `paid_minor`, `refunded_minor`, `balance_minor` |
| GET | `/bookings/:id` | `bookings.read` | — | the file |
| PATCH | `/bookings/:id` | `bookings.write` | `version` (required), any of `notes`, `internal_notes`, `partner_id`, `sales_user_id`, `customer_person_id`, `organisation_id`, `quote_valid_until`, `source`, and for free kinds `travel_start`, `travel_end`, `destination_label` | the file. Notes can be changed in any status; the rest only while quote / option / confirmed; the customer only while quote / option. A new customer who travels on the file becomes its lead when it has none. Sending what is already stored writes nothing and keeps the version |

### Travellers

| method | address | permission | body | answers |
|---|---|---|---|---|
| POST | `/bookings/:id/travellers` | `bookings.write` | `person_id`, `pax_type?`, `occupancy?`, `tier_id?`, `share_group?`, `is_lead?`, `mahram_person_id?`, `notes?`, `age_override_reason?`, `version?` | the file + `traveller_id`. On a departure the seat is priced from the grid and gets its `package` line. A person cancelled earlier on this file takes their row back |
| PATCH | `/bookings/:id/travellers/:tid` | `bookings.write` | any of `pax_type`, `occupancy`, `tier_id`, `share_group`, `is_lead`, `mahram_person_id`, `notes`, `age_override_reason`, `version` | the file + `traveller_id`. A change of pax type, occupancy or tier re-prices from the grid (a price set by hand is lost). `is_lead: true` takes the lead from the others |
| POST | `/bookings/:id/travellers/:tid/price` | `bookings.discount` | `price_minor`, `reason`, `version?` | the file + `traveller_id`. Departure files only. Journalled with the grid price and the reason |
| POST | `/bookings/:id/travellers/:tid/cancel` | `bookings.cancel` | `reason`, `fee_minor?` (default: the proposal), `version?` | the file + `traveller_id`. The traveller's lines are cancelled; the fee kept becomes a `penalty` line and `cancel_fee_minor`; if the lead left, the customer (if travelling) or the first adult leads. Works on confirmed files and whatever the departure's status |
| POST | `/bookings/:id/travellers/:tid/replace` | `bookings.write` | `person_id`, `reason?`, `age_override_reason?`, `version?` | the file + `traveller_id` (the successor). Name change: the newcomer gets a **new traveller row** with the same seat, share group, lead flag, price and lines; the leaver's row stays, cancelled without fee, so papers, visa and room recorded for the leaver are never read as the newcomer's |

### Lines and discount

Line fields: `kind` (package, flight, hotel, visa, transfer, insurance, ziyara, guide, meal, train, excursion, ferry, car_rental, extra,
supplement, fee, other), `label`, `details` (object), `quantity` (> 0, two decimals), `unit_price_minor`, `cost_minor` (cost of the
whole line in `cost_currency`), `cost_currency`, `fx_rate` (1 unit = fx_rate MAD), `supplier_id`, `service_catalog_id`, `vat_regime`,
`vat_rate_bp`, `starts_on`, `ends_on`, `supplier_ref`, `sort_order`. `total_minor` = quantity × unit price; `cost_mad_minor` = cost × rate.
A `service_catalog_id` fills what is left out (kind, label, price, cost, VAT, supplier). A foreign cost without `fx_rate` takes the
agency's latest `fx_rate` row.

| method | address | permission | body | answers |
|---|---|---|---|---|
| POST | `/bookings/:id/lines` | `bookings.write` | either line fields (`kind` and `label` required unless a service gives them) + `traveller_id?`, or `departure_extra_id` + `quantity?` + `traveller_id?`; `version?` | the file + `line_id`. Without quantity, an extra priced per person and tied to nobody counts every active traveller |
| PATCH | `/bookings/:id/lines/:lid` | `bookings.write` | any line field, `traveller_id`, `status` (pending, confirmed, ticketed), `version?` | the file + `line_id`. `status` is the supplier's answer for a free line; `ticketed` is also set and lifted by the line's tickets |
| DELETE | `/bookings/:id/lines/:lid` | `bookings.write` | `?version=` | the file. Only while the file is a quote |
| POST | `/bookings/:id/lines/:lid/cancel` | `bookings.write` | `reason`, `version?` | the file + `line_id` (line status `cancelled`) |
| POST | `/bookings/:id/discount` | `bookings.discount` | `amount_minor` (0 removes it), `reason` (required when > 0), `version?` | the file |

### Status actions

| method | address | permission | body | answers |
|---|---|---|---|---|
| POST | `/bookings/:id/option` | `bookings.write` | `version?` | the file. quote → option; seats held until now + settings.option_hold_hours (`option_expires_at`); raises the work item `option_expiring` due at expiry |
| POST | `/bookings/:id/reopen-quote` | `bookings.write` | `version?` | the file. option → quote, seats freed |
| POST | `/bookings/:id/confirm` | `bookings.confirm` | `version?` | the file. quote or option → confirmed; `confirmed_at/by`; package and departure-extra lines become `confirmed`; writes the default plan (deposit % and balance days of the departure, else of the agency) when the file has no live instalment |
| POST | `/bookings/:id/cancel` | `bookings.cancel` | `reason`, `fee_minor?` (default: the proposal), `version?` | the file. quote / option / confirmed → cancelled; travellers and lines cancelled; `cancellation_fee_minor` = fee, carried by one `penalty` line; total = fee |
| POST | `/bookings/:id/complete` | `bookings.confirm` | `version?` | the file. confirmed → completed, once the trip has ended |

### Tickets

A ticket hangs on one line of the file and, when it is in one person's name, on that traveller. Fare and taxes are what the ticket
prints, for reference: no money moves. A line reads `ticketed` while it carries an issued ticket and `confirmed` again when none is left.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| POST | `/bookings/:id/tickets` | `bookings.write` | `booking_line_id`, `ticket_no` (3–40 characters), `traveller_id?` (default: the line's traveller), `airline?`, `pnr?`, `issued_on?` (default: today), `fare_minor?`, `taxes_minor?`, `status?` issued (default), void, refunded, exchanged, `notes?`, `version?` | the file + `ticket_id`. Only on a confirmed or completed file, on a line that is not cancelled |
| PATCH | `/bookings/:id/tickets/:kid` | `bookings.write` | any of `ticket_no`, `traveller_id`, `airline`, `pnr`, `issued_on`, `fare_minor`, `taxes_minor`, `status`, `notes`, `version` | the file + `ticket_id`. Also on a cancelled file (its tickets still have to be voided or refunded). Sending what is already stored writes nothing |
| GET | `/tickets` | `bookings.read` | `q` (ticket number, PNR, airline, file ref, traveller name), `status`, `booking_id`, `limit`, `offset` | `{ items, total }`, most recently issued first; each item = `ticket` row + `booking_id`, `booking_ref`, `booking_status`, `line_kind`, `line_label`, `traveller_name`, `customer_name`. Branch scope of the file applies |

### Documents

A document is issued with its own number — one sequence per kind and per year: quote `DV-2026-00001`, contract `CT-…`, voucher `VO-…`,
programme `PR-…` — and a `snapshot` of everything it prints, taken at that moment. The file, the customer or the departure may change
afterwards: the document reads the same. Print from `snapshot`, never from the live file.

| method | address | permission | body | answers |
|---|---|---|---|---|
| POST | `/bookings/:id/documents` | `bookings.write` | `kind` quote, contract, voucher or programme; `locale?` fr, ar, en (default: the agency's) | the document: id, booking_id, kind, number, issued_at, issued_by, issued_by_name, locale, signed_at, signed_by_name, attachment_id, voided_at, created_at, `snapshot`. Quote: file in quote / option / confirmed. Contract and programme: any status but cancelled; a contract needs a customer. Voucher: confirmed / completed |
| GET | `/bookings/:id/documents` | `bookings.read` | — | `{ items, total }`, newest first, without `snapshot` (same list as `documents[]` of the file) |
| GET | `/bookings/:id/documents/:did` | `bookings.read` | — | the document with its `snapshot` |
| POST | `/bookings/:id/documents/:did/sign` | `bookings.write` | `signed_by_name`, `signed_at?` (date-time with offset; default: now) | the document. Quotes and contracts only, once |
| POST | `/bookings/:id/documents/:did/void` | `bookings.write` | `reason` | the document with `voided_at`. Its number is never given again; a replacement takes the next one |

`snapshot` (costs, margins and suppliers are never in it):

| key | content |
|---|---|
| `kind`, `number`, `locale`, `issued_at`, `issued_on` (agency day), `issued_by` {id, full_name} | the document itself |
| `agency` | legal_name, trade_name, licence_type, licence_no, ice, rc, if_no, patente, cnss, address, city, phone, email, website, logo_attachment_id |
| `branch` | code, name, city, address, phone (null when the file has no branch) |
| `booking` | id, ref, kind, status, currency, travel_start, travel_end, destination_label, quote_valid_until, option_expires_at, confirmed_at, created_at, notes, sales_user_name, partner_name |
| `customer` | id, civility, first_name, last_name, first_name_ar, last_name_ar, cin, phone, email, address, city — or null |
| `organisation` | id, kind, name, ice, rc, if_no, address, city, contact_name, phone, email — or null |
| `travellers[]` | active travellers: id, person_id, is_lead, pax_type, occupancy, share_group, tier_code, tier_name, price_minor, age_at_departure, civility, sex, first_name, last_name, first_name_ar, last_name_ar, birth_date, nationality, `passport` {number, issuing_country, expires_on} or null |
| `departure` | id, kind, code, title, title_ar, destination_country, destination_label, season_label, departs_on, returns_on, nights, description, inclusions, exclusions, meeting_point, `tiers[]` {code, name, description} of the tiers bought — or null |
| `stays[]` | stays common to all tiers and those of the tiers bought: seq, city, check_in, check_out, nights, meal_plan, tier_code, hotel_name, hotel_stars, hotel_distance_m, hotel_distance_label, hotel_address |
| `flights[]` | outbound, internal, return: direction, seq, airline_name, flight_no, from_airport, to_airport, departs_at, arrives_at, baggage |
| `lines[]` | live lines: id, kind, label, details, quantity, unit_price_minor, total_minor, starts_on, ends_on, status, traveller_name |
| `totals` | sale_minor, penalties_minor, discount_minor, total_minor, paid_minor, balance_minor |
| `payment_plan[]`, `payment_plan_is_proposal` | seq, label, due_on, amount_minor: the file's live plan, or — when it has none yet — the plan confirmation would write (`true`) |
| `cancellation_policy[]` | the departure's scale {days_before, percent}, furthest step first; `[]` without a departure |
| `footer` | settings.document_footer |

Job `bookings.expire-options` (every 10 minutes; the function is `expireOptions`, exported by the module): options past `option_expires_at` go back to
`quote` with a journal line (`booking.option_expired`) and the `updated` event.

Events announced (`domain/hooks`): `created`, `updated` (any change to fields, travellers, lines, tickets, discount, option lifted or
expired), `optioned`, `confirmed`, `traveller_cancelled` (also on a name change, followed by `updated`), `cancelled`, `completed`.

## Rules

- **Who may sell on a departure**: a new file and a new option need the departure `open`. On a `closed` or `departed` departure,
  changes to an existing file (travellers, lines, discount, confirmation) need `bookings.confirm`; on any other status they are
  refused. Cancelling (a traveller or the file) is never blocked by the departure's status.
- **Pax type and age** at departure when the birth date is known: infant < 2, child (with or without bed) 2–11, adult ≥ 12.
  A holder of `bookings.confirm` keeps a different pax type by sending `age_override_reason` (journalled).
- **Occupancy**: `child_no_bed` and `infant` are 0; `adult` and `child_with_bed` are 1–6.
- **Capacity** counts bed-users (occupancy > 0) of confirmed/completed files and of unexpired options. Checked when a file becomes
  an option, when it is confirmed, and when a file that holds seats takes one more bed-user.
- **Lead**: an explicit `is_lead`, else the customer when the customer travels. Nobody else is chosen silently.
- **Cancellation fee**: the departure's `cancellation_policy` step with the highest percent among those whose `days_before` ≥ days
  left; applied to the sale after discount (file) or to the traveller's price (one traveller). Only a confirmed file can keep a fee
  (proposal and maximum are 0 before). The file's fee adds the penalties already kept for travellers cancelled earlier. The caller
  may send another `fee_minor`, up to `max_fee_minor`. Free kinds propose 0.

### ruleViolation codes (422)

| code | meaning |
|---|---|
| `bad_status` | the action is not allowed in the file's status (`details.status`, `details.allowed`) |
| `departure_not_open` | the departure is not open for sale, or no longer accepts changes from this caller (`details.departure_status`) |
| `kind_mismatch` | the file's kind is not the departure's kind |
| `tier_invalid` | the tier does not belong to the departure |
| `not_sold` | no price cell for this tier / occupancy / pax type |
| `occupancy_invalid` | occupancy does not fit the pax type |
| `pax_type_age` | pax type disagrees with the age at departure (`details.age`, `expected`, `overridable`) |
| `already_booked` | the person already travels on this departure in a live file, or is already on this file (`details.booking_ref`) |
| `departure_full` | not enough seats (`details.seats_left`, `capacity`, `taken`, `needed`) |
| `no_customer` | confirm, or issuing a contract: the file has neither a customer person nor an organisation |
| `no_travellers` | option / confirm on a departure file without an active traveller |
| `no_lines` | option / confirm on a free file without a live line |
| `no_lead` | confirm: travellers but no lead |
| `zero_total` | confirm: the file is worth nothing |
| `not_travelled_yet` | complete: the trip has not ended (`details.ends_on`) |
| `fee_too_high` | cancellation fee above what can be kept (`details.max_fee_minor`) |
| `last_traveller` | cancelling the only active traveller of a departure file: cancel the file instead |
| `traveller_cancelled` | the traveller is cancelled |
| `traveller_not_priced` | a traveller's price can be set only on a departure file |
| `dates_from_departure` | dates / destination of a departure file cannot be patched |
| `line_locked` | the line is a traveller's seat, a penalty or a discount, written by the module itself |
| `line_cancelled` | the line is cancelled (no change, no new ticket, no ticket issued again on it) |
| `line_has_tickets` | the line has issued tickets: void or refund them first (cancel the line, or take `ticketed` off by hand) |
| `ticket_duplicate` | this ticket number is already recorded and not void (`details.ticket_id`, `booking_ref`) |
| `document_voided` | the document was voided |
| `document_signed` | the document is already signed |
| `not_signable` | only quotes and contracts are signed by the customer |
| `extra_invalid` | the extra does not belong to the file's departure (or the file has no departure) |
| `discount_too_high` | the discount exceeds what is sold |
| `fx_rate_missing` | foreign cost without a rate, and none recorded for the agency |
| `partner_inactive`, `user_inactive`, `supplier_inactive`, `service_inactive` | the record named is archived / disabled |

Other refusals: `400 validation` (unknown field, missing departure_id, same person twice, dates out of order…), `403 forbidden`,
`404 not_found` (unknown id, other agency, other branch), `409 conflict` (stale `version`).

### Warnings (`warnings[]`, each `{ code, message, … }`)

| code | when | extra fields |
|---|---|---|
| `passport_missing` | an active traveller has no passport on record | traveller_id, person_id |
| `passport_no_expiry` | the passport has no expiry date | traveller_id, person_id, passport_id |
| `passport_expiring` | it expires less than settings.passport_min_validity_months after the return date | traveller_id, person_id, passport_id, expires_on, must_be_valid_until |
| `mahram_missing` | umrah / umrah_service, settings.mahram_required_under_age set: a woman younger than that at departure whose `mahram_person_id` is not an active traveller of the file | traveller_id, person_id, age, required_under_age |
| `balance_overdue` | an instalment is overdue | overdue_minor, overdue_since |
| `option_expiring` | the option expires within 24 hours (or has expired and the job has not run yet) | option_expires_at, hours_left |

Traveller warnings are computed while the file is quote / option / confirmed.

## The departure desk (for other modules)

`desk.ts` is what this module offers to a module that sells seats without being the bookings screen; today the import of a departure's traveller list in crm.
It is declared in `src/domain/hooks.ts` (`DepartureDesk`, `offerDepartureDesk`, `departureDesk()`), so nobody imports this module's files.

- `paxType(birthDate, departsOn, withBed)`: the passenger type the age bands of this module give (adult when the birth date is unknown).
- `look(ctx, departureId, wishes, personIds)`: the departure (`id, code, title, kind, status, departs_on, returns_on, currency, capacity`), `sellable` (status `open`), its `tiers`, `seats_left` (null without a capacity),
  for each wished seat its price from the price grid or a `problem` (`tier_missing`, `tier_invalid`, `not_sold`), and which of the given persons already travel on the departure (`booked`: person, file id, ref).
- `open(ctx, departureId, { customer_person_id, travellers, source, internal_notes })`: opens a quote file exactly as `POST /bookings` does (same rules, same journal lines, `bookings.write` required) and answers `{ id, ref, total_minor }`.

## Journal

Every state change writes one line on the file (`entity_type` `booking`): `booking.created`, `booking.updated`, `booking.traveller_added`,
`booking.traveller_updated`, `booking.traveller_price_set`, `booking.traveller_cancelled`, `booking.traveller_replaced`,
`booking.pax_type_overridden`, `booking.line_added`, `booking.line_updated`, `booking.line_deleted`, `booking.line_cancelled`,
`booking.discount_set`, `booking.optioned`, `booking.reopened`, `booking.option_expired` (by the job, no user), `booking.confirmed`,
`booking.cancelled`, `booking.completed`, `booking.ticket_added`, `booking.ticket_updated`, `booking.document_issued`,
`booking.document_signed`, `booking.document_voided`.

## Not built

- A departure's non-optional extras are not added to a new file by themselves: the screen sends them in `extras[]` of the request
  (the file's `extras[]` lists every extra of the departure with `is_optional`).
- Renewing an option in place: lift it (`reopen-quote`) and place it again.
- PDF rendering of documents: the module freezes the content; drawing the page is the screen's work.
