# Module money

Customer side of the money: payment plans, receipts, cheques and LCN, refunds, cash desks and sessions, bank accounts and deposits,
expenses, customer invoices and credit notes.
All addresses are under `/api`. Amounts are integers in centimes (`*_minor`), dates are `YYYY-MM-DD`, instants ISO strings.
Rows are returned as stored (snake_case); computed fields are named below. Lists answer `{ items, total }` and take `q`, `limit`, `offset`.
A "day" in a `from`/`to` filter on an instant is a day in the agency's time zone.

## Conventions other modules rely on

- `cash_movement.amount_minor` is signed: positive = cash enters the drawer, negative = cash leaves it. Expected cash of a session = `opening_float_minor` + sum of its movements.
- A cash receipt of amount A with stamp duty D writes one `payment_in` movement of A + D; only A is allocated to bookings.
- "Paid" on a booking = allocations of receipts that are `valid` and whose paper is not `bounced` or `returned` (same rule as `v_booking_balance`).
- After every change to what a booking has been paid the module calls `emitBookingEvent(ctx, bookingId, 'payment_changed')`.
- The module reacts to the other booking events (`created`, `updated`, `optioned`, `confirmed`, `traveller_cancelled`, `cancelled`, `completed`) by bringing the plan back in line with the booking total. The same work is `POST /bookings/:id/schedule/sync`.
- An expense is never deleted once recorded: it is voided (`expense.voided_at`, `voided_by`, `void_reason`, added by migration `0105_money_expense_void.sql`). Whoever adds up expenses must leave out rows where `voided_at IS NOT NULL`.
- A cash expense writes `expense_out` movements linked by `expense_id`: −amount when it is paid, −(new − old) when its amount is corrected, +amount when it is voided (the reversing entry).
- Invoices and credit notes are stored with positive amounts; `kind` says which is which. Net invoiced on a booking = issued invoices − issued credit notes.
- `payment_allocation` rows are never deleted. When a plan changes, a row may be split in two (same receipt, same booking, same sum) so that each part points at one instalment.

## Endpoints

