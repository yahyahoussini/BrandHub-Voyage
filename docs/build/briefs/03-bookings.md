# Brief 03 — server module: bookings (the heart of the system)

Own: apps/server/src/modules/bookings/**, tests test/bookings*.test.ts.
Read first: db/migrations/0005_bookings.sql, 0004_departures.sql, 0002_crm.sql, 0011_views.sql, packages/shared/src/{enums,settings,money,permissions}.ts,
core/{http,db,errors}.ts, src/domain/{booking-total,schedule,sequence,hooks,jobs,work-items}.ts, test/helpers.ts (makeBooking shows the row conventions
you must keep: one booking_traveller per person with price_minor, one `package` booking_line per traveller).

One booking file serves five kinds of sale. `umrah` and `organised_tour` are seats on a departure, priced from the departure's grid
(tier × occupancy × pax type). `alacarte`, `umrah_service` and `single_service` have no departure: they are made of free lines (flight, hotel, visa,
transfer, insurance, fee…) each with a sale price and a cost.

Endpoints (permissions: bookings.read, bookings.write, bookings.confirm, bookings.cancel, bookings.discount):
- POST /bookings/price-preview: { departure_id, tier_id, travellers: [{ pax_type, occupancy, tier_id? }], extras? } → price per traveller from
  departure_price, cells not sold flagged (`not_sold`), total, deposit and balance per the departure's (else the agency's) deposit rule. No writes.
- POST /bookings: creates a quote (default) or an option. Departure kinds: departure_id, default tier_id, customer_person_id, travellers
  [{ person_id, pax_type, occupancy, tier_id?, share_group?, is_lead?, mahram_person_id? }], extras [{ departure_extra_id, quantity, traveller person_id? }],
  partner_id, discount, notes. Free kinds: customer, lines [{ kind, label, details, quantity, unit_price_minor, cost_minor, cost_currency, fx_rate,
  supplier_id?, service_catalog_id?, vat_regime }], optional travellers (people only, no pricing), travel_start/end, destination_label.
  ref from nextRef(db, 'booking', settings.booking_ref_prefix). branch = the user's home branch. sales_user = caller unless given.
- GET /bookings (filters: status, kind, departure_id, partner_id, sales_user_id, customer_person_id, from/to on created_at or travel_start, q on ref /
  customer name / phone, with_balance=true; branch scope; each row with customer name, pax count, total, paid and balance from v_booking_balance).
- GET /bookings/:id: booking, customer, travellers (with person identity and newest passport), lines, extras, tickets, documents, balance, `warnings`.
- PATCH /bookings/:id (notes, partner, sales user, dates/destination for free kinds, quote_valid_until) with `version` (409 on mismatch).
- Travellers: POST /bookings/:id/travellers, PATCH …/travellers/:tid (occupancy, tier, share_group, pax_type, mahram, is_lead → re-priced from the grid),
  POST …/travellers/:tid/price { price_minor, reason } (needs bookings.discount; audit), POST …/travellers/:tid/cancel { fee_minor?, reason } and
  POST …/travellers/:tid/replace { person_id } (name change: same seat and price, audit) — both for confirmed files too.
- Lines: POST/PATCH/DELETE /bookings/:id/lines (delete only while quote; afterwards cancel the line). POST /bookings/:id/discount { amount_minor, reason }
  (bookings.discount).
- Status actions: POST /bookings/:id/option (holds seats until now + settings.option_hold_hours), /confirm (bookings.confirm), /cancel (bookings.cancel)
  { reason, fee_minor? }, /complete, /reopen-quote (from option).
- Tickets: POST/PATCH /bookings/:id/tickets (traveller, line, airline, ticket number, PNR, issued_on, status), GET /tickets?q=.
- Documents: POST /bookings/:id/documents { kind: quote|contract|voucher|programme } → contract_document with its own number
  (nextRef scope = kind, prefixes DV / CT / VO / PR) and a frozen `snapshot` (agency identity and legal numbers, customer, travellers, departure, stays,
  flights, lines, totals, payment plan, cancellation scale, footer) so a printed contract never changes afterwards. GET list / one.
- Job `bookings.expire-options` (registerJob, every 10 minutes; export the function): options past option_expires_at go back to `quote`, with an audit line
  and the 'updated' event.

Rules (each refusal a ruleViolation with a stable code, listed in your README):
- A departure sells only while `open` (`departure_not_open`); closed/departed departures accept changes only from someone holding bookings.confirm.
- Price cell must exist for the tier/occupancy/pax type (`not_sold`). child_no_bed and infant have occupancy 0; pax type must agree with age at
  departure when birth_date is known: infant < 2, child 2–11, adult ≥ 12 (`pax_type_age`), overridable by holders of bookings.confirm with a reason.
- A person travels once per departure across active bookings (`already_booked`).
- Capacity: confirmed bed-users + bed-users held by unexpired options + this file ≤ departure.capacity, checked at option and at confirm
  (`departure_full`, with seats left). No overbooking switch.
- Confirm needs a customer, at least one active traveller for departure kinds or one line for free kinds, total > 0, and a lead traveller. On confirm:
  confirmed_at/by, default payment plan through buildDefaultSchedule/replaceSchedule when the file has no plan yet (deposit % and balance days from the
  departure, else agency settings; travel_start = departs_on), event 'confirmed'.
- Cancel: fee proposed from the departure's cancellation_policy by days before departure (percent of the file total; highest matching step), editable by
  the caller with a reason; free kinds default to 0. Sets cancellation_fee_minor, cancels travellers and lines, recomputeBookingTotal, event 'cancelled'.
  Cancelling one traveller of several works the same way on that traveller's price and keeps the file alive (event 'traveller_cancelled').
- Money never moves here: no payment, refund or schedule endpoint in this module (the money module owns them). Always call recomputeBookingTotal after
  touching lines, discount, travellers or status, and emitBookingEvent(ctx, id, …) after every change (created/updated/optioned/confirmed/…).
- `warnings` (never blocking): passport missing or expiring less than settings.passport_min_validity_months after the return date; a female traveller
  younger than settings.mahram_required_under_age without a mahram among the file's travellers (only when that setting is not null); balance overdue;
  option about to expire.
- Branch scope on lists and reads (branchClause). Optimistic `version` on every write to the booking row.

Tests: the full life of an Umrah file for a family of four in a quad room plus a child without bed (preview → quote → option → confirm → plan created →
cancel one traveller → cancel file with scale fee), each refusal above, capacity with options, option expiry job, a flight-only single_service with cost
and margin, an à la carte file with three lines, documents numbering and frozen snapshot, permissions (cashier cannot create, sales_agent cannot discount),
branch scope, isolation, version conflict.
