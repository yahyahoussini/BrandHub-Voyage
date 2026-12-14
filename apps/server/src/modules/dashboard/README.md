# dashboard

The first screen of the day, the "À traiter" list, the search box of the top bar and the reports.
The module owns no business table: it reads the other modules' tables and the shared views
(`v_booking_balance`, `v_schedule_status`, `v_departure_summary`) and writes only `work_item`.

## Conventions

- **Rights decide what is present.** `/dashboard` and `/search` answer any signed-in user; each block or result list is
  present only when the caller holds the right that opens that data. A block the caller may not see is **absent**, never a zero.
- **Branches.** Every figure is limited to the caller's branches where the data has a branch (file, receipt, departure,
  to-do item); rows without a branch are visible to all. People and incidents belong to the whole agency.
- **Days** are the agency's (`agency.timezone`), not the server's. `day` in an answer is the agency's today.
- **Amounts** are integers in centimes, per currency (`totals` has one line per currency: amounts of two currencies are never added).
- **Counting rules** (the same as the modules that own the data):
  - a receipt counts when it is `valid` and its cheque/LCN is not `bounced` or `returned`; its day is `received_at` on the agency's clock;
  - a sale is a file `confirmed` or `completed`;
  - what a customer owes is `v_booking_balance.balance_minor` of files `confirmed`, `completed` or `cancelled` (a cancelled file owes its fee);
    late = instalments `overdue` in `v_schedule_status`, never more than the file's balance;
  - a seat is taken by an active traveller with a bed (`occupancy > 0`) of a confirmed/completed file, or of an option whose
    `option_expires_at` is still ahead; an expired option, an option without expiry and a quote hold nothing;
  - papers are counted for active travellers of confirmed/completed files: a document is missing when its mandatory check is
    `missing` or `rejected`; a visa is not submitted when its case is `not_started`, `documents_pending` or `ready_to_submit`.
- Nothing here writes the journal except the changes to a to-do item.

## Dashboard

| method | address | permission | answers |
|---|---|---|---|
| GET | `/dashboard` | signed in | `{ day, timezone, currency, …blocks, todo, todo_total }` |

Blocks (key → right needed → content):

| key | right | content |
|---|---|---|
| `receipts_today` | `payments.read` | `{ day, by_method: [{ currency, method, count, amount_minor, stamp_duty_minor, collected_minor }], totals: [{ currency, count, amount_minor, stamp_duty_minor, collected_minor }] }` — `collected` = amount + stamp duty |
| `balances` | `payments.read` | `{ totals: [{ currency, outstanding_minor, files, overdue_minor, overdue_files, owed_to_customers_minor }] }` — `files` owe something, `owed_to_customers_minor` = negative balances (the agency owes the customer); a currency with nothing owed either way has no line |
| `cash_session` | `cash.operate` or `cash.supervise` | the caller's own open session `{ id, cash_desk_id, cash_desk_name, currency, branch_id, opened_at, opening_float_minor, expected_minor, movements }` (`expected_minor` = float + every movement), or `null` when they have none open |
| `files_month` | `bookings.read` | files **created** in the agency's current month: `{ month: "YYYY-MM", by_kind: [{ kind, currency, created, confirmed, amount_minor, quotes, options, cancelled }], totals: [{ currency, created, confirmed, amount_minor }] }` — `confirmed` and `amount_minor` count those now confirmed or completed. `amount_minor` (both places) is present only for a caller who also holds `payments.read` or `reports.read` |
| `options_expiring` | `bookings.read` | options that expire within 48 h: `{ count, items }`, the 20 soonest, each `{ id, ref, kind, branch_id, option_expires_at, total_minor, currency, customer_name, departure_id, departure_code, departure_title, sales_user_id, sales_user_name, travellers, seats_held }` |
| `departures` | `departures.read` | departures leaving in the next 60 days, not cancelled: `{ count, items }`, each `{ id, code, title, kind, status, branch_id, departs_on, returns_on, capacity, pax_confirmed, pax_option, beds_confirmed, beds_option_held, seats_taken, seats_left, fill_rate_bp, days_left }` — `seats_left` and `fill_rate_bp` (10000 = full) are `null` without a capacity |
| `papers` | `visa.read` | departures leaving within 30 days that still miss something: `{ documents_missing, visas_not_submitted, departures: [{ departure_id, code, title, departs_on, documents_deadline, visa_deadline, travellers, documents_missing, travellers_missing_documents, visas_not_submitted, days_left }] }` |
| `instruments_due` | `payments.read` or `cash.supervise` | cheques and LCN `in_hand` whose due date is within 7 days or already past: `{ count, totals: [{ currency, count, amount_minor }], items }`, the 20 soonest, each `{ id, receipt_no, method, payer_name, amount_minor, currency, instrument_no, instrument_bank, instrument_holder, instrument_due_on, branch_id, days_left }` (`days_left` < 0 = past due) |
| `incidents` | `quality.read` | incidents `open` or `in_progress`: `{ total, open, in_progress, by_severity: { critical, high, medium, low } }` |