### Payment plan and account

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/bookings/:id/schedule` | `payments.read` | — | `{ booking_id, booking_ref, booking_status, currency, travel_start, booking_total_minor, plan_total_minor, in_sync, items }`; each item is a `payment_schedule` row (`id`, `schedule_id`, `seq`, `label`, `due_on`, `amount_minor`, `is_cancelled`, `notes`) plus `paid_minor`, `remaining_minor`, `status` (`due`, `partial`, `paid`, `overdue`, `cancelled`) from `v_schedule_status` |
| PUT | `/bookings/:id/schedule` | `payments.collect` or `bookings.write` | `lines: [{ id?, label, due_on, amount_minor (≥ 1), notes? }]` (max 36; `id` keeps an existing instalment), `allow_after_departure?` (default false) | the plan as GET. Lines are renumbered by due date; instalments not listed are removed; receipts are placed again, oldest instalment first |
| POST | `/bookings/:id/schedule/reset` | `payments.collect` or `bookings.write` | — | the plan as GET, rewritten to the default: deposit today + balance N days before travel (the departure's rule, else the agency's); one line when travel is too close; one line "Frais d'annulation" for a cancelled booking |
| POST | `/bookings/:id/schedule/sync` | `payments.collect` or `bookings.write` | — | the plan as GET plus `changed`. Safe to repeat: creates the default plan of a confirmed booking that has none, adds a rise of the total to the last instalment, cuts a drop from the end (emptied instalments become `is_cancelled`), leaves a cancelled booking with its fee only, and places receipts that sit on no instalment |
| GET | `/bookings/:id/account` | `payments.read` | — | `{ booking, customer, organisation, total_minor, paid_minor, pending_instrument_minor, refunded_minor, balance_minor, refundable_minor, schedule, plan_total_minor, plan_in_sync, receipts, refunds, invoices }`. `receipts`: one line per receipt with `allocated_minor` (its part on this booking) and `counts_as_paid`; `balance_minor` < 0 means the agency owes the customer |

### Receipts

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| POST | `/payments` | `payments.collect` | `payer_person_id?` or `payer_name` (one is required), `method` (`cash`, `cheque`, `lcn`, `transfer`, `card`, `bank_deposit`), `amount_minor` (≥ 1), `allocations: [{ booking_id, schedule_id?, amount_minor }]` (1–50), `received_at?` (not in the future), `cash_session_id?` (cash: defaults to the caller's open session), `bank_account_id` (required for `transfer`, `card`, `bank_deposit`; refused otherwise), `instrument_no`, `instrument_bank`, `instrument_holder`, `instrument_due_on` (all four required for `cheque` and `lcn`; refused otherwise), `reference?`, `notes?`. Header `Idempotency-Key` recommended | the `payment` row plus `total_collected_minor` (amount + duty), `allocations` (rows with `booking_ref`, `booking_status`, `destination_label`, `travel_start`, `schedule_label`, `schedule_due_on`), `balances` (per booking: `booking_id`, `booking_ref`, `booking_status`, `currency`, `total_minor`, `paid_minor`, `pending_instrument_minor`, `refunded_minor`, `balance_minor`) and `warnings` (`[{ code, message, booking_id, booking_ref, … }]`) |
| GET | `/payments` | `payments.read` | `method`, `status` (`valid`, `void`), `from`, `to` (day received), `booking_id`, `payer_person_id`, `cash_session_id`, `instrument_status`, `q` (receipt no, payer, instrument no) | payment rows plus `total_collected_minor`, `received_by_name`, `bookings: [{ booking_id, booking_ref, amount_minor }]`; most recent first |
| GET | `/payments/summary` | `payments.read` | `from`, `to` (required), `group` (`day` default, `method`, `user`, `branch`) | `{ from, to, group, items: [{ key, label, currency, count, amount_minor, stamp_duty_minor, collected_minor }], totals: [{ currency, count, amount_minor, stamp_duty_minor, collected_minor }] }`. Counts receipts that count as paid (void, bounced and returned excluded); `stamp_duty_minor` is the duty to declare for the period |
| GET | `/payments/:id` | `payments.read` | — | everything a printed receipt needs: the payment row, `total_collected_minor`, `received_by_name`, `voided_by_name`, `branch_name`, `agency` (`legal_name`, `trade_name`, `licence_type`, `licence_no`, `ice`, `rc`, `if_no`, `patente`, `cnss`, `city`, `address`, `phone`, `email`, `website`, `logo_attachment_id`, `document_footer`), `payer` (person or null), `cash_desk` (`id`, `name`), `bank_account` (`id`, `bank_name`, `label`, `rib`), `allocations`, `balances` (what each booking still owes), `bank_deposits`, `history` (journal lines) |
| POST | `/payments/:id/void` | `payments.void` | `reason` (3–500 characters) | the voided row (`status: void`, `void_reason`, `voided_by`, `voided_at`) with `allocations` and `balances`. Cash: writes a `payment_void` movement of −(amount + duty) in the session open on the same desk |

Receipt rules: number from the gapless sequence `receipt` with the agency's `receipt_prefix` (`R-2026-00001`). Cash: `stamp_duty_minor = percentOf(amount, stamp_duty_cash_bp)` when `stamp_duty_cash_enabled`. Cheque and LCN start `in_hand`.
A receipt that is not cash remembers the session its cashier had open, so the session sheet lists the paper taken during it.
An instalment named in an allocation takes what it has room for; the rest goes to the oldest open instalments.

Warnings (the receipt is created all the same):

| code | meaning |
|---|---|
| `cash_threshold` | this payer's valid cash on the booking has reached `settings.cash_alert_minor` (`cash_total_minor`, `threshold_minor`); a work item `cash_threshold` (high) is raised on the booking |
| `due_date_past` | the cheque or LCN falls due after the trip starts (`instrument_due_on`, `travel_start`) |

### Cheques and LCN

Life of the paper: `in_hand` → `deposited` (only through a bank deposit) → `cleared` or `bounced`; `in_hand` → `returned` (given back to the customer).
`in_hand` and `deposited` count as paid and are shown apart as `pending_instrument_minor`; `bounced` and `returned` stop counting, so the booking's balance reopens by itself.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/instruments` | `payments.read` or `cash.supervise` | `status` (`in_hand`, `deposited`, `cleared`, `bounced`, `returned`), `method` (`cheque`, `lcn`), `due_from`, `due_to`, `bank`, `q` (instrument no, payer, holder, receipt no) | `{ items, total, totals }`. Items: `id` (the payment), `receipt_no`, `method`, `payer_person_id`, `payer_name`, `amount_minor`, `currency`, `received_at`, `branch_id`, `instrument_no`, `instrument_bank`, `instrument_holder`, `instrument_due_on`, `instrument_status`, `bank_account_id`, `bank_account_label`, `deposited_on`, `bookings: [{ booking_id, booking_ref, amount_minor }]`; sorted by due date. `totals: [{ instrument_status, currency, count, amount_minor }]` over the whole filter. Void receipts are left out |
| POST | `/payments/:id/instrument-status` | `cash.supervise` | `to` (`cleared`, `bounced`, `returned`), `note` (required for `bounced` and `returned`) | the payment row plus `balances`. `bounced` raises an urgent work item `cheque_bounced` on the payment; `returned` obeys `would_overdraw` like a void |

