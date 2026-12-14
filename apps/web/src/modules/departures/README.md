# departures

Group departures (Umrah and organised tours): the list, the creation form and the departure page with its tabs.
Navigation group "operations". Server module: `apps/server/src/modules/departures`.

## Pages

| Address | Right | What it does |
| --- | --- | --- |
| `/departures` | `departures.read` | List with search, kind, status, period, branch and order filters (kept in the address), seats sold and left, travellers by state, "from" price. Sold, collected and balance columns only for `payments.read`, `finance.read` or `departures.costs`. "Nouveau départ" for `departures.write`. |
| `/departures/new` | `departures.write` | Creation form with exactly the fields `POST /departures` takes (identity, dates, capacity, terms of sale and cancellation scale, Umrah partner and Nusuk contract, deadlines, customer texts). |
| `/departures/:id` | `departures.read` | The departure, one tab at a time through `?tab=`. Links to `/rooming/:id` (`rooming.read`), `/visa/:id` (`visa.read`) and, once the departure is no longer a draft, "Messages WhatsApp" → `/messages/whatsapp/departure/:id?kind=meeting_invitation`. |

Tabs of `/departures/:id`:

- `overview`: figures, the readiness checklist the server computes, facts with "Modifier", status moves the state machine allows (open, close, reopen, departed, completed, cancel with a reason), each confirmed in words; duplicate, reschedule and delete in the "Actions" menu.
- `tiers`: the formulas sold (code, name, description, position).
- `stays`: hotels in order with nights and board, reorder with the arrows, and a night-by-night strip per tier that names the nights without a hotel.
- `flights`: group flights by direction with baggage, PNR and seats blocked; times are typed and read on the clock of each airport.
- `prices`: the grid tier × room size for adults and children with a bed, plus the flat child-without-bed and infant prices. Arrow keys, Enter, Escape and pasting from a spreadsheet work; the whole grid is saved in one request; on a phone each tier becomes a card.
- `extras`: options and inclusions with their price; cost only with `departures.costs`.
- `inventory`: rooms held and given back per stay and room size, release date, cost per night only with `departures.costs`; beds held compared with the capacity.
- `staff`: group leader, mourchid, guide, doctor, assistant (a user, a person of the CRM or a name).
- `files`: the booking files of this departure with links to `/bookings/:id`; main action to `/bookings/new?departure_id=…` when the departure is open and the user has `bookings.write`.

Everything that changes the departure needs `departures.write`; a completed or cancelled departure is read only.

The header of an open departure also carries "Importer des voyageurs" for a user with `crm.write` and `bookings.write`: it leads to `/customers/import?departure_id=…` (the crm module's import of a traveller list from Excel).

## Endpoints called

- `GET /departures`, `POST /departures`, `GET|PATCH|DELETE /departures/:id`
- `POST /departures/:id/status`, `/duplicate`, `/reschedule`
- `POST /departures/:id/tiers`, `PATCH|DELETE /departures/:id/tiers/:tierId`
- `POST /departures/:id/stays`, `PATCH|DELETE /departures/:id/stays/:stayId`, `POST /departures/:id/stays/reorder`
- `POST /departures/:id/flights`, `PATCH|DELETE /departures/:id/flights/:flightId`
- `PUT /departures/:id/prices`
- `POST /departures/:id/extras`, `PATCH|DELETE /departures/:id/extras/:extraId`
- `PUT /departures/:id/inventory`
- `POST /departures/:id/staff`, `PATCH|DELETE /departures/:id/staff/:staffId`
- Other modules' APIs, for choices and the files tab: `GET /bookings?departure_id=`, `GET /suppliers`, `GET /supplier-contracts`, `GET /hotels`, `GET /services`, `GET /persons`, `GET /users/directory`

## Files

- `data.ts` types and queries, `lib.ts` status rules, dates, flight clocks and error wording, `i18n.ts` texts in French, Arabic and English.
- `DeparturesPage.tsx`, `DepartureFormPage.tsx` + `DepartureForm.tsx`, `DeparturePage.tsx` + `dialogs.tsx`, one file per tab in `tabs/`.
- `departures.css`: every class starts with `departures-`.
- Tests: `apps/web/test/departures.test.tsx`.
