# visa

The visa follow-up of the agency. Navigation group "operations". Server module: `apps/server/src/modules/visa`.

## Pages

| Address | Right | What it does |
| --- | --- | --- |
| `/visa` | `visa.read` | Tab "Par départ": departures open, closed or on the way, nearest first, searched (code, title) and filtered by type on the server, paginated, with the visa deadline and the days left or late as the server counts them on the agency's day, and each departure's requests by stage (to prepare, submitted, approved, refused, travellers without a case, broken Umrah chain). The whole tab is one answer of the visa module, so `visa.read` is enough. In Arabic the departure shows its Arabic title when it has one. A row opens `/visa/:id`. Tab "Tous les dossiers visa" (`?tab=cases`): every visa case of the agency, also those sold without a departure, searchable (name, phone, file, passport, visa number), filtered by status and visa type, paginated; a row opens the case panel. |
| `/visa/:departureId` | `visa.read` | One departure: visa deadline, the Umrah chain (company and Nusuk contract) or what is missing in it, travellers without a case, the warnings of the group, counts by stage. One row per pilgrim: names (Latin and Arabic), file, passport number and validity against the return date, mandatory documents verified and received to verify, status with its fact (visa number, application reference, reason of the refusal), warnings. With `visa.write`: select rows (one by one or every row shown) and move them together to a step every selected case can take; a refused batch lists each traveller in the way with the reason in words. Actions menu: synchronise the cases, mark valid passports as received. |

The case panel (both pages): status and why (refusal reason, who cancelled), warnings in words, facts, the steps the server's machine allows from the current status (with the fields each step takes), the traveller's documents with their status changes (verify and waive need `visa.write`; receive, refuse with a note and reset also with `visa.read` + `bookings.write`), entry and exit dates of an approved visa, and corrections of what was typed (application reference, dates, visa number, stay, fee, notes; only notes on a cancelled case).

## Endpoints called

- `GET /visa-progress` (the "Par départ" tab: `q`, `kind`, `limit`, `offset`)
- `GET /departures/:id/visas`, `GET /departures/:id/documents`
- `POST /departures/:id/visas/bulk-status`, `POST /departures/:id/documents/sync`, `POST /departures/:id/documents/auto-verify`
- `GET /visa-cases`, `GET /visa-cases/:id`, `PATCH /visa-cases/:id`, `POST /visa-cases/:id/status`, `POST /visa-cases/:id/entry`, `POST /visa-cases/:id/exit`
- `GET /travellers/:id/document-checks`, `POST /document-checks/:id/status`

## Not built here

Document requirement lists, passports in custody and hand-over slips, manifests and the still-abroad list: their endpoints exist in the server module, but no page of this brief shows them. The supplier and destination country of a case are shown, not edited.
