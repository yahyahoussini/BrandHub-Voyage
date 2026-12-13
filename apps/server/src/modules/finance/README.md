# Module finance

The supplier side of money and what the agency earns: exchange rates, the costs of a departure (budget and actual), supplier invoices
and payments, supplier statements, payables by age, and the profit reads (P&L of a departure, margin of a file sold line by line, profit report).
All addresses are under `/api`. Amounts are integers in centimes (`*_minor`); `*_mad_minor` is always dirhams. Dates are `YYYY-MM-DD`.
Rows are returned as stored (snake_case); computed fields are named below. Lists answer `{ items, total }` and take `q`, `limit`, `offset`.
"Today" is the agency's calendar day (`agency.timezone`).

Customer receipts, refunds, cash desks and sessions, bank accounts, expenses and customer invoices belong to the money module.

## Conventions other modules rely on

- A rate is "1 unit of the currency = `rate` MAD" (`fx_rate.rate_to_mad`, `fx_rate` on documents). The dirham is always 1.
- A document keeps the rate it was booked at. Where a rate may be left out (`fx_rate?`), the newest `fx_rate` row on or before the
  document's day is taken; with none recorded the answer is 422 `no_fx_rate`.
- A supplier payment is never deleted and never negative: a wrong one is **reversed** (`supplier_payment.reversed_at`, `reversed_by`,
  `reverse_reason`, added by migration `0160_finance_supplier_reversal.sql`). Whoever adds up supplier payments must leave out rows
  where `reversed_at IS NOT NULL`.
- A supplier invoice is voided, never deleted: `status = 'void'` with `voided_at`, `voided_by`, `void_reason` (same migration).
- A supplier paid in cash writes one `cash_movement` of kind `supplier_payment_out`, amount −paid, whose `note` is
  `Paiement fournisseur <payment id> · <supplier name> · <reference>`. Its reversal writes one `adjustment` movement of +paid
  (`Annulation du paiement fournisseur <payment id> · …`) in the session open on the same cash desk.
- Costs of a departure that count in every profit figure: per kind of cost, the actual lines (`is_actual = true`) when the kind has
  at least one, else its budget lines.

## Endpoints

### Exchange rates

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/fx-rates` | `finance.read` | `currency`, `from`, `to` (on `valid_on`), `q` (currency, source) | `fx_rate` rows, newest day first |
| GET | `/fx-rates/latest` | `finance.read` | `currency` (required), `on?` (default today) | `{ id, currency, rate_to_mad, valid_on, source, on }`: the newest rate on or before `on`. `MAD` always answers `rate_to_mad: 1` (`id: null`, `source: "fixed"`). 404 when no rate is recorded by then |
| POST | `/fx-rates` | `finance.write` | `currency` (3 capitals, not `MAD`), `rate_to_mad` (> 0), `valid_on?` (default today), `source?` | the `fx_rate` row. One rate per currency and day: the same currency and day again replaces the rate and the source |
| DELETE | `/fx-rates/:id` | `finance.write` | — | `{ ok: true }`. Documents keep the rate they were booked at |

### Costs of a departure

`kind`: `flight`, `hotel`, `visa`, `transfer`, `guide`, `ziyara`, `insurance`, `meal`, `marketing`, `other`.
`basis`: `per_pax`, `per_room_night`, `fixed`. `total_mad_minor` = round(`unit_cost_minor` × `quantity`) × `fx_rate`, always computed by
the server. Costs can be written whatever the departure's status (bills arrive after the return).

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/departures/:id/costs` | `departures.costs` | — | `{ departure: { id, code, title, status }, pax_confirmed, items, totals }`. Items: `departure_cost` rows plus `supplier_name`, budget lines first, then by kind. `totals`: `{ estimated_mad_minor, actual_mad_minor, effective_mad_minor, by_kind: [{ kind, estimated_mad_minor, actual_mad_minor, effective_mad_minor, source }] }` with `source` `actual` or `estimated` (what counts for that kind) |
| POST | `/departures/:id/costs` | `departures.costs` | `kind`, `label`, `unit_cost_minor` (≥ 0), `basis?` (default `fixed`), `currency?` (default `MAD`), `fx_rate?`, `quantity?` (≥ 0, two decimals; default 1, or the confirmed travellers for `per_pax`), `supplier_id?`, `is_actual?` (default false), `notes?` | the `departure_cost` row |
| PATCH | `/departures/:id/costs/:costId` | `departures.costs` | any of the fields above | the row, total recomputed. A new currency without `fx_rate` takes the newest recorded rate; otherwise the line keeps its rate |
| DELETE | `/departures/:id/costs/:costId` | `departures.costs` | — | `{ ok: true }` |
| POST | `/departures/:id/costs/recompute` | `departures.costs` | — | `{ updated, pax_confirmed, items, totals }`. Sets the quantity of every **budget** `per_pax` line to the confirmed travellers (active travellers of confirmed and completed files, as `v_departure_summary.pax_confirmed`). Actual lines are what a supplier billed and are left alone. Safe to repeat |

