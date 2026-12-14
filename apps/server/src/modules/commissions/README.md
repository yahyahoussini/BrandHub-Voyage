# Module commissions

Who brings customers and what they earn: partners (mandoub, reseller agency, referrer, corporate account, staff), the rules that say
who earns what, the commission entries of each booking file, and the settlements that pay them. Both ways: **payable** = the agency
owes a partner or one of its own sellers; **receivable** = a supplier owes the agency (an airline's or a wholesaler's commission).

All addresses are under `/api`. Amounts are integers in centimes (`*_minor`), rates in basis points (`*_bp`, 500 = 5 %). Dates are
`YYYY-MM-DD`. Rows are returned as stored (snake_case); computed fields are named below. Lists answer `{ items, total }` and take
`q`, `limit`, `offset`. A commission is in the currency of its booking file; fixed amounts of rules and partner defaults are read in that currency.

## How a commission is computed

**Earners of a file**: its partner (`booking.partner_id`), its seller (`booking.sales_user_id`) and every supplier named on one of its
live lines. Each earner has at most one commission per file.

**Which rule** (one pure function, `compute.ts`): among the active rules that are valid on the day the file was confirmed (agency
calendar), are for this earner and whose scope matches the file, the winner is the one with the highest `priority`; then the most
specific scope (departure 4 > booking kind 2 > none 0, a kind of line adds 1); then a rule naming the earner over the rule for any
partner; then the newest. A payable rule naming nobody is for any partner sale (never for a seller). When no rule matches, a partner
falls back to their own default: `default_rate_bp` (a percentage of the sale) or `default_fixed_minor` (per traveller). No rule and
no default = no commission, no entry.

**What it is worth**:

| `basis` | amount | `basis_minor` of the entry |
|---|---|---|
| `percent_of_sale` | `rate_bp` × the sale: live lines without penalties, less the file's discount | the sale |
| `percent_of_margin` | `rate_bp` × (sale − costs), never negative | the margin |
| `fixed_per_pax` | `fixed_minor` × active adults and children (infants do not count) | the fixed amount |
| `fixed_per_booking` | `fixed_minor` | the fixed amount |

- A rule with `line_kind` looks only at the lines of that kind, with their share of the discount. A supplier's commission looks only at that supplier's lines.
- Costs of a file sold line by line (`alacarte`, `umrah_service`, `single_service`): the `cost_mad_minor` of its lines.
- Costs of a seat on a departure: the departure's costs that count (per kind: actual lines if any, else the budget) ÷ its confirmed
  travellers × the file's active travellers, plus the own cost of the file's lines. While the departure has no cost line the margin is unknown:
  the commission stays 0 and `notes` says why. Other files confirming later change the cost per traveller: use the departure recompute below.
- A file in another currency than the dirham: costs are brought to its currency at the newest recorded rate; without one, margin commissions stay 0 with a note.

## Life of an entry