`todo` — "À traiter aujourd'hui": one list, most urgent first (priority `urgent` > `high` > `normal` > `low`, then `due_at`
earliest first, then title), the first 100; `todo_total` is how many there are. Each line:

`{ source, work_item_id, kind, title, detail, entity_type, entity_id, due_at, priority, assigned_to, branch_id }`

- `source: "work_item"` — an open to-do item (`work_item_id` set) that is not put aside, and is assigned to the caller, or
  assigned to nobody and visible to the caller (see below). It can be assigned, put aside and closed with `/work-items/:id/…`.
- `source: "computed"` — read from the data; it leaves by itself when its cause is gone. A computed line is not shown while an
  open to-do item of the same `kind` about the same record exists (whoever it is assigned to): that item replaces it.

| computed `kind` | right | about (`entity_type`) | when | `due_at` | priority |
|---|---|---|---|---|---|
| `instalment_overdue` | `payments.read` | `booking` | the file owes something and has an overdue instalment (one line per file) | oldest overdue day | `high` when more than 7 days late or the trip starts within 15 days, else `normal` |
| `option_expiring` | `bookings.read` | `booking` | option expiring within 48 h | the expiry | `high` within 24 h, else `normal` |
| `paper_to_deposit` | `payments.read` or `cash.supervise` | `payment` | cheque/LCN `in_hand` whose due date is today or past | the due day | `high` |
| `passport_expiring` | `bookings.read` and `crm.read` | `person` | traveller of an option or confirmed file not yet departed whose passport (the one that expires last) ends less than `settings.passport_min_validity_months` after the return; one line per person, for their earliest trip | the departure day | `high` when the trip starts within 30 days, else `normal` |
| `visa_deadline_near` | `visa.read` | `departure` | `visa_deadline` within 7 days or past, departure not yet left, visas not submitted | the deadline | `urgent` when the deadline is today or past, else `high` |

For a day (not an instant), `due_at` is the first instant of that day on the agency's clock. Titles and details are in French.

## To-do items (`work_item`)

Other modules raise items with `raiseWorkItem` (`kind` such as `option_expiring`, `cash_threshold`, `cheque_bounced`,
`refund_to_approve`, `refund_to_pay`, `cash_variance`, `departure_rescheduled`, `visa_to_cancel`, `low_rating`,
`incident_critical`); a task written by hand has `kind: "task"`.

**Who sees an item**: the person it is assigned to, its author, and anyone of its branch (or any branch when it has none) who
may read the kind of record it is about: `booking`, `booking_traveller` → `bookings.read`; `departure` → `departures.read`;
`person`, `organisation`, `lead` → `crm.read`; `payment`, `payment_schedule`, `refund`, `invoice` → `payments.read`;
`cash_session` → `cash.supervise`; `expense`, `supplier`, `supplier_invoice` → `finance.read`; `visa_case`, `document_check` →
`visa.read`; `room` → `rooming.read`; `incident`, `feedback`, `public_review` → `quality.read`; `commission` →
`commissions.read`; an item about no record → everyone. An item about any other kind of record is shown only to its assignee
and author. An item the caller may not see answers 404. Whoever sees an item may act on it.

