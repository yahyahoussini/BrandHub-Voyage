# Brief 05 — server module: money (customer side: plans, receipts, cash desk, cheques, refunds, invoices)

Own: apps/server/src/modules/money/**, tests test/money*.test.ts.
Read first: db/migrations/0008_money.sql, 0011_views.sql (v_booking_balance, v_schedule_status), 0012_security.sql (the tenant role cannot DELETE money rows:
void, never delete), 0005 (booking), packages/shared/src/{enums,settings,money,permissions}.ts, core/{http,db,errors}.ts,
domain/{schedule,sequence,hooks,work-items}.ts, test/helpers.ts.
Not yours (another engineer builds them in modules/finance): supplier invoices, supplier payments, fx rates, departure costs, commissions.

Shared conventions (others rely on them):
- cash_movement.amount_minor is signed: positive = cash enters the drawer, negative = cash leaves it. Expected cash of a session =
  opening_float_minor + sum of its movements.
- A cash receipt of amount A with stamp duty D puts A + D in the drawer (one movement `payment_in` of A + D); only A is allocated to bookings.
- After anything that changes what a booking has been paid (receipt, void, cheque bounced/cleared/returned, refund paid), call
  emitBookingEvent(ctx, bookingId, 'payment_changed') for each booking touched.

Permissions: payments.read, payments.collect, payments.void, payments.refund_request, payments.refund_approve, cash.operate, cash.supervise,
finance.read, finance.write.

Endpoints:
- Plan: GET /bookings/:id/schedule (with v_schedule_status), PUT /bookings/:id/schedule (lines must sum to the booking total: `schedule_total_mismatch`;
  dates not after travel start unless the caller confirms with allow_after_departure), POST /bookings/:id/schedule/reset (default deposit + balance).
- Account: GET /bookings/:id/account → total, paid, pending instruments, refunded, balance, plan with statuses, receipts, refunds, invoices.
- Receipts: POST /payments { payer_person_id? | payer_name, method, amount_minor, allocations: [{ booking_id, schedule_id?, amount_minor }], received_at?,
  cash_session_id? (cash: defaults to the caller's open session; `no_open_session` otherwise), instrument_no/bank/holder/due_on (cheque, lcn: required),
  bank_account_id (transfer, bank_deposit, card: required), reference, notes }. Allocations sum to the amount (`allocation_mismatch`); a booking is never
  allocated more than its balance (`over_allocation`); cancelled bookings only up to their cancellation fee. Receipt number from
  nextRef(db, 'receipt', settings.receipt_prefix). Cash: stamp duty = amount × settings.stamp_duty_cash_bp when enabled (percentOf), stored in
  stamp_duty_minor, and a `payment_in` movement. Cheque/LCN start `in_hand`. Answer: the receipt with allocations, the booking balances after, and
  `warnings`: `cash_threshold` when this payer's cash on the same booking reaches settings.cash_alert_minor (also raise a work item), `due_date_past`
  for an instrument whose due date is after the trip starts. Send an Idempotency-Key from the tests too: the same key must not create two receipts.
- GET /payments (filters method, status, date range, booking, payer, cash session, instrument status, q on receipt no / payer / instrument no),
  GET /payments/:id (everything a printed receipt needs: agency identity and legal numbers, payer, allocations with booking refs, amount, duty, method
  details, who received it, balance left on each booking).
- POST /payments/:id/void { reason } (payments.void): status void, never deleted. Cash: a `payment_void` movement of −(A + D) in an OPEN session of the
  same desk (`no_open_session` if none); instruments must still be in_hand (`instrument_not_in_hand`). Refused when a refund already relies on it would
  make paid < refunded (`would_overdraw`).
- Instruments: GET /instruments (cheques and LCN: status, due between, bank), POST /payments/:id/instrument-status { to: cleared | bounced | returned,
  note }: in_hand → deposited only through a bank deposit; deposited → cleared | bounced; in_hand → returned (given back). Bounced: the booking's balance
  reopens by itself (the view ignores bounced paper), raise an urgent work item `cheque_bounced`, audit.
- Refunds: POST /refunds { booking_id, amount_minor, reason, method? } (refund_request; amount ≤ paid − refunded − what the customer still owes after
  cancellation, `refund_too_high`), POST /refunds/:id/approve (refund_approve; never by the person who requested it: `four_eyes`), /reject { reason },
  /pay { method, cash_session_id?, bank_account_id?, reference } (cash → `refund_out` movement, negative). Numbering scope 'refund', prefix 'RB'.
- Cash desks: GET/POST/PATCH /cash-desks (cash.supervise to manage; one per branch at least). Sessions: POST /cash-sessions/open { cash_desk_id,
  opening_float_minor } (one open session per desk: `session_already_open`; one open session per user), GET /cash-sessions (mine; all with supervise),
  GET /cash-sessions/current, GET /cash-sessions/:id (movements, totals by kind, expected cash, cheques and other paper received during the session
  by method), POST /cash-sessions/:id/float { direction: in|out, amount_minor, note }, POST /cash-sessions/:id/close { counted_minor, notes }
  (stores expected, counted, variance; a variance needs a note: `variance_needs_note`; only the opener or a supervisor closes).
- Bank: GET/POST/PATCH /bank-accounts (finance.write). POST /bank-deposits { bank_account_id, kind: cash|cheques, cash_session_id + amount (cash, not more
  than the drawer holds: `not_enough_cash`), payment_ids (cheques/LCN in_hand → deposited), deposited_on, reference } → deposit slip with items;
  cash writes a `deposit_to_bank` movement (negative). GET /bank-deposits, GET /bank-deposits/:id.
- Expenses: GET/POST/PATCH /expenses (finance.write; cash needs the caller's open session and writes `expense_out`, negative; editing amount of a cash
  expense is refused once its session is closed: void by a reversing entry instead).
- Invoices: POST /invoices { booking_id, lines? } → numbered (scope 'invoice', settings.invoice_prefix), frozen snapshot (agency identity, customer,
  lines, VAT regime and mention; for the margin regime show the total TTC only and the legal mention, no VAT breakdown), status issued.
  POST /invoices/:id/credit-note { reason, amount_minor? } (scope 'credit_note', prefix 'AV'). GET list / one. Issued invoices are never edited.
- GET /payments/summary?from=&to=&group=day|method|user|branch → totals of valid receipts and of stamp duty (the monthly duty to declare).

Tests: a file paid by deposit in cash (duty and drawer exact), balance by cheque that bounces (balance reopens, work item), LCN deposited then cleared,
transfer; void rules; over-allocation; idempotent receipt; refund four-eyes and limits after a cancellation with fee; session open/close with a variance;
bank deposit of cash and of two cheques; expense in cash; invoice and credit note numbering without gaps; permissions (sales_agent cannot collect,
cashier cannot void or approve refunds); isolation.
