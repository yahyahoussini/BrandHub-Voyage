# Brief 08 — server modules: quality (reviews, incidents) and dashboard (home, to-do, search, reports)

Own: apps/server/src/modules/quality/**, apps/server/src/modules/dashboard/**, tests test/quality*.test.ts, test/dashboard*.test.ts.
Read first: db/migrations/0010_quality.sql, 0001 (work_item, message_log), 0011_views.sql, 0005, 0008, 0004, packages/shared/src/{enums,permissions,
settings}.ts, core/{http,db,errors,security}.ts (publicRoute, newToken, sha256), domain/{sequence,work-items}.ts, test/helpers.ts.

## quality (quality.read / quality.write)
- Invitations: POST /feedback-invitations { booking_id, booking_traveller_id? , sent_via? } and POST /departures/:id/feedback-invitations (one per
  confirmed booking's lead traveller, only after the departure's return date unless forced) → each answers ONCE the raw token (newToken) to put in a link
  `/avis/<token>`; only its sha256 is stored; expires after 60 days. GET list with state (sent, used, expired). Nothing is sent by the system:
  the agency sends the link itself (WhatsApp, SMS); record a message_log line with status 'prepared'.
- Public, no sign-in (publicRoute; find the invitation with withOwner by token hash, then work in withTenant(agencyId, null, …)):
  GET /public/feedback/:token → agency trade name, trip label, first name of the traveller, state (open | used | expired). POST → ratings 1–5 (overall
  required; hotel, transport, guide, organisation optional), comment (≤ 2000 chars), would_recommend, consent_publish, display_name → one feedback per
  invitation (`already_used`), invitation marked used. With consent, a public_review is created `pending`.
  GET /public/agencies/:slug/reviews?limit=&offset= → published reviews only (display name, rating, body, trip label, agency reply, month) plus the
  average and count. Never expose personal data beyond the display name the customer chose.
- Staff side: GET /feedback (filters departure, rating ≤, period), GET /departures/:id/feedback-summary (averages per criterion, recommend rate, count,
  response rate vs invitations). Reviews moderation: GET /reviews?status=, POST /reviews/:id/publish, /hide, /reply { agency_reply }.
  A low rating (overall ≤ 2) raises a work item `low_rating` on the booking.
- Incidents: GET/POST/PATCH /incidents (ref from nextRef scope 'incident', prefix 'INC'; category, severity, links to departure/booking/traveller/
  supplier, cost), POST /incidents/:id/status { to, resolution? } (open → in_progress → resolved → closed; resolved needs a resolution; reopen allowed
  from resolved), critical incidents raise an urgent work item.
- Supplier reviews: POST /supplier-reviews, GET /suppliers/:id/reviews (list + average), GET /supplier-reviews/ranking?kind= (average and count per
  supplier, at least 1 review).

## dashboard
- GET /dashboard → blocks, each present only when the caller holds the matching read permission, all limited to the caller's branches where the data has
  a branch: today's receipts by method; my open cash session (expected cash); files created this month (count, amount) by kind; total customer balance
  outstanding and the part overdue (v_schedule_status); options expiring within 48 h; departures in the next 60 days with fill rate and seats left;
  documents missing and visas not submitted for departures within 30 days; cheques/LCN in hand due within 7 days; open incidents by severity.
  Plus `todo`: one merged, sorted list "À traiter aujourd'hui" = open work_item rows + computed items (overdue instalments, expiring options, paper to
  deposit, passports expiring before a booked trip, visa deadlines), each { kind, title, detail, entity_type, entity_id, due_at, priority }.
- /work-items: GET (mine / all, status), POST (manual task, optional assignee and due date), POST /work-items/:id/done, /dismiss, /assign.
- GET /search?q= → top 5 each, permission-aware: persons (name, phone, CIN, passport no), bookings (ref), departures (code, name), payments (receipt no).
- Reports (reports.read; each with ?format=csv as RawResponse, period filters, branch scope):
  /reports/sales (group by day | month | kind | sales user | partner | branch | departure: files, travellers, amount, discount),
  /reports/receipts (by day and method, with stamp duty), /reports/customer-balances (who owes what, aged: not due, 1–7, 8–30, 31–60, 60+ days late),
  /reports/departures-fill, /reports/cash-over-threshold (payers whose cash on one file reached settings.cash_alert_minor), /reports/stamp-duty (per month).

Tests: the public flow end to end (create invitation, read, submit, second submit refused, consent → pending review → publish → visible in the public
list; another agency's slug shows nothing of it), token never stored raw, rate brake not tripped by tests; incidents machine; dashboard blocks appear and
disappear with permissions and reflect real rows (build them with helpers and SQL: a payment + allocation, an overdue schedule line, an option);
search; one report in JSON and CSV with exact figures; isolation.
