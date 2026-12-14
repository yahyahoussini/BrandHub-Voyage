# crm (screens)

The people the agency knows (customers and travellers), the organisations that book for a group, and the leads
followed before there is a booking. Navigation group `sales`. Server side: `apps/server/src/modules/crm`
(scans go through `apps/server/src/modules/files`).

Every page needs `crm.read`; everything that writes needs `crm.write` and is hidden without it.

## Pages

| Address | What it does | Endpoints |
|---|---|---|
| `/customers` | The persons, searched as you type (name in Latin or Arabic letters, phone, CIN, passport number), active or archived, filtered by sex, city, nationality, source, branch and marketing consent, by pages of 25/50/100. Search, filters and page live in the address. "Nouveau client" is the main action; "Importer" leads to `/customers/import`. | `GET /persons` |
| `/customers/new` | Records a person: identity in French and Arabic, sex, birth, nationality, CIN, an optional first passport, phones, address, follow-up. A 409 `possible_duplicate` opens the look-alikes with "open the file" and, unless one holds the same CIN, "create anyway" (`force`). | `POST /persons` |
| `/customers/:id/edit` | The same form for an existing person (no passport block: documents are edited on the file). | `GET /persons/:id`, `PATCH /persons/:id` |
| `/customers/:id` | The file: identity card, then three tabs (`?tab=`). **Documents**: passports and other papers, add/edit, scan upload, replace, removal and download, delete; the passport verdict of the server for a travel date. **Family and mahram**: links with other persons, add and remove. **History**: bookings (linked to `/bookings/:id`), payments, leads (linked to `/leads/:id`); bookings and payments only when the user may read them. Main action "Nouveau dossier" → `/bookings/new?person_id=…` (needs `bookings.write`). Also: edit, archive/restore, "Nouveau prospect" → `/leads?new=1&person_id=…`. | `GET /persons/:id`, `PATCH /persons/:id`, `GET /persons/:id/passport-check`, `POST/PATCH/DELETE /persons/:id/documents[/:docId]`, `POST /attachments`, `GET /attachments`, `GET /attachments/:id/download`, `DELETE /attachments/:id`, `POST/DELETE /persons/:id/relations[/:relationId]`, `GET /persons` (person picker), `GET /persons/:id/history` |
| `/customers/import` | Importing a list from Excel or CSV. Sends the file (at most 5 MB, checked before sending) and opens the draft the server made of it; below, the imports made so far (to finish or imported, what each created), by pages. With `?departure_id=…` it is the traveller list of that departure: the title says so, the list shows that departure's imports, and sending needs `bookings.write` as well. A refused file gets a sentence per reason (old `.xls`, not a spreadsheet, damaged, empty, too many lines). | `POST /person-imports`, `GET /person-imports`, `GET /departures/:id` (with `departures.read`) |
| `/customers/import/:id` | One import, in three steps. **Columns**: sheet and title line (read again on request), what each column holds with samples from the file (a field given to one column is not offered to another), and for a traveller list the room and the tier of the lines that do not say; "Retenir ces correspondances" keeps the agency's own titles for next time. **Check** (`?step=check`): figures, what the list asks of the departure (seats, files, total), every line as understood with its remarks, the person it may already be and why, and a decision per line (complete that record, create, leave out); "Importer" waits for the doubtful lines and asks for a confirmation. **Result**: what was created and completed, the quote files opened on the departure, and each line with a link to its person. A draft can be abandoned; the original file can be downloaded. A reader sees the check step and the result, with nothing that writes. | `GET /person-imports/:id`, `PUT /person-imports/:id/mapping`, `GET /person-imports/:id/rows`, `POST /person-imports/:id/confirm`, `DELETE /person-imports/:id`, `GET /attachments/:id/download` |
| `/organisations` | Companies, associations, schools: search, type and city filters, active or archived, pagination; "Nouvelle organisation" opens the form in a dialog. | `GET /organisations`, `POST /organisations` |
| `/organisations/:id` | Legal identifiers (ICE, RC, IF), contact, number of bookings; edit, archive/restore, delete (a 409 `still_referenced` explains why and offers to archive instead). | `GET/PATCH/DELETE /organisations/:id` |
| `/leads` | Leads by status (tabs), "mine", "follow-ups due", source and colleague filters, search, pagination. "Nouveau prospect" opens the form in a dialog; `?new=1[&person_id=…]` opens it from the address (for that customer). | `GET /leads`, `POST /leads`, `GET /users/directory`, `GET /persons` and `GET /persons/:id` (known customer), `GET /departures` (departure picker, with `departures.read`) |
| `/leads/:id` | The request, who follows it and when, the exchanges (newest first) with a form to note one and set the next follow-up; status changes the server's state machine allows (a reason is asked for "lost"); "Créer la fiche client" (new file, or an existing one, with the server's look-alikes); attach or detach the booking; edit. Main action: "Créer la fiche client", then "Nouveau dossier" → `/bookings/new?lead_id=…&person_id=…`. | `GET /leads/:id`, `PATCH /leads/:id`, `POST /leads/:id/status`, `POST /leads/:id/activities`, `POST /leads/:id/convert`, `GET /bookings` (booking picker, with `bookings.read`) |