`pending` (file confirmed, customer still owes) → `earned` (`earned_at`; the file's balance in `v_booking_balance` is 0 or less) →
`settled` (on a paid settlement). Back to `pending` when the balance rises again (a bounced cheque, a voided receipt, an added line).
`cancelled` when the file is cancelled (a kept cancellation fee earns nothing) or no rule applies any more.

The entries of a file are brought in line by one function (`sync.ts`), run by the booking hook (`onBookingEvent('commissions')` on
`confirmed`, `updated`, `traveller_cancelled`, `cancelled`, `completed`, `payment_changed`) and by the recompute endpoints. Running it again changes nothing.
Changing a rule or a partner's default does not touch existing files by itself: they follow at their next change or recompute.

**After a settlement was paid** (the choice the brief asks to describe): an entry on a paid settlement is never changed, and amounts
are never negative. When the file changes afterwards:
- **more is due** → a second entry carries the complement (`notes` starts with « Complément »); it lives like any entry;
- **less is due** (a traveller left, the file was cancelled) → the difference is a **deduction**: an entry with `is_deduction = true`,
  `status = 'cancelled'`, `basis = 'correction'`, `amount_minor` = what was paid in excess, `basis_minor` = what was settled.
  It follows the file while it is open (updated, or removed when nothing is to be deducted any more) and is **taken off the earner's
  next settlement**: `settlement_id` then says which one took it back.

Whoever adds up commissions: real commission of a file = non-cancelled entries − deductions (`totals.*.net_minor` below).
Columns added by migration `0161_commissions_corrections.sql`: `commission_entry.is_deduction`; `commission_settlement.paid_by`,
`cash_session_id`, `expense_id`, `voided_at`, `voided_by`, `void_reason`.

## Endpoints

### Partners

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/partners` | `commissions.read`, `commissions.manage` or `bookings.read` | `kind`, `active` (`true` / `false`; absent = all), `user_id`, `q` (name, phone, city) | partner rows plus `person_name`, `organisation_name`, `user_name`; active first, by name. Without a commissions permission `default_rate_bp`, `default_fixed_minor` and `notes` are left out |
| GET | `/partners/:id` | same | — | the partner, as in the list |
| POST | `/partners` | `commissions.manage` | `kind` (`mandoub`, `reseller_agency`, `referrer`, `corporate`, `staff`), `name`, `person_id?`, `organisation_id?`, `user_id?`, `phone?`, `city?`, `default_rate_bp?` (0–10000), `default_fixed_minor?`, `notes?` | the partner. A default rate **or** a default fixed amount, not both (400) |
| PATCH | `/partners/:id` | `commissions.manage` | any of the fields above (`null` clears) | the partner |
| POST | `/partners/:id/archive` | `commissions.manage` | — | the partner, `is_active: false`. An archived partner can no longer be put on a file; what they earned stays |
| POST | `/partners/:id/restore` | `commissions.manage` | — | the partner, `is_active: true` |
| DELETE | `/partners/:id` | `commissions.manage` | — | `{ ok, deleted, archived }`: removed when nothing refers to them; archived instead when a file, a rule, an entry or a settlement does |
| GET | `/partners/:id/statement` | `commissions.read` or `commissions.manage` | `from?`, `to?` (day the file was confirmed) | `{ partner, from, to, files, totals, settlements }` |

Statement: `files` = files the partner brought (confirmed, completed or cancelled), newest first: `booking_id`, `ref`, `kind`, `status`,
`currency`, `travel_start`, `travel_end`, `confirmed_on`, `customer_name`, `customer_phone`, `departure_code`, `departure_title`, `pax`,
`total_minor`, `paid_minor`, `refunded_minor`, `balance_minor`, `commission_pending_minor`, `commission_earned_minor`,
`commission_settled_minor`, `to_deduct_minor`, `deducted_minor`. `totals` = one line per currency: `currency`, `files` and `sales_minor`
(cancelled files left out), the five commission sums, `commission_due_minor` (earned − to deduct: what the next settlement would pay),
`customers_balance_minor` (what their customers still owe). `settlements` = their last 50 non-void settlements. A user limited to some branches sees those branches' files.

### Commission rules

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/commission-rules` | `commissions.read` or `commissions.manage` | `direction`, `partner_id`, `user_id`, `supplier_id`, `booking_kind`, `departure_id`, `active`, `q` (name) | rule rows plus `partner_name`, `user_name`, `supplier_name`, `departure_code`, `departure_title`; active first, by priority |
| GET | `/commission-rules/:id` | same | — | the rule |
| POST | `/commission-rules` | `commissions.manage` | `name`, `basis` (`percent_of_sale`, `percent_of_margin`, `fixed_per_pax`, `fixed_per_booking`), `rate_bp?` (percent bases), `fixed_minor?` (fixed bases), `direction?` (`payable` default, `receivable`), `partner_id?` or `user_id?` (payable; neither = any partner sale), `supplier_id?` (receivable, required), `booking_kind?`, `departure_id?`, `line_kind?` (any booking line kind except `penalty` and `discount`), `priority?` (−1000…1000, default 0), `valid_from?`, `valid_to?`, `is_active?` (default true) | the rule. It keeps only the value its basis uses (`rate_bp` or `fixed_minor`) |
| PATCH | `/commission-rules/:id` | `commissions.manage` | any of the fields above (`null` clears) | the rule, checked as a whole |
| DELETE | `/commission-rules/:id` | `commissions.manage` | — | `{ ok, deleted, deactivated }`: removed, or switched off when entries were computed with it |

### Entries

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/bookings/:id/commissions` | `commissions.read` or `commissions.manage` | — | `{ booking, items, totals }` |
| POST | `/bookings/:id/commissions/recompute` | `commissions.manage` | — (empty body) | `{ changed, booking, items, totals }`; `changed` = entries created, changed, cancelled or removed (0 when everything was right). Safe to repeat |
| POST | `/commission-entries/recompute` | `commissions.manage` | `departure_id` | `{ departure_id, bookings, bookings_changed, changed }`: every file of the departure recomputed (after its costs or its number of travellers changed). Safe to repeat |
| GET | `/commission-entries` | `commissions.read` or `commissions.manage` | `direction`, `status` (`pending`, `earned`, `settled`, `cancelled`: real commissions only), `partner_id`, `user_id`, `supplier_id`, `booking_id`, `departure_id`, `settlement_id`, `deductions` (`true` = deductions only, `false` = none), `settleable` (`true` = what the earner's next settlement would take: earned and not yet on a settlement, and open deductions), `from`, `to` (day earned), `q` (file ref, customer, earner) | `{ items, total, totals }`, newest first; `totals` = `[{ currency, direction, status, is_deduction, count, amount_minor }]` over the whole filter |
| GET | `/commission-entries/due` | `commissions.read` or `commissions.manage` | `direction`, `currency` (3 capitals), `q` (earner's name), `limit`, `offset` | `{ items, total, totals }`: what is to settle, one line per earner, direction and currency, added up by the server over every commission that waits (the `settleable` ones). Line: `{ earner_kind (partner, user, supplier), earner_id, earner_name, direction, currency, files, entries (commissions, deductions not counted), earned_minor, deductions_minor, due_minor (earned − deductions, negative when more is owed back than earned) }`; what the agency pays first, then the largest sum. `totals` = `[{ direction, currency, beneficiaries, due_minor }]` over the lines with something due (a line owed back waits, it does not lower the others). One line is what `POST /commission-settlements` takes for `{ direction, <earner>_id, currency }` |

An entry (item): the `commission_entry` row (`id`, `booking_id`, `direction`, `partner_id` / `user_id` / `supplier_id` (exactly one), `rule_id` (null = partner default or deduction),
`basis`, `basis_minor`, `rate_bp`, `amount_minor`, `status`, `earned_at`, `settlement_id`, `is_deduction`, `notes`, `created_at`, `updated_at`) plus `booking_ref`,
`booking_kind`, `booking_status`, `currency`, `departure_id`, `departure_code`, `travel_start`, `customer_name`, `partner_name`, `user_name`,
`supplier_name`, `earner_name`, `rule_name`, `settlement_number`, `settlement_status`.

`booking`: `id`, `ref`, `kind`, `status`, `currency`, `departure_id`, `total_minor`, `paid_minor`, `balance_minor`, `partner_id`, `partner_name`, `sales_user_id`, `sales_user_name`.
`totals`: `{ payable, receivable }`, each `{ pending_minor, earned_minor, settled_minor, to_deduct_minor, deducted_minor, net_minor }`
(`to_deduct` = deductions not yet taken back, `deducted` = taken back by a paid settlement, `net` = pending + earned + settled − both).

### Settlements

`status`: `draft` → `paid`; `void` is final (from draft or paid). One settlement is for one earner, one direction, one currency.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/commission-settlements` | `commissions.read` or `commissions.manage` | `direction`, `status`, `partner_id`, `user_id`, `supplier_id`, `from`, `to` (day paid, else day drawn up), `q` (number, earner, reference) | settlement rows (below, without `entries`), newest first |
| GET | `/commission-settlements/:id` | same | — | the settlement with `entries`: everything a printed statement needs |
| POST | `/commission-settlements` | `commissions.manage` | exactly one of `partner_id`, `user_id` (direction `payable`), `supplier_id` (direction `receivable`); `direction?` (default `payable`), `period_from?`, `period_to?` (day earned), `entry_ids?` (these entries instead of the period), `currency?` (only the files in this currency: one line of `/commission-entries/due`; not together with `entry_ids`), `notes?` | the draft: number `CM-YYYY-NNNNN` (sequence `settlement`), the earner's earned entries not yet on a settlement (amount > 0) **and every open deduction of the earner in the statement's currency**; `total_minor` = earned − deductions. A user limited to some branches settles only the commissions and deductions of files in those branches: an `entry_ids` entry of another branch reads as missing, and the rest waits for someone who sees it |
| POST | `/commission-settlements/:id/pay` | `commissions.manage` | `method` (`cash`, `cheque`, `transfer`, `card`, `offset`), `paid_on?` (default today, not in the future), `reference?`, `cash_session_id?` (cash only; default: the caller's open session) | the settlement, `status: paid`; its entries become `settled`, its deductions are taken back |
| POST | `/commission-settlements/:id/void` | `commissions.manage` | `reason` | the settlement, `status: void`, `entries: []`. Its commissions are `earned` again, its deductions open again, and each file is recomputed |

A settlement: the `commission_settlement` row (`id`, `number`, `direction`, `partner_id` / `user_id` / `supplier_id`, `period_from`, `period_to`, `total_minor`, `status`,
`paid_on`, `method`, `reference`, `paid_by`, `cash_session_id`, `expense_id`, `created_by`, `notes`, `voided_at`, `voided_by`, `void_reason`, `created_at`) plus `earner_kind`
(`partner`, `user`, `supplier`), `earner_name`, `earner_phone`, `earner_city`, `partner_kind`, `created_by_name`, `paid_by_name`, `voided_by_name`, `cash_desk_name`,
`currency`, `entries_count`, `earned_minor`, `deductions_minor` (the last four are null / 0 once void: a void settlement holds nothing).
`entries`: entries as above, commissions first then deductions, in the order the files were confirmed.

Paying:
- **cash** (payable only): written exactly as a cash expense of the money module: an `expense` row (category `commission`, label
  `Commission <number> — <earner>`, the session, the caller) and its `expense_out` movement of −total in the drawer. The session is the one
  named or the caller's own open one (someone else's needs `cash.supervise`); the drawer must be in the settlement's currency and hold the amount.
- **cheque / transfer / card**: recorded on the settlement (`reference`), no expense row and no bank movement is written.
- **offset**: nothing changes hands (deducted from what the earner owes the agency). The only way to close a settlement worth 0.
- While a settlement is a draft, its entries still follow their files: one that stops being earned leaves the draft and `total_minor` follows.

Voiding a settlement paid in cash returns the cash as an `adjustment` movement of +total (`Annulation du relevé <number> — <earner>`) in the session
open on the cash desk it left, and marks the expense voided (`expense.voided_at`). If the expense was already voided from the expenses screen, the cash is not returned twice.

## Rule codes (HTTP 422)

| code | meaning |
|---|---|
| `duplicate_partner` | an active partner of this kind already has this name (`partner_id`) |
| `rule_earner` | who the rule is for does not fit its direction: payable = a partner or a user (not both, no supplier); receivable = a supplier only |
| `rule_basis` | the value of the basis is missing: `rate_bp` for a percentage, `fixed_minor` for a fixed amount (`basis`, `missing`) |
| `rule_validity` | `valid_to` is before `valid_from` |
| `rule_scope` | `booking_kind` contradicts the kind of the departure named (`departure_kind`, `booking_kind`) |
| `earner_mismatch` | a payable settlement names a supplier, or a receivable one a partner or a user |
| `nothing_to_settle` | no earned commission is waiting for this earner (or the draft holds nothing any more: void it) |
| `negative_total` | more is to be taken back than is due: nothing can be settled until more is earned (`earned_minor`, `deductions_minor`) |
| `mixed_currencies` | the commissions are in several currencies: settle one currency at a time with `currency`, or with `entry_ids` (`currencies`) |
| `entry_not_settleable` | an entry cannot go on the settlement (`entry_id`, `reason`: `other_earner`, `deduction`, `already_in_a_settlement`, `not_earned`; or `missing` ids) |
| `zero_total` | the settlement is worth 0: only `offset` settles it |
| `bad_status` | the settlement is not a draft (pay) or is already void (void) (`status`) |
| `cash_not_supported` | a receivable settlement cannot be paid in cash from here |
| `currency_mismatch` | the cash desk is not in the settlement's currency (`expected`, `got`) |
| `no_open_session` | cash without an open session: the caller has none, or none is open on the desk a voided cash settlement was paid from (`cash_desk_id`) |
| `session_closed` | the cash session named is closed |
| `not_enough_cash` | the drawer does not hold the amount (`drawer_minor`, `requested_minor`) |

Other answers: 400 `validation` (bad body or query, both partner defaults, several earners on a settlement, a date in the future, a cash session on a
non-cash payment), 403 `forbidden` (permission, or someone else's cash session without `cash.supervise`), 404 `not_found` (also another agency's record,
or a file of a branch the caller does not work in).

## Journal actions

`partner.created`, `partner.updated`, `partner.archived`, `partner.restored`, `partner.deleted` · `commission_rule.created`, `commission_rule.updated`,
`commission_rule.deactivated`, `commission_rule.deleted` · on entries: `commission_entry.created`, `commission_entry.recomputed` (amount or terms),
`commission_entry.earned`, `commission_entry.pending`, `commission_entry.reopened`, `commission_entry.cancelled`, `commission_deduction.created`,
`commission_deduction.updated`, `commission_deduction.removed` · `commission_settlement.created`, `commission_settlement.paid`,
`commission_settlement.voided` · on the expense of a cash settlement: `expense.created`, `expense.voided`. Lines written by the booking hook carry the user who changed the file.

## Not built

- A partner paying back what they owe (deductions larger than what they earn): it waits for future commissions (`negative_total`).
- Editing a draft (adding or removing one entry): void it and draw it up again, with `entry_ids` if needed.
- Bank movements for settlements paid by cheque, transfer or card, and cash received from a supplier.
- Tiered rules (a rate that grows with the number of files brought) and rules with a currency of their own.