### Supplier invoices

`status`: `open` → `partial` → `paid`, following the live payments made against the invoice; `void` is final.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/supplier-invoices` | `finance.read` | `supplier_id`, `status` (`open`, `partial`, `paid`, `void`, or `unpaid` = open + partial), `due_before` (`due_on` before that day), `departure_id`, `booking_id`, `q` (number, label, supplier name) | invoice rows plus `supplier_name`, `departure_code`, `booking_ref`, `paid_minor`, `remaining_minor`; most recently issued first |
| GET | `/supplier-invoices/:id` | `finance.read` | — | the invoice as in the list plus `payments` (as in the payments list, reversed ones included) |
| POST | `/supplier-invoices` | `finance.write` | `supplier_id`, `amount_minor` (≥ 1), `currency?` (default: the supplier's `default_currency`), `fx_rate?`, `issued_on?` (default today), `due_on?` (not before `issued_on`), `number?`, `label?`, `departure_id?`, `booking_id?`, `attachment_id?`, `notes?` | the invoice as in the list; `amount_mad_minor` = amount × rate |
| PATCH | `/supplier-invoices/:id` | `finance.write` | any of the fields above | the invoice. Only while `open` (nothing paid, not void) |
| POST | `/supplier-invoices/:id/void` | `finance.write` | `reason` | the invoice, `status: void`. Refused while it carries live payments: reverse them first |

### Supplier payments

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/supplier-payments` | `finance.read` | `supplier_id`, `supplier_invoice_id`, `departure_id`, `method`, `from`, `to` (`paid_on`), `reversed` (`true` = only reversed, `false` = only live; absent = both), `q` (reference, exchange file reference, supplier name) | payment rows plus `supplier_name`, `invoice_number`, `invoice_label`, `departure_code`, `bank_account_label`, `user_name`; most recent first |
| GET | `/supplier-payments/:id` | `finance.read` | — | the payment as in the list plus `invoice_status`, `invoice_remaining_minor` (null without an invoice) |
| POST | `/supplier-payments` | `finance.write` | `supplier_id`, `amount_minor` (≥ 1), `method?` (`cash`, `cheque`, `transfer` default, `card`), `supplier_invoice_id?`, `currency?` (default: the invoice's, else the supplier's), `fx_rate?`, `paid_on?` (default today, not in the future), `bank_account_id?` (not for cash), `cash_session_id?` (cash only; default: the caller's open session), `reference?`, `exchange_file_ref?` (the reference of the foreign-exchange file for a payment abroad), `departure_id?` (default: the invoice's), `notes?` | the payment as GET one. With an invoice: same supplier, same currency, not more than what is left; the invoice's status follows. Cash: the drawer's currency, the drawer must hold the amount, the movement is written |
| POST | `/supplier-payments/:id/allocate` | `finance.write` | `supplier_invoice_id` | the payment as GET one. Matches an advance (a payment without invoice) to an invoice afterwards, under the same rules |
| POST | `/supplier-payments/:id/reverse` | `finance.write` | `reason` | the payment as GET one, with `reversed_at`, `reversed_by`, `reverse_reason`. The invoice goes back to `partial` or `open`. Cash comes back into the session open on the cash desk it left |

