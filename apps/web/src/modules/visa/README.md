# visa

The visa follow-up of the agency. Navigation group "operations". Server module: `apps/server/src/modules/visa`.

## Pages

| Address | Right | What it does |
| --- | --- | --- |
| `/visa` | `visa.read` | Tab "Par départ": departures open, closed or on the way, nearest first, searched (code, title) and filtered by type on the server, paginated, with the visa deadline and the days left or late as the server counts them on the agency's day, and each departure's requests by stage (to prepare, submitted, approved, refused, travellers without a case, broken Umrah chain). The whole tab is one answer of the visa module, so `visa.read` is enough. In Arabic the departure shows its Arabic title when it has one. A row opens `/visa/:id`. Tab "Tous les dossiers visa" (`?tab=cases`): every visa case of the agency, also those sold without a departure, searchable (name, phone, file, passport, visa number), filtered by status and visa type, paginated; a row opens the case panel. |
| `/visa/:departureId` | `visa.read` | One departure: visa deadline, the Umrah chain (company and Nusuk contract) or what is missing in it, travellers without a case, the warnings of the group, counts by stage. One row per pilgrim: names (Latin and Arabic), file, passport number and validity against the return date, mandatory documents verified and received to verify, status with its fact (visa number, application reference, reason of the refusal), warnings. With `visa.write`: select rows (one by one or every row shown) and move them together to a step every selected case can take; a refused batch lists each traveller in the way with the reason in words. Actions menu: synchronise the cases, mark valid passports as received. For every reader, the menu "Messages WhatsApp" leads to the departure's prepared messages (`/messages/whatsapp/departure/:id`): ask for the missing papers, announce the visas that are ready. |
| `/visa?tab=passports` | `visa.read` | Tab "Passeports": every passport the agency ever took in, with where it is now (at the agency and on which shelf, at the partner, with the guide, given back, lost), searched (name, phone, CIN, passport number) and filtered by holder; one chip per storage place with what it holds, and one for the passports held with no place written. Under the list, the latest hand-overs with the slip of each. A row opens the passport's history, newest line first. |
| `/visa/:departureId/passports` | `visa.read` | The passports of one departure: one row per traveller who travels, handed in or not. Rows are ticked one by one, by the whole booking file in one click (a family hands its passports over together), or all at once; "Enregistrer un mouvement" offers only what the user may record: with `visa.write` every movement (receive, put away or change place, send to the partner, hand to the guide, take back, give back, declare lost), with `bookings.write` and `visa.read` only receiving from the customer and giving back. The place is chosen in the agency's list of storage places, or written by hand when the agency keeps none. A refusal of the server names whose passport is not where the movement needs it. After a hand-over, the slip is one click away. |
| `/print/passport-slip?batch=…` (or `?ids=…`) | `visa.read` | The hand-over slip, to print: the agency and its licence, who hands to whom, the date, every passport (names in Latin and Arabic letters, number, validity, file) and two signature boxes. French and Arabic together whatever the screen language, English first on an English screen. A change of place has no slip, and the page says so. |

The case panel (both pages): status and why (refusal reason, who cancelled), warnings in words, facts, the steps the server's machine allows from the current status (with the fields each step takes), the traveller's documents with their status changes (verify and waive need `visa.write`; receive, refuse with a note and reset also with `visa.read` + `bookings.write`), entry and exit dates of an approved visa, and corrections of what was typed (application reference, dates, visa number, stay, fee, notes; only notes on a cancelled case).

## Endpoints called

- `GET /visa-progress` (the "Par départ" tab: `q`, `kind`, `limit`, `offset`)
- `GET /departures/:id/visas`, `GET /departures/:id/documents`
- `POST /departures/:id/visas/bulk-status`, `POST /departures/:id/documents/sync`, `POST /departures/:id/documents/auto-verify`
- `GET /visa-cases`, `GET /visa-cases/:id`, `PATCH /visa-cases/:id`, `POST /visa-cases/:id/status`, `POST /visa-cases/:id/entry`, `POST /visa-cases/:id/exit`
- `GET /travellers/:id/document-checks`, `POST /document-checks/:id/status`
- `GET /passports` (`departure_id`, `q`, `holder`, `location`, `without_location`, `limit`, `offset`), `POST /passports/moves` (`traveller_ids` from a departure, so the line keeps the booking file; `person_ids` from the agency's list), `GET /passports/batches`, `GET /passports/slip`, `GET /persons/:id/passport-custody`

## Not built here

Document requirement lists, manifests and the still-abroad list: their endpoints exist in the server module, but no page here shows them. A passport movement is dated when it is recorded (the server has no way to backdate one). The supplier and destination country of a case are shown, not edited.
