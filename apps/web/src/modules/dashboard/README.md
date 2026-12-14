# dashboard — the agency's day, the to-do list and what customers owe

Module id `dashboard`. It owns the home page of the app (`home: true`), the to-do list and the list of customer
balances.

## Pages

| Address | Right | What it shows |
| --- | --- | --- |
| `/` | signed in | "Bonjour {first name}" and today's date; the figures GET /dashboard sends for the caller's rights (a block the caller may not see is absent, never a zero), each tile leading to the page that acts on it; "À traiter aujourd'hui" (first 12 lines, link to the record, actions on stored items); coming departures with seats taken and left; cheques and LCN to deposit; options expiring within 48 h; missing papers of departures within 30 days. |
| `/todo` | signed in | The to-do items: mine or all I may see, status, priority, kind, put aside or not, search; filters kept in the address; 25 per page. Each item can be marked done, put aside until tomorrow / in 3 days / next Monday (8:00), brought back, taken, handed to a colleague, unassigned, dismissed (optional reason, confirmed) or reopened. "Nouvelle tâche" writes a task by hand (title, detail, due day, priority, and who does it: the author by default, a colleague, or nobody so that the whole team sees it). |
| `/balances` | `payments.read` or `reports.read` | Every file whose customer still owes money, on the day the server says: file, customer, phone, departure, seller, total, collected (received less refunded), balance, what is late with the days of the oldest instalment. Search by file, customer, phone or departure code and "only the late files" (`?late_only=1`, the address the overdue figure leads to) are answered by the server, 50 per page. Above the list, the server's sums: the balance and the late part per currency, never added across currencies, and the balance by age (not due, 1 to 7 days, 8 to 30, 31 to 60, over 60). A line opens its file for `bookings.read` and the till with the file chosen for `payments.collect`. Navigation: "Soldes clients" in the money group. |

### Where each figure leads

| Figure | Page |
| --- | --- |
| Collected today | `/payments` |
| Still owed | `/balances` |
| Overdue instalments | `/balances?late_only=1` |
| Cheques and LCN to deposit | `/cheques` |
| My cash desk | `/cash` |
| Departures within 60 days | `/departures` (a row: `/departures/:id`) |
| Options expiring | `/bookings?status=option` (a row: `/bookings/:id`) |
| Files this month | `/bookings` |
| Missing papers | `/visa` (a row: `/visa/:departureId`) |
| Open incidents | `/quality/incidents` |

A to-do line links to its record by `entity_type` (booking, payment, departure, refund, cash session, rooming plan,
visa); an incident line opens that incident (`/quality/incidents?id=`) and a review line that review
(`/quality/feedback?tab=reviews&review_id=`); a line with no record has no link.

### Handing a task to a colleague

The names come from `GET /users/directory`, which any signed-in user may read (active users of the agency: id, name,
branch). "Confier à un collègue…" in an open item's actions lists everybody but the person who already has it; the
new-task form lists the author first, then the colleagues by name. Nothing is filtered or guessed here: the server
refuses a person who no longer has access (`assignee_inactive`), and the refusal is shown in words.

## Server endpoints called

- `GET /dashboard`
- `GET /work-items?scope&status&priority&kind&snoozed&q&limit&offset`
- `POST /work-items` (kind `task`: title, detail, due_at, priority, assigned_to)
- `POST /work-items/:id/done`, `/dismiss` (`{ reason }`), `/reopen`, `/assign` (`{ assigned_to }`), `/snooze` (`{ until }`)
- `GET /users/directory`
- `GET /customer-balances?q&late_only&limit&offset`

## Server rules in words

`error.already_open`, `error.assignee_inactive`, `error.snooze_in_past`; field errors of the new-task form are
shown under their fields.
