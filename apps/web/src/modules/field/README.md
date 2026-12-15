# field

Departure day: the guide's phone at the airport, on the bus and at the hotel. Roll calls, each traveller's room, bus seat, phones and passport, the meetings and hand-overs before the trip, and the Nusuk permit slots.
No navigation entry: the departure page links to `/field/:id` ("Jour du départ") once the departure is no longer a draft. Server module: `apps/server/src/modules/field`.

## Pages

| Address | Right | What it does |
| --- | --- | --- |
| `/field/:departureId` | `departures.read` | Four tabs; the open tab (`?tab=`) and the open roll call (`?call=`) are in the address. **Roll calls**: the calls of the departure, open ones first, each with its kind, who started it and how many are here out of how many expected; start a call (airport, bus, hotel or other; a bus call lists the bus's passengers by seat; a hotel call can be limited to one stay; a group can be chosen; a name is suggested). In a call, each traveller is one big row: a tap marks them present, a second tap takes it back, a button marks them absent or back to waiting, a phone button calls the traveller or, for a child, the file's phone. A filter shows only those still missing; closing the call asks first and says how many are missing. **Travellers**: search by name in both letters, file, group or room number; per traveller the file, the lead, phones, the room of each stay (with the floor, and "not final" while the rooming plan is a draft), bus and seat, who holds the passport, what was handed over and the permits. **Meeting and hand-overs**: meetings before the trip (day, time, place, notes; at most 10), attendance per traveller (present, absent, excused, or cleared, and "all present"); hand-overs of an item (badge, luggage tags, booklet, e-visa copy, ticket, insurance certificate, kit, or another named item) to chosen travellers, with who already has it and a cancel per hand-over (asks first). **Nusuk permits**: Rawdah and Umrah slots by day and hour in Saudi time, recorded for several pilgrims at once, changed or deleted one by one. Recording needs `departures.field` and a departure that is neither completed nor cancelled; otherwise the page says why and is read-only. |

## Weak connection

A roll-call mark is sent at once. When the request fails for want of a connection, a timeout or a server failure, the mark waits in memory with the time it was made, the row shows it with a dot and the count of waiting marks is shown above the list, with a button to send them now. They are sent again every 5 seconds and when the phone says it is back online; the server keeps the time they were made, and an older mark never replaces a newer one (the page says how many were kept). Leaving the page while marks wait asks first. Nothing is written to the phone's storage, so the quick lock leaves no names behind; working without any connection is the offline app (step 14).

## Endpoints called

`GET /departures/:id/field` · `POST /departures/:id/meetings` · `PATCH|DELETE /departures/:id/meetings/:meetingId` · `PUT /departures/:id/meetings/:meetingId/attendance` · `POST /departures/:id/handovers` · `POST /departures/:id/handovers/:handoverId/cancel` · `POST /departures/:id/roll-calls` · `GET /roll-calls/:id` · `POST /roll-calls/:id/marks` · `POST /roll-calls/:id/close` · `POST /departures/:id/permits` · `PATCH|DELETE /departures/:id/permits/:permitId`.

Rule codes worded: every 422 code of the server README under `field.rule.<code>`.
