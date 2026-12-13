# dashboard — the agency's day and the to-do list

Module id `dashboard`. It owns the home page of the app (`home: true`) and the to-do list.

## Pages

| Address | Right | What it shows |
| --- | --- | --- |
| `/` | signed in | "Bonjour {first name}" and today's date; the figures GET /dashboard sends for the caller's rights (a block the caller may not see is absent, never a zero), each tile leading to the page that acts on it; "À traiter aujourd'hui" (first 12 lines, link to the record, actions on stored items); coming departures with seats taken and left; cheques and LCN to deposit; options expiring within 48 h; missing papers of departures within 30 days. |
| `/todo` | signed in | The to-do items: mine or all I may see, status, priority, kind, put aside or not, search; filters kept in the address; 25 per page. Each item can be marked done, put aside until tomorrow / in 3 days / next Monday (8:00), brought back, taken, unassigned, dismissed (optional reason, confirmed) or reopened. "Nouvelle tâche" writes a task by hand (title, detail, due day, priority, assign to me). |

### Where each figure leads

| Figure | Page |
| --- | --- |
| Collected today | `/payments` |
| Still owed, overdue instalments | `/bookings?with_balance=1` |
| Cheques and LCN to deposit | `/cheques` |
| My cash desk | `/cash` |
| Departures within 60 days | `/departures` (a row: `/departures/:id`) |
| Options expiring | `/bookings?status=option` (a row: `/bookings/:id`) |
| Files this month | `/bookings` |
| Missing papers | `/visa` (a row: `/visa/:departureId`) |
| Open incidents | `/quality/incidents` |

A to-do line links to its record by `entity_type` (booking, payment, departure, refund, cash session, incident,
rooming plan, visa, review); a line with no record has no link.

## Server endpoints called

- `GET /dashboard`
- `GET /work-items?scope&status&priority&kind&snoozed&q&limit&offset`
- `POST /work-items` (kind `task`: title, detail, due_at, priority, assigned_to)
- `POST /work-items/:id/done`, `/dismiss` (`{ reason }`), `/reopen`, `/assign` (`{ assigned_to }`), `/snooze` (`{ until }`)

## Server rules in words

`error.already_open`, `error.assignee_inactive`, `error.snooze_in_past`; field errors of the new-task form are
shown under their fields.