## Files

- `index.tsx` – the module definition (navigation, routes, dictionaries).
- `data.ts`, `organisationsData.ts`, `leadsData.ts`, `importData.ts` – the requests, as TanStack Query hooks; types mirror the server's answers. Query keys start with `crm`.
- `CustomersPage`, `CustomerFormPage`, `CustomerPage` (+ `CustomerDocuments`, `CustomerRelations`, `CustomerHistory`), `OrganisationsPage`, `OrganisationPage`, `OrganisationForm`, `LeadsPage`, `LeadPage`, `LeadForm`, `ImportsPage`, `ImportPage` (+ `ImportColumns`, `ImportCheck`, `ImportResult`) – the screens.
- `importParts.tsx` – what the import pages share: the wording of a refused file and of a refused confirmation, the remark and status pills.
- `parts.tsx`, `leadParts.tsx` – shared pieces (names in both scripts, person / departure / booking / colleague pickers, country list, look-alike list, date-and-time field, status pills).
- `format.ts` – the small rules the forms share with the server (phone, identity number, dates) and the wording of server field errors.
- `url.ts` – list state (search, filters, page) kept in the address.
- `tones.ts`, `crm.css` – status colours and the module's own styles (`crm-` classes, kit tokens, logical properties).
- `i18n/` – French, Arabic and English texts, one file per group of pages, and `error.<code>` sentences for the rule codes of the crm and files endpoints.

## Decisions worth knowing

- A scan is uploaded for the document (`entity_type=person_document`), then named on it (`attachment_id`); the scan it replaces is deleted. Deleting a document first takes its scan off, because the server refuses to delete a document that still has files.
- POSTs that must not happen twice (person, document, organisation, lead, activity) carry an idempotency key made once per form; the activity form takes a new one after each success.
- The customer a lead is linked to is set by "Créer la fiche client" and is not changed afterwards from these screens.
- The server words field problems in English: they are reworded by kind of field (phone, e-mail, date, amount) where that says enough, and shown as sent otherwise.
- Imports live under `/customers/import` and are readable with `crm.read`, so a colleague can see what a list created. The way in from a departure is a button on its page, shown only when the departure is open and the user holds `crm.write` and `bookings.write`.
- An import sends only the decisions the person changed; every other line follows the server's suggestion. "Create" is not offered on a line whose look-alike holds the same CIN, because the server never accepts two persons with one CIN.
- The check step reads the same address as the result. When the import turns out to be confirmed meanwhile (by a colleague, or a moment ago), the import is read again and the page moves on to the result.
- The file picker also accepts the old `.xls`, although the server refuses it: the refusal says how to save it again, which helps more than a file the person cannot find in the picker.
- The 5 MB limit has its own sentence (`crm.import.too_large`), because the kit's `error.file_too_large` speaks of the 10 MB of scans.
- `error.departure_not_open` and `error.tier_invalid` are worded by the bookings module and not repeated here: one key has one text in the whole application.