### Bank deposits

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| POST | `/bank-deposits` | `cash.supervise` | `bank_account_id`, `kind` (`cash`, `cheques`), `deposited_on?` (default today, not in the future), `reference?`, `notes?`; cash: `amount_minor` (required), `cash_session_id?` (default: the caller's open session); cheques: `payment_ids` (1–200 cheque / LCN receipts that are `in_hand`) | the deposit slip: `bank_deposit` row plus `bank_name`, `bank_account_label`, `currency`, `user_name`, `item_count`, `bank_account` (`id`, `bank_name`, `label`, `rib`, `currency`), `cash_session` (`id`, `cash_desk_id`, `cash_desk_name`, `opened_by`, `status`) or null, `items` (`id`, `payment_id`, `receipt_no`, `method`, `payer_name`, `amount_minor`, `currency`, `received_at`, `instrument_no`, `instrument_bank`, `instrument_holder`, `instrument_due_on`, `instrument_status`). Cash writes a `deposit_to_bank` movement of −amount; cheques become `deposited` and remember the bank account; `total_minor` of a cheque slip is the sum of its papers |
| GET | `/bank-deposits` | `cash.supervise` or `finance.read` | `kind`, `bank_account_id`, `cash_session_id`, `from`, `to` (`deposited_on`), `q` (reference, account) | deposit rows plus `bank_name`, `bank_account_label`, `currency`, `user_name`, `item_count`; most recent first |
| GET | `/bank-deposits/:id` | `cash.supervise` or `finance.read` | — | the deposit slip as POST |

### Refunds

Life of a refund: `requested` → `approved` → `paid`; `requested` or `approved` → `rejected`. Number from the gapless sequence `refund`, prefix `RB` (`RB-2026-00001`).
A refund is limited to: paid − refunds already asked, approved or paid − what the booking owes (its total, or its cancellation fee once cancelled). The limit is checked at request, at approval and at payment.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/refunds` | `payments.read` | `status` (`requested`, `approved`, `paid`, `rejected`), `booking_id`, `q` (refund no, booking ref, reason) | refund rows plus `booking_ref`, `booking_status`, `requested_by_name`, `approved_by_name`, `paid_by_name`; most recent first |
| GET | `/refunds/:id` | `payments.read` | — | the refund row with the same names, `balance` (the booking's balance line) and `history` (journal lines) |
| POST | `/refunds` | `payments.refund_request` | `booking_id`, `amount_minor` (≥ 1), `reason` (3–500), `method?` (`cash`, `cheque`, `transfer`, `card`: the way the customer would like) | the refund as GET one, `status: requested`. Raises a work item `refund_to_approve` |
| POST | `/refunds/:id/approve` | `payments.refund_approve` | — | the refund, `status: approved`. Never by the person who asked. Raises a work item `refund_to_pay` (high) |
| POST | `/refunds/:id/reject` | `payments.refund_approve`; or `payments.refund_request` to withdraw one's own request while it is still `requested` | `reason` (3–500) | the refund, `status: rejected`, the reason in `notes` |
| POST | `/refunds/:id/pay` | `payments.collect` | `method` (`cash`, `cheque`, `transfer`, `card`), `cash_session_id?` (cash only; default: the caller's open session), `bank_account_id` (required unless cash), `reference?` | the refund, `status: paid`. Cash writes a `refund_out` movement of −amount. Calls `payment_changed` |

### Cash desks and sessions

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/cash-desks` | `cash.operate` or `cash.supervise` | `include_inactive?`, `branch_id?`, `q` | desk rows plus `branch_name`, `open_session` (`{ id, opened_by, opened_by_name, opened_at, opening_float_minor }` or null) |
| POST | `/cash-desks` | `cash.supervise` | `name`, `branch_id?` (default: the caller's branch), `currency?` (default: the agency's) | the desk |
| PATCH | `/cash-desks/:id` | `cash.supervise` | `name?`, `branch_id?`, `is_active?` | the desk. Switching off or moving needs no open session and another active desk left in the branch |
| POST | `/cash-sessions/open` | `cash.operate` | `cash_desk_id`, `opening_float_minor` (default 0) | the session sheet (see GET one) |
| GET | `/cash-sessions` | `cash.operate` or `cash.supervise` | `status` (`open`, `closed`), `cash_desk_id`, `opened_by` (supervisor only), `from`, `to` (day opened), `q` (desk, cashier) | session rows plus `cash_desk_name`, `currency`, `branch_id`, `opened_by_name`, `closed_by_name`, `expected_now_minor`. Own sessions only without `cash.supervise` |
| GET | `/cash-sessions/current` | `cash.operate` or `cash.supervise` | — | `{ session }`: the caller's open session as a sheet, or null |
| GET | `/cash-sessions/:id` | `cash.operate` or `cash.supervise` | — | the sheet: session row, `opened_by_name`, `closed_by_name`, `cash_desk`, `movements` (rows plus `user_name`, `receipt_no`, `payer_name`, `refund_no`, `expense_label`), `totals_by_kind` (`[{ kind, count, amount_minor }]`), `movements_total_minor`, `expected_now_minor` (float + movements), `cash_receipts` (`{ count, amount_minor, stamp_duty_minor }` of valid cash receipts), `paper_by_method` (`[{ method, count, amount_minor }]`), `paper_items` (cheques, LCN, transfers, cards taken during the session). Own session only without `cash.supervise` (403) |
| POST | `/cash-sessions/:id/float` | `cash.operate` or `cash.supervise` | `direction` (`in`, `out`), `amount_minor` (≥ 1), `note` (required) | `{ movement, expected_now_minor }`; writes `float_in` (+) or `float_out` (−) |
| POST | `/cash-sessions/:id/close` | `cash.operate` or `cash.supervise` | `counted_minor`, `notes?` (required when the count differs) | the sheet, closed: `expected_minor`, `counted_minor`, `variance_minor` (counted − expected) stored. Only the opener or a supervisor. A variance raises a work item `cash_variance` (high) |

### Bank accounts

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/bank-accounts` | any of `finance.read`, `finance.write`, `payments.read`, `payments.collect`, `cash.supervise` | `include_inactive?`, `currency?`, `q` | account rows |
| GET | `/bank-accounts/:id` | same | — | the account |
| POST | `/bank-accounts` | `finance.write` | `bank_name`, `label`, `rib?` (RIB or IBAN, spaces removed), `currency?` (default: the agency's) | the account |
| PATCH | `/bank-accounts/:id` | `finance.write` | `bank_name?`, `label?`, `rib?`, `currency?`, `is_active?` | the account. Accounts are switched off, never deleted |

### Expenses

What the agency spends outside supplier invoices. An expense is corrected with PATCH and taken back with a void; it is never deleted.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/expenses` | `finance.read` or `finance.write` | `category`, `method`, `state` (`live` default, `voided`, `all`), `branch_id`, `supplier_id`, `departure_id`, `cash_session_id`, `from`, `to` (`paid_on`), `q` (label, notes) | `{ items, total, totals }`. Items: `expense` rows plus `is_voided`, `user_name`, `voided_by_name`, `branch_name`, `supplier_name`, `departure_code`, `departure_title`, `bank_account_label`, `cash_desk_name`, `cash_session_status`; most recent `paid_on` first. `totals: [{ currency, count, amount_minor }]` over the whole filter, voided expenses left out |
| GET | `/expenses/:id` | `finance.read` or `finance.write` | — | one expense as in the list |
| POST | `/expenses` | `finance.write` | `category` (`rent`, `salaries`, `utilities`, `marketing`, `transport`, `office`, `taxes`, `bank_fees`, `commission`, `supplier`, `other`; default `other`), `label`, `amount_minor` (≥ 1), `method` (`cash`, `cheque`, `transfer`, `card`), `paid_on?` (default today, not in the future), `currency?`, `cash_session_id?` (cash only; default: the caller's open session), `bank_account_id?` (not for cash), `branch_id?` (default: the desk's branch, else the caller's), `supplier_id?`, `departure_id?`, `notes?` | the expense. Cash: the currency is the desk's, the drawer must hold the amount, and an `expense_out` movement of −amount is written |
| PATCH | `/expenses/:id` | `finance.write` | `category?`, `label?`, `amount_minor?`, `paid_on?`, `bank_account_id?` (not for cash), `branch_id?`, `supplier_id?`, `departure_id?`, `receipt_attachment_id?` (a file uploaded on this expense through the files module), `notes?` | the expense. The amount of a cash expense changes only while its session is open (opener or supervisor): the difference is one more `expense_out` movement. Method, currency and session never change: void and enter again |
| POST | `/expenses/:id/void` | `finance.write` | `reason` (3–500) | the expense with `is_voided: true`, `voided_at`, `voided_by`, `void_reason`. Cash: a reversing `expense_out` movement of +amount in the session open on the same desk |

### Invoices and credit notes

An invoice is a numbered, frozen document for one booking: `snapshot` holds everything it shows and is never rewritten. There is no route that edits or removes an
issued invoice; it is taken back, in full or in part, by a credit note. Dated the agency's day of issue (never back-dated), numbered at the very end of the
request from the gapless sequences `invoice` (agency's `invoice_prefix`: `F-2026-00001`) and `credit_note` (prefix `AV`: `AV-2026-00001`), in the year of that date.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| POST | `/invoices` | `finance.write` or `payments.collect` | `booking_id`, `lines?: [{ label, quantity? (default 1, two decimals), unit_price_minor (negative for a reduction), vat_rate_bp? }]` (1–200), `vat_regime?` (`margin`, `standard`, `exempt`, `out_of_scope`; only with `lines`, or for a cancellation fee), `notes?`. Header `Idempotency-Key` recommended | the invoice as GET one plus `warnings`. Without `lines`: the booking's live lines and its discount; a cancelled booking: one line for the fee it keeps. Customer: the booking's organisation, else the person who booked |
| POST | `/invoices/:id/credit-note` | `finance.write` | `reason` (3–500), `amount_minor?` (default: what is left of the invoice) | the credit note as GET one (`kind: credit_note`, `related_invoice_id`). Its snapshot names the parties as the invoice did |
| GET | `/invoices` | `payments.read` or `finance.read` | `kind` (`invoice`, `credit_note`), `booking_id`, `vat_regime`, `from`, `to` (`issued_on`), `q` (number, booking ref, customer name) | `{ items, total, totals }`. Items: invoice rows without `snapshot`, plus `booking_ref`, `customer_name`, `issued_by_name`, `related_number`, `credited_minor`; most recent first. `totals: [{ kind, currency, count, total_ht_minor, vat_minor, total_ttc_minor }]` over the whole filter |
| GET | `/invoices/:id` | `payments.read` or `finance.read` | — | the invoice row with `snapshot`, `booking_ref`, `issued_by_name`; an invoice adds `credit_notes` (`id`, `number`, `issued_on`, `total_ht_minor`, `vat_minor`, `total_ttc_minor`, `status`, `reason`), `credited_minor`, `remaining_minor`; a credit note adds `related_invoice` (`id`, `number`, `issued_on`, `total_ttc_minor`, `status`) |

`snapshot`: `agency` (`legal_name`, `trade_name`, `licence_type`, `licence_no`, `ice`, `rc`, `if_no`, `patente`, `cnss`, `address`, `city`, `phone`, `email`, `website`),
`customer` (`type: organisation` with `name`, `ice`, `rc`, `if_no`, `address`, `city`, `contact_name`; or `type: person` with `name`, `civility`, `address`, `city`),
`booking` (`id`, `ref`, `kind`, `status`, `destination_label`, `travel_start`, `travel_end`, `departure_code`, `departure_title`, `traveller_count`),
`lines` (`label`, `quantity`, `unit_price_minor`, `total_minor`, and `vat_rate_bp` under the standard regime), `vat`, `totals`, `notes`, `footer`, `issued_by_name`;
a credit note also has `reason` and `related_invoice`.

VAT on the document, one regime per invoice:

| regime | `vat` | `totals` | columns |
|---|---|---|---|
| `margin` | `{ regime, mention, shown: false, breakdown: [] }`; the mention cites the travel agencies' margin regime (CGI art. 125 quater) | `{ total_ttc_minor }` only | `total_ht_minor = total_ttc_minor`, `vat_minor = 0`: the VAT on the margin is the agency's own computation and is not on the document |
| `standard` | `{ regime, mention: null, shown: true, breakdown: [{ rate_bp, ht_minor, vat_minor, ttc_minor }] }`; prices include tax, HT = TTC × 10000 / (10000 + rate) to the centime per rate; the booking's discount is shared between the rates | `{ total_ht_minor, vat_minor, total_ttc_minor }` | sums of the breakdown |
| `exempt`, `out_of_scope` | as `margin`, with their own mention | `{ total_ttc_minor }` | as `margin` |

A partial credit note under the standard regime is shared between the rates of the invoice; the credit note that takes the rest takes exactly what is left at
each rate, so an invoice and its credit notes cancel out to the centime, tax included and tax apart.

Warnings (the invoice is issued all the same): `agency_ice_missing` (the agency has no ICE on record), `customer_ice_missing` (the organisation invoiced has none).

### Receipts taken offline

A payment taken on a device without the connection reaches `POST /payments` later with the headers of the offline module (`apps/server/src/modules/offline/README.md`): `X-Offline-Receipt` is the provisional number printed on the paper receipt (`ABCDE-1`, the device's code and its own count). The payment gets the agency's next legal `receipt_no` as any other, and keeps `offline_receipt_no`, `offline_device_id` and `offline_at` (when it was taken; `received_at` defaults to it). A provisional number is recorded once per agency (422 `offline_receipt_taken`, details `receipt_no`); the list's search finds a payment by either number.

## Rule codes (HTTP 422)

| code | meaning |
|---|---|
| `schedule_total_mismatch` | the instalments do not add up to the booking total (`booking_total_minor`, `lines_total_minor`) |
| `due_after_departure` | an instalment falls after the trip starts and `allow_after_departure` was not sent |
| `allocation_mismatch` | the allocations do not add up to the amount received |
| `over_allocation` | a booking would receive more than it still owes; a cancelled booking only takes its cancellation fee (`balance_minor`, `requested_minor`) |
| `booking_not_payable` | the booking is a quote or an option: confirm it first (confirming writes the payment plan the money lands on) |
| `schedule_not_in_booking` | the instalment named in an allocation is not a live instalment of that booking |
| `currency_mismatch` | bookings of different currencies on one receipt, or a cash desk / bank account in another currency than the money |
| `no_open_session` | cash without an open session: the caller has none (receipt, refund, expense), or none is open on the desk a voided receipt or a voided cash expense belongs to |
| `session_closed` | the cash session named is closed; also: the amount of a cash expense cannot change once its session is closed |
| `bank_account_inactive` | the bank account is switched off |
| `bank_account_in_use` | money was already recorded on the account: its currency cannot change |
| `bad_status` | the action does not fit the record's status (receipt already void, session already closed, expense already voided, paper that cannot make this move: `details.from`, `details.to`) |
| `instrument_not_in_hand` | the cheque or LCN has left the drawer: its receipt can no longer be voided, nor the paper put on a deposit slip (`instrument_status`) |
| `would_overdraw` | voiding (or giving back) this receipt would leave the booking with less paid than refunds already asked, approved or paid |
| `not_an_instrument` | the receipt is not a cheque or an LCN |
| `refund_too_high` | more than what can be refunded on the booking (`refundable_minor`, `requested_minor`, `paid_minor`, `refunds_minor`, `owed_minor`) |
| `four_eyes` | a refund is approved by someone other than the person who asked for it |
| `funds_not_cleared` | paying this refund would give back a cheque or an LCN that has not cleared yet (`cleared_minor`, `pending_instrument_minor`) |
| `session_already_open` | a session is already open on this cash desk (`cash_session_id`, `opened_by`) |
| `user_session_already_open` | the caller already has an open session on another desk |
| `desk_inactive` | the cash desk is switched off |
| `session_open` | the desk cannot be moved or switched off while a session is open on it |
| `last_desk_of_branch` | the only active desk of a branch cannot be moved or switched off |
| `not_enough_cash` | the drawer does not hold the cash asked for (`drawer_minor`, `requested_minor`) |
| `variance_needs_note` | the count differs from the expected cash and no note explains it (`expected_minor`, `counted_minor`, `variance_minor`) |
| `attachment_not_of_expense` | the file named as receipt was not uploaded on this expense |
| `booking_not_invoiceable` | the booking is not confirmed yet, or owes nothing (a cancelled booking that keeps no fee) (`status`, `owed_minor`) |
| `mixed_vat_regime` | the booking holds services under several VAT regimes: one invoice per regime, with `lines` and `vat_regime` (`regimes`) |
| `nothing_to_invoice` | the lines of the invoice do not add up to an amount above zero |
| `over_invoiced` | invoices minus credit notes would exceed what the booking owes (`owed_minor`, `invoiced_minor`, `credited_minor`, `remaining_minor`, `requested_minor`) |
| `not_an_invoice` | a credit note is issued against an invoice, not against another credit note |
| `credit_note_too_high` | more than what is left of the invoice after its earlier credit notes (`invoice_minor`, `credited_minor`, `remaining_minor`, `requested_minor`) |

Other answers: 400 `validation` (bad body, method-specific fields missing or misplaced, see `details.issues`), 403 `forbidden` (permission, or someone else's cash session without `cash.supervise`), 404 `not_found` (also for another agency's or another branch's record), 409 `conflict` (an `Idempotency-Key` reused for a different request).

## Journal actions

`schedule.replaced`, `schedule.reset`, `schedule.synced` (on the booking) · `payment.created`, `payment.voided`, `payment.instrument_deposited`, `payment.instrument_cleared`, `payment.instrument_bounced`, `payment.instrument_returned` · `bank_deposit.created` · `refund.requested`, `refund.approved`, `refund.rejected`, `refund.paid` · `cash_desk.created`, `cash_desk.updated` · `cash_session.opened`, `cash_session.float_in`, `cash_session.float_out`, `cash_session.closed` · `bank_account.created`, `bank_account.updated` · `expense.created`, `expense.updated`, `expense.voided` · `invoice.issued`, `credit_note.issued` (both on entity `invoice`).

## Not built

- Undoing a bank deposit (a slip entered by mistake cannot be taken back; cheques on it stay `deposited`).
- Receipts by method `online`: the value exists for a payment gateway, no route takes one.
- Putting a bounced cheque back in the drawer to present it again: a new receipt is taken instead.
- Invoices outside a booking, pro-forma or draft invoices, and voiding an invoice (the statuses `draft` and `void` are never used: a credit note is the only way back).
- The amount in words on an invoice, and any PDF: the routes give the data a print view needs.
- Changing the method, the currency or the cash session of an expense (void it and enter it again).
