# Brief 06 — server modules: finance (supplier side, costs, profit) and commissions

Own: apps/server/src/modules/finance/**, apps/server/src/modules/commissions/**, tests test/finance*.test.ts, test/commissions*.test.ts.
Read first: db/migrations/0008_money.sql (fx_rate, supplier_invoice, supplier_payment, expense, cash_movement, cash_session), 0004 (departure_cost),
0005 (partner, booking, booking_line with cost fields), 0009_commissions.sql, 0011_views.sql, 0003 (supplier), packages/shared/src/{enums,money,settings,
permissions}.ts, core/{http,db,errors}.ts, domain/{sequence,hooks,work-items}.ts, test/helpers.ts.
Not yours (modules/money, another engineer): customer receipts, refunds, cash desks and sessions, bank accounts, expenses, invoices.
Shared convention you must follow when you write to tables that module owns: cash_movement.amount_minor is signed, negative = cash leaves the drawer.
A supplier paid in cash needs an open cash session of the caller (read cash_session directly; `no_open_session` otherwise) and writes a
`supplier_payment_out` movement with a negative amount and a note naming the supplier payment.

## finance (finance.read / finance.write; departures.costs for costs)
- /fx-rates: list, upsert per currency and day, GET /fx-rates/latest?currency=&on= (newest rate on or before the date; MAD is always 1).
- Costs of a departure: GET/POST/PATCH/DELETE /departures/:id/costs (kind, supplier, basis per_pax | per_room_night | fixed, unit cost, currency, rate,
  quantity; total_mad_minor computed with toMad; estimated lines and actual lines live side by side via is_actual). POST /departures/:id/costs/recompute
  refreshes the quantity of per_pax lines from the confirmed travellers.
- /supplier-invoices: list (filters supplier, status, due before, departure), create, patch while open, void. Status follows payments: open → partial → paid.
- /supplier-payments: create (supplier, optional invoice, method, amount, currency, rate, bank account or cash session, reference, and
  `exchange_file_ref`: the reference of the foreign-exchange file for payments abroad), list. Paying more than an invoice's remainder is refused
  (`over_payment`). Payments are never deleted: a wrong one is reversed by POST /supplier-payments/:id/reverse (a negative twin is not possible with the
  CHECK, so add a small migration if you need a `reversed` marker; say so in your report).
- GET /suppliers/:id/statement?from=&to= → invoices, payments, balance in each currency and in MAD. GET /payables → what is owed by supplier and by age
  (not due, 0–30, 31–60, 60+ days late).
- Profit: GET /departures/:id/pnl → revenue (totals of confirmed/completed bookings; cancellation fees kept), costs (actual lines where a kind has any,
  else estimated), commissions payable (non-cancelled entries), margin, margin per traveller, break-even number of travellers, fill rate; plus an
  `vat_margin_estimate` = margin × r / (1 + r) with r = settings.margin_vat_rate_bp, clearly named an estimate. GET /bookings/:id/margin for free-kind
  files (sum of line sale − line cost in MAD). GET /reports/profit?from=&to=&group=departure|kind|month.

## commissions (commissions.read / commissions.manage)
- /partners: CRUD + archive (mandoub, reseller agency, referrer, corporate, staff; optional link to a person, organisation or user; default rate or fixed
  amount). GET /partners/:id/statement → files brought, sales, commission pending / earned / settled, and the unpaid balances of their customers.
- /commission-rules: CRUD. Who earns: a partner, a user (sales agent) or, for receivable rules, a supplier that pays the agency. Scope: booking kind,
  departure, line kind; validity dates; priority. Basis: percent_of_sale, percent_of_margin, fixed_per_pax, fixed_per_booking.
- Computing: one pure function picks, for each earner of a booking (its partner, its sales user), the best active rule: highest priority, then most
  specific scope (departure > booking kind > none; line kind adds), then newest; falling back to the partner's default rate/fixed amount when no rule
  matches. Sale basis = booking total (after discount, without penalties); margin basis = sale − costs of the file's lines (free kinds) or sale − the
  departure's cost per confirmed traveller × travellers (departure kinds; if no costs are entered, margin commissions stay 0 and the entry notes why);
  per pax counts active adult and child travellers (not infants).
- Entries live with the booking: created `pending` when the booking is confirmed, re-computed when it changes, `earned` (earned_at) when the booking's
  balance reaches 0, back to `pending` if a cheque bounces, `cancelled` when the booking is cancelled (a kept cancellation fee earns nothing). Entries
  already in a paid settlement are never changed: a later change creates a correcting entry (positive amounts only exist, so a reduction is a `cancelled`
  replacement plus a note; describe your choice in the README).
  Wire it twice: onBookingEvent('commissions', …) for confirmed/updated/traveller_cancelled/cancelled/completed/payment_changed, and
  POST /bookings/:id/commissions/recompute (safe to repeat). GET /bookings/:id/commissions. GET /commission-entries (filters).
- Settlements: POST /commission-settlements { direction, partner_id | user_id | supplier_id, period, entry_ids? } gathers earned entries into a draft with
  a number (nextRef scope 'settlement', prefix 'CM'); POST /commission-settlements/:id/pay { method, paid_on, reference, cash_session? } marks the entries
  settled; in cash it writes an expense row (category 'commission', the caller's open cash session) and its `expense_out` movement (negative) exactly as
  the money module would; method `offset` means deducted from what the partner owes. POST …/void returns the entries to earned (and reverses the cash
  with an `adjustment` movement if it was paid in cash). GET list / one (printable statement data).

Tests: rule choice (priority and specificity) as pure unit tests; an Umrah file brought by a mandoub at 5 % of sale: pending at confirm, earned when
paid in full (insert payment + allocation rows by SQL to simulate the money module, then call recompute), settlement paid in cash with the drawer
checked; cancellation; a single-service file with a margin-based rule; supplier invoice in SAR paid in two transfers with rate and exchange file
reference; statement and payables ages; P&L of a departure with estimated then actual costs; permissions; isolation.
