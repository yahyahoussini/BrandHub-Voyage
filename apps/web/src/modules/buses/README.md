# buses

Buses and seats: the coaches of a departure, for the whole trip or for one stay, their passengers and seat numbers, filling them family by family, and numbered bus lists printed for the drivers and guides.
No navigation entry: the departure page links to `/buses/:id` ("Bus et places") once the departure is no longer a draft. Server module: `apps/server/src/modules/buses`.

## Pages

| Address | Right | What it does |
| --- | --- | --- |
| `/buses/:departureId` | `departures.read` | The issued lists with a print link each, a choice of the part of the trip (whole trip, or one stay with its city and dates), then the buses of that part: name in both languages, seats taken out of the capacity, company, plate, driver and phone, guide and phone, and the passengers (seat, names in both letters, file, group). Below, the travellers of that part with no bus yet, grouped by file. Changes need `departures.write` and a departure that is neither completed nor cancelled: add, edit or delete a bus (the part of the trip is fixed once passengers are on board), select travellers or whole files and put them on a bus, select passengers and move them to another bus of the same part or take them off, type seat numbers (1 to the capacity, or empty) and save them, fill automatically (asks first; files are never split and those that fit nowhere are listed), issue the lists (asks first). |
| `/print/bus-lists/:listId` | `departures.read` | The issued lists, A4, from their frozen copy: one page per bus (part of the trip, company, plate, driver, guide, passengers by seat with names in both letters, file, group and a box to tick at boarding), then the travellers with no bus for each part that has buses. French and Arabic are printed whatever the screen's language; English is added when the screen is in English. No traveller phone or document number is printed. |

## Endpoints called

`GET /departures/:id/buses` · `POST /departures/:id/buses` · `PATCH|DELETE /departures/:id/buses/:busId` · `POST /departures/:id/buses/:busId/passengers` · `POST /departures/:id/buses/:busId/remove` · `PUT /departures/:id/buses/:busId/seats` · `POST /departures/:id/buses/fill` · `POST /departures/:id/bus-lists` · `GET /bus-lists/:id` · `GET /attachments/:id/download` (logo).

Rule codes worded: every 422 code of the server README under `buses.rule.<code>`, with the counts the server sends (`bus_full` says how many seats are free for how many travellers).