### Supplier statement and payables

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/suppliers/:id/statement` | `finance.read` | `from?`, `to?` (invoices by `issued_on`, payments by `paid_on`) | `{ supplier: { id, name, kind, default_currency, payment_terms }, from, to, invoices, payments, balances, balance_mad_minor }`. Void invoices and reversed payments are left out. `balances`: one line per currency `{ currency, opening_minor, invoiced_minor, paid_minor, balance_minor, invoiced_mad_minor, paid_mad_minor, balance_mad_minor }` |
| GET | `/payables` | `finance.read` | `supplier_id?` | `{ as_of, items, totals }`: what is owed on `open` and `partial` invoices, biggest debt first. Item: `supplier_id`, `supplier_name`, `invoices`, `oldest_due_on`, `total_mad_minor`, `not_due_mad_minor`, `late_0_30_mad_minor`, `late_31_60_mad_minor`, `late_over_60_mad_minor`, `by_currency: [{ currency, remaining_minor }]`, `advances_mad_minor`. `totals`: the same sums |

Statement arithmetic, per currency: `opening_minor` = invoices − payments before `from` (0 without `from`); `balance_minor` = opening + invoiced − paid.
`invoiced_mad_minor` and `paid_mad_minor` are the period's documents, each at its own rate. `balance_mad_minor` is what the closing
balance is worth: what is left on each invoice at the rate the invoice was booked at, less payments not matched to an invoice at
theirs. A foreign invoice paid in full therefore weighs 0 dirhams even when its transfers were made at other rates.

Payables: age = today − `due_on` (an invoice without a due date is due the day it was issued). `not_due`: due after today;
`late_0_30`: due today to 30 days ago; `late_31_60`; `late_over_60`. What is left on a part-paid invoice is valued in proportion to
the invoice's own dirham amount. `advances_mad_minor` (live payments matched to no invoice) is shown beside the debt, never netted.

### Profit

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/departures/:id/pnl` | `departures.costs` | — | the P&L of the departure (below) |
| GET | `/bookings/:id/margin` | `departures.costs` | — | the margin of a file of kind `alacarte`, `umrah_service` or `single_service` (below) |
| GET | `/reports/profit` | `departures.costs` | `from?`, `to?` (default: the agency's current calendar year), `group?` `departure` (default), `kind`, `month` | `{ from, to, group, as_of, items, totals }` (below) |

**P&L of a departure** — `departure` (`id`, `code`, `title`, `kind`, `status`, `departs_on`, `returns_on`, `currency`, `capacity`, `min_pax`), `as_of`,
`pax_confirmed`, `beds_confirmed`, `bookings_confirmed`, `bookings_cancelled_with_fee`, `fill_rate_bp` (`beds_confirmed` / `capacity`; null without capacity), then:

| field | content |
|---|---|
| `revenue` | `{ currency, fx_rate, sales_minor, cancellation_fees_minor, total_minor, sales_mad_minor, cancellation_fees_mad_minor, total_mad_minor }`: totals of confirmed and completed files, plus the fees kept on cancelled ones |
| `costs` | as `totals` of `/departures/:id/costs`; `effective_mad_minor` is what counts |
| `expenses_mad_minor` | expenses of the money module recorded on this departure (`expense.departure_id`), voided ones and category `commission` left out. They count beside the cost lines: do not enter the same spending twice |
| `commissions` | `{ payable_minor, receivable_minor, payable_mad_minor, receivable_mad_minor }`: non-cancelled commission entries of the departure's files, less deductions |
| `gross_margin_mad_minor` | revenue − costs − expenses |
| `margin_mad_minor`, `margin_bp` | gross margin − commissions payable + commissions receivable; its share of the revenue in basis points (null without revenue) |
| `margin_per_pax_mad_minor` | margin / `pax_confirmed` (null without travellers) |
| `break_even` | `{ pax, fixed_costs_mad_minor, cancellation_fees_mad_minor, average_price_mad_minor, variable_cost_per_pax_mad_minor, commission_per_pax_mad_minor, contribution_per_pax_mad_minor }`. `pax` = fixed costs not covered by kept fees ÷ contribution per traveller, rounded up; null while nothing is sold or when a traveller brings no contribution. Variable = the `per_pax` cost lines that count and the commissions; everything else (fixed and room-night lines, expenses) is fixed |
| `vat_margin_rate_bp`, `vat_margin_estimate_mad_minor` | **an estimate**: margin × r / (1 + r) with r = `settings.margin_vat_rate_bp`; 0 on a loss. For steering, not a tax return |

**Margin of a file** — `booking` (`id`, `ref`, `kind`, `status`, `currency`, `travel_start`, `total_minor`, `discount_minor`, `cancellation_fee_minor`), `fx_rate`,
`lines` (live lines: `id`, `kind`, `label`, `status`, `quantity`, `total_minor`, `cost_minor`, `cost_currency`, `fx_rate`, `cost_mad_minor`, `supplier_id`,
`supplier_name`, `sale_mad_minor`, `margin_mad_minor`), `sale_minor` (live lines, penalties apart), `penalties_minor`, `discount_minor`,
`revenue_mad_minor` (the file's total: lines − discount, or the fee kept once cancelled), `cost_mad_minor`, `commissions` (as above),
`gross_margin_mad_minor` (revenue − cost), `margin_mad_minor` (after commissions), `margin_bp`, `vat_margin_rate_bp`, `vat_margin_estimate_mad_minor`.

**Profit report** — every departure leaving between `from` and `to`, and every file sold line by line (confirmed, completed, or cancelled
with a fee kept) whose `travel_start` falls in the period (a file without a travel date counts the day it was confirmed).
Each item: `key`, `label`, `departure_id`, `kind`, `departs_on`, `bookings`, `pax`, `revenue_mad_minor`, `costs_mad_minor`, `expenses_mad_minor`,
`commissions_payable_mad_minor`, `commissions_receivable_mad_minor`, `gross_margin_mad_minor`, `margin_mad_minor`, `margin_bp`.

| `group` | `key` | order | notes |
|---|---|---|---|
| `departure` | the departure's id; `free_files` for all files sold line by line together | by departure date, `free_files` last | `label` = `CODE · title`; departures with nothing sold and nothing spent are left out |
| `kind` | `umrah`, `organised_tour`, `alacarte`, `umrah_service`, `single_service` | that order | |
| `month` | `YYYY-MM` of the departure date / travel date | oldest first | |

`totals`: the same sums over the period plus `vat_margin_rate_bp` and `vat_margin_estimate_mad_minor` (an estimate, as above).
A user limited to some branches sees their branches' departures and files only.

Amounts in another currency than the dirham (a departure or a file sold in euros, an expense) are converted at the newest rate
recorded on or before today; without one the read answers 422 `no_fx_rate`.

## Rule codes (HTTP 422)

| code | meaning |
|---|---|
| `mad_rate_fixed` | the dirham has no exchange rate: it is always 1 |
| `no_fx_rate` | no rate is given and none is recorded for this currency on or before the day (`currency`, `on`) |
| `duplicate_invoice_number` | this supplier already has a live invoice with this number (`supplier_invoice_id`) |
| `bad_status` | the invoice's status does not allow this: changing an invoice that is not `open`, voiding a void one, paying a `paid` or `void` one (`status`) |
| `has_payments` | the invoice carries live payments and cannot be voided: reverse them first (`paid_minor`) |
| `invoice_supplier_mismatch` | the invoice belongs to another supplier than the payment |
| `currency_mismatch` | the payment is not in the invoice's currency, or cash is asked from a desk in another currency (`expected`, `got`) |
| `over_payment` | more than what is left to pay on the invoice (`remaining_minor`, `requested_minor`) |
| `no_open_session` | cash without an open session: the caller has none, or none is open on the desk a reversed cash payment came from (`cash_desk_id`) |
| `session_closed` | the cash session named is closed |
| `not_enough_cash` | the drawer does not hold the cash asked for (`drawer_minor`, `requested_minor`) |
| `bank_account_inactive` | the bank account is switched off |
| `already_reversed` | the payment was already reversed |
| `already_allocated` | the payment already pays an invoice (`supplier_invoice_id`) |
| `not_a_free_file` | `/bookings/:id/margin` on a seat of a departure: read the departure's P&L (`kind`, `departure_id`) |

Other answers: 400 `validation` (bad body or query, a date in the future, a due date before the invoice date, a bank account on a cash
payment or a cash session on another method), 403 `forbidden` (permission, or someone else's cash session without `cash.supervise`),
404 `not_found` (also for another agency's record, or a departure / file of a branch the caller does not work in).

## Journal actions

`fx_rate.set`, `fx_rate.deleted` · `departure_cost.created`, `departure_cost.updated`, `departure_cost.deleted` (on the cost line),
`departure_cost.recomputed` (on the departure, only when a line changed) · `supplier_invoice.created`, `supplier_invoice.updated`,
`supplier_invoice.voided` · `supplier_payment.created`, `supplier_payment.allocated`, `supplier_payment.reversed`.

## Not built

- Overheads in the profit report: expenses that are not recorded on a departure (rent, salaries…) are not subtracted; the report is the
  profit of what was sold, not the agency's net result.
- Exchange gains and losses as a figure of their own: each document keeps its rate, the difference is not computed.
- Taking a matched payment off its invoice without reversing it, and paying several invoices with one payment.
- Supplier credit notes: an invoice entered too high is corrected while `open`, or voided and entered again.
- Costs per traveller in the P&L of a room-night line: `per_room_night` quantities are entered by hand and count as fixed in the break-even.