An item: `{ id, kind, title, detail, entity_type, entity_id, branch_id, due_at, priority, status, assigned_to, assigned_to_name,
created_by, created_by_name, done_by, done_by_name, done_at, snoozed_until, is_snoozed, created_at, updated_at }`.
`status`: `open`, `done`, `dismissed`. `priority`: `low`, `normal`, `high`, `urgent`. `is_snoozed` = open and `snoozed_until` still ahead.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/work-items` | signed in | query `scope` (`mine` = assigned to me, default; `all` = everything I may see), `status` (`open` default, `done`, `dismissed`, `all`), `kind?`, `priority?`, `entity_type?`, `entity_id?`, `assigned_to?` (with `scope=all`), `snoozed?` (`true` = only put aside, `false` = only not put aside), `q?` (title, detail), `limit`, `offset` | `{ items, total }`, open first, then by priority, due date, most recent |
| GET | `/work-items/:id` | signed in | — | the item |
| POST | `/work-items` | signed in | `title`* (≤ 500), `detail?` (≤ 2000), `due_at?` (date-time with offset), `priority?` (`normal`), `assigned_to?` (an active user), `branch_id?` (`null` = whole agency; default: the linked record's branch, else the author's own), `entity_type?` + `entity_id?` (together; `booking`, `departure`, `person`, `lead`, `payment` or `incident`, which the author must be allowed to read) | the item (`kind: "task"`) |
| POST | `/work-items/:id/done` | signed in | — | the item, `status: done`, `done_by`, `done_at` |
| POST | `/work-items/:id/dismiss` | signed in | `reason?` (kept in the journal) | the item, `status: dismissed`, `done_by`, `done_at` |
| POST | `/work-items/:id/reopen` | signed in | — | the item, `status: open` again |
| POST | `/work-items/:id/assign` | signed in | `assigned_to`* (a user id, or `null` = nobody) | the item |
| POST | `/work-items/:id/snooze` | signed in | `until`* (date-time with offset in the future, or `null` to bring it back now) | the item; while put aside it stays open but leaves `todo` |

## Search

| method | address | permission | query | answers |
|---|---|---|---|---|
| GET | `/search` | signed in | `q`* (2–100 characters) | `{ q, persons?, bookings?, departures?, payments? }`, five lines at most in each list; a list is present only with its right |

| list | right | matches | line |
|---|---|---|---|
| `persons` | `crm.read` | like the customer register: every word in the names (accents ignored), CIN, phone, e-mail; or a CIN / passport or other document number typed with or without separators; or a phone number in any form (`0661…`, `+212 661…`, `00212661…`). Archived people are left out | `{ id, first_name, last_name, first_name_ar, last_name_ar, cin, phone, city, passport_no }`, by name |
| `bookings` | `bookings.read` | the reference, upper or lower case, with or without its dashes | `{ id, ref, kind, status, branch_id, travel_start, departure_id, departure_code, customer_name }`, exact reference first, then most recent |
| `departures` | `departures.read` | the code (same tolerance) or every word in the title (accents ignored) | `{ id, code, title, kind, status, branch_id, departs_on, returns_on }`, coming departures first (nearest on top), then past ones |
| `payments` | `payments.read` | the receipt number (same tolerance) | `{ id, receipt_no, payer_name, method, amount_minor, currency, received_at, status, branch_id }`, exact number first, then most recent |

## Reports

All need `reports.read`. Common query: `format` (`json` default, or `csv`), `branch_id?` (one branch, inside the caller's own),
and for the reports over a period `from` + `to` (days `YYYY-MM-DD`, together; the default is given per report).
`format=csv` answers the same lines as a file: semicolon-separated, UTF-8 with byte-order mark, CRLF, French headings, amounts
with a decimal comma (`17700,50`), a `Total` line per currency, cells that a spreadsheet would run as a formula neutralised.

| method | address | query | JSON answer |
|---|---|---|---|
| GET | `/reports/sales` | period (default: the current month to date), `group` (`day` default, `month`, `kind`, `sales_user`, `partner`, `branch`, `departure`), filters `kind?`, `sales_user_id?`, `partner_id?`, `departure_id?` | `{ from, to, group, items: [{ key, label, currency, files, travellers, amount_minor, discount_minor }], totals: [{ currency, files, travellers, amount_minor, discount_minor }] }`. Files confirmed or completed whose confirmation day (creation day when it has none) is in the period. `key` = the day, month, kind or the id; `label` = its name; both `null` for files without seller / partner / branch / departure. `amount_minor` is after discount |
| GET | `/reports/receipts` | period (default: the current month to date) | `{ from, to, items: [{ day, method, currency, count, amount_minor, stamp_duty_minor, collected_minor }], totals: [{ currency, count, amount_minor, stamp_duty_minor, collected_minor }] }` |
| GET | `/reports/customer-balances` | `departure_id?`, `late_only?` (`true`) — no period: the situation today | `{ as_of, items, totals }`. One line per file that owes something: `{ booking_id, ref, kind, status, branch_id, currency, travel_start, departure_id, departure_code, customer_person_id, customer_name, customer_phone, sales_user_id, sales_user_name, total_minor, paid_minor, refunded_minor, balance_minor, not_due_minor, late_1_7_minor, late_8_30_minor, late_31_60_minor, late_over_60_minor, late_minor, oldest_due_on, days_late }`, latest first. `totals`: per currency, the same amount columns plus `files`. The balance is spread over the open instalments, oldest first, so the five columns always add up to `balance_minor`; what is owed beyond the instalments (no payment plan) is `not_due` |
| GET | `/reports/departures-fill` | period on the departure day (default: today to today + 90 days), `kind?` (`umrah`, `organised_tour`) | `{ from, to, items: [{ departure_id, code, title, kind, status, branch_id, branch_name, departs_on, returns_on, capacity, pax_confirmed, pax_option, pax_quote, beds_confirmed, beds_option_held, seats_taken, seats_left, fill_rate_bp }], totals: { departures, capacity, seats_taken, seats_left, fill_rate_bp, pax_confirmed, beds_confirmed, beds_option_held } }`. Cancelled departures are left out. In `totals`, capacity, seats and fill rate add up the departures that have a capacity |
| GET | `/reports/cash-over-threshold` | period (default: the current month to date) on the day the threshold was reached | `{ from, to, threshold_minor, items: [{ booking_id, booking_ref, booking_kind, booking_status, branch_id, currency, payer_person_id, payer_name, payer_cin, cash_minor, receipts, reached_at, last_received_at }] }`. One line per payer and file whose valid cash receipts on that file add up to `settings.cash_alert_minor` or more (all dates counted); a payer is the person named on the receipts or, when none is named, the same name typed on them. Empty when the threshold is 0 |
| GET | `/reports/stamp-duty` | period (default: 1 January of the current year to date) | `{ from, to, items: [{ month: "YYYY-MM", currency, receipts, cash_minor, stamp_duty_minor }], totals: [{ currency, receipts, cash_minor, stamp_duty_minor }] }` — cash receipts that count, per month |

## What customers owe

The page behind the `balances` figures of the home screen. It needs `payments.read` or `reports.read`: whoever sees the
figures can open the list they add up. It is the same reading as `/reports/customer-balances` (`balances.ts`): the same
lines in the same order, the same sums, inside the caller's branches.

| method | address | query | answers |
|---|---|---|---|
| GET | `/customer-balances` | `q?` (file reference, customer or organisation name, phone, departure code), `branch_id?`, `departure_id?`, `sales_user_id?`, `late_only?` (`true`), `limit` (1–500, default 50), `offset` | `{ as_of, items, total, totals }`. `items`: one page of the report's lines, latest first. `total` and `totals` speak of every file the filters keep, not of the page |

## Codes

422 unless said otherwise.

| code | meaning | `details` |
|---|---|---|
| `validation` (400) | a field or query value is wrong: unknown `group`, `from` without `to`, a period that ends before it starts, `entity_type` without `entity_id`, `q` shorter than 2 characters… | `issues` |
| `forbidden` (403) | no `reports.read`; neither `payments.read` nor `reports.read` for `/customer-balances`; linking a task to a kind of record the author may not read | — |
| `not_found` (404) | the item, the user to assign, the branch or the linked record does not exist or is out of the caller's reach | — |
| `bad_status` | done / dismiss / assign / snooze on an item that is closed; reopen on an item that is open | `status` |
| `already_open` | reopening an item while the same one (same `kind`, same record) was raised again and is open | `work_item_id` |
| `assignee_inactive` | the user to assign no longer has access | — |
| `snooze_in_past` | `until` is not in the future | — |

## Journal

On the `work_item`: `work_item.created`, `work_item.assigned` (`detail.from`, `detail.to`), `work_item.snoozed` /
`work_item.unsnoozed` (`detail.until`), `work_item.done`, `work_item.dismissed` (`detail.reason`), `work_item.reopened`.
Reading the dashboard, searching and running a report write nothing.

## Not built

- Changing the title, detail, due date or priority of an existing item (close it and write a new one).
- Rooming, commissions and supplier-debt figures on the dashboard; a profit report (finance has `/reports/profit`).
- Spreadsheet files in `.xlsx`; saved or scheduled reports.
- Pagination of the reports: each one answers all its lines (the balances page, `/customer-balances`, is the paged reading of the balances report).
