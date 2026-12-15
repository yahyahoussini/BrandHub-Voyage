# visa — document checklists, visa cases, passports in custody, manifests, visa papers

The paper chain of a trip: which documents each traveller owes and where each one stands, the visa cases, the passports
the agency holds, and the lists handed to hotels and airlines.
All addresses are under `/api`. Errors answer `{ error: { code, message, details? } }`. Dates are `YYYY-MM-DD`, instants ISO 8601.
Permissions: `visa.read`, `visa.write`. Field names are the table columns (`db/migrations/0006_documents_visa.sql`, plus `0170_visa_case_cancellation.sql`).

**Who travels**: an `active` traveller of a file in status `confirmed` or `completed`. Checks, visa cases, boards and manifests are
for these travellers only. **Branches**: a departure or a file of a branch the user does not work in answers 404, like another agency's.
**Today** is the agency's calendar day.

## Document requirements

Row: `id, agency_id, departure_id, booking_kind, code, label, label_ar, document_kind, applies_to, is_mandatory, min_validity_months, sort_order, created_at, updated_at`.

- A row with `departure_id` null is an **agency default** for one `booking_kind` (`umrah`, `organised_tour`, `alacarte`, `umrah_service`, `single_service`).
- A row with a `departure_id` belongs to that departure's **own list**. As soon as a departure has one row of its own, only its own
  list applies to its travellers: the defaults are ignored for it. Start a departure's list with `copy-defaults`, then edit it.
  A departure whose own list is emptied falls back on the defaults.
- `applies_to`: `all`, `adult` (18 or more on the day of departure), `minor`, `woman` (adult, sex F), `man` (adult, sex M).
  Without a birth date, the traveller's `pax_type` decides (`adult` or not). A traveller without recorded sex matches neither `woman` nor `man`.
- `document_kind` (optional): the kind of `person_document` that satisfies the requirement (`passport`, `cin`, `residence_card`, `vaccination`, `photo`,
  `family_book`, `marriage_certificate`, `birth_certificate`, `parental_authorisation`, `other`). It feeds the `auto` hint of the checklist.
- `min_validity_months` (0–120, needs `document_kind`): the document must stay valid that many months after the return date. A passport
  requirement without it uses the agency setting `passport_min_validity_months`.
- `code`: letters, digits, `.`, `-`, `_` (40 at most), stored in small letters, unique inside its list.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/document-requirements` | `visa.read` | query `departure_id?`, `booking_kind?`, `q?` (code, label), `limit`, `offset` | Without `departure_id`: the agency defaults, `{ items, total }`. With it: the list that applies to that departure, `{ items, total, source }` — `source` is `departure` (its own list) or `defaults` (it has none: the defaults of its kind) |
| POST | `/document-requirements` | `visa.write` | `code`*, `label`* (≤ 200), `departure_id?`, `booking_kind?` (required without `departure_id`; with it, the departure's kind is stored), `label_ar?`, `document_kind?`, `applies_to?` (`all`), `is_mandatory?` (`true`), `min_validity_months?`, `sort_order?` (default: last) | the row |
| PATCH | `/document-requirements/:id` | `visa.write` | any of `code`, `label`, `label_ar`, `document_kind`, `applies_to`, `is_mandatory`, `min_validity_months`, `sort_order` | the row. Sending what is stored writes nothing |
| DELETE | `/document-requirements/:id` | `visa.write` | — | `{ ok: true }`. Refused (`requirement_in_use`) once a check of this requirement was acted on: make it optional instead |
| POST | `/departures/:id/document-requirements/copy-defaults` | `visa.write` | — | `{ items, total, source: "departure", copied }`. Copies into the departure's own list the defaults of its kind whose `code` it does not have yet. When the departure had no list of its own, the checks already recorded against the defaults move to the copies. Safe to repeat |

Creating, deleting a requirement or changing its `applies_to` realigns the checks of the travellers concerned (those of the departure; for a
default, those of files of that kind whose trip is not over): missing rows are created, untouched rows that no longer apply are removed.

## Sync

Safe to repeat. Also run by itself when the bookings module announces `confirmed`, `updated`, `traveller_cancelled` or `cancelled`.

| method | address | permission | answers |
|---|---|---|---|
| POST | `/departures/:id/documents/sync` | `visa.write` | the result below, for every file of the departure |
| POST | `/bookings/:id/documents/sync` | `visa.write` | the result below, for one file |

Result: `{ travellers, checks_created, checks_removed, visa_cases_created, visa_cases_reopened, visa_cases_cancelled, visa_cases_to_cancel }`.

- **Checks**: every traveller who travels gets a `document_check` (status `missing`) for each requirement that applies to them. A check
  nobody acted on (status `missing`, no note, no document, never signed) is removed when its requirement no longer applies or its traveller
  no longer travels; a check someone acted on is kept as history and no longer counts.
- **Visa cases** (one per traveller and `kind`):
  - every traveller of an **Umrah departure** gets a case `kind: umrah`, `destination_country: SA`, `supplier_id` = the departure's Saudi company.
    Until the case is submitted, `supplier_id` follows the company the departure names;
  - a **visa line** (`booking_line.kind = visa`, not cancelled) on any file gives a case to the traveller it names (`traveller_id`), or to every
    traveller of the file when it names none. Its kind is `details.visa_kind` (`umrah`, `tourist`, `schengen`, `transit`, `other`); without it:
    `schengen` or `transit` when the line's label says so, `umrah` on an `umrah` / `umrah_service` file, else `tourist`.
    `destination_country` is `details.country` (or `details.destination_country`) when it is a 2-letter code, `SA` for an Umrah visa, else the
    departure's country. `supplier_id` is the line's supplier. Two visa lines of the same kind for one traveller share one case.
- **A traveller who no longer travels** (cancelled, replaced, file cancelled) or whose visa line was removed: the case becomes `cancelled`
  (`cancel_source: sync`) unless it is `approved` or `rejected`. An **approved** case stays approved and raises the work item
  `visa_to_cancel` (on the `visa_case`, priority `high`): someone cancels the visa with the issuer, then cancels the case.
- **A traveller who travels again**: a case the sync closed goes back to `not_started` (`visa_cases_reopened`), and an open `visa_to_cancel` is
  closed. A case a person cancelled (`cancel_source: user`) stays cancelled.

## Checklist of a traveller

The checklist is computed from the requirements that apply today, so it is right even before any sync has run.
Item: `id` (null while no `document_check` row exists: run a sync), `booking_traveller_id`, `requirement_id`, `status`
(`missing`, `received`, `verified`, `rejected`, `waived`), `person_document_id`, `note`, `checked_by`, `checked_at`, `created_at`, `updated_at`,
`requirement` {id, code, label, label_ar, document_kind, applies_to, is_mandatory, min_validity_months, sort_order} and `auto`.

`auto` (null when the requirement names no `document_kind`): `{ document_kind, present, person_document_id, number, expires_on, issued_on, required_until, valid, reason, rule, vaccinate_by }`,
read from the person's **newest** document of that kind (the one that expires last). `required_until` = the return date + `min_validity_months`
(a passport without it: the agency's `passport_min_validity_months`; any other kind: 0). `reason`: `not_on_file`, `no_expiry_date` (passport
without expiry date), `expires_too_soon`, or null when `valid`. It is a hint: it never changes a status by itself.

**Meningitis rule** (`rule: "meningitis"`): a requirement of kind `vaccination` for a trip to Saudi Arabia (an Umrah file, an Umrah departure, or
a departure whose country is `SA`) is read with the Saudi rule for the meningitis ACWY vaccine, not the plain one. The arrival day is the departure
day (the file's first day without a departure). `required_until` = the arrival day; `vaccinate_by` = 10 days before it. `reason`:
`not_on_file`, `no_vaccination_date` (no `issued_on` on the document), `vaccinated_too_late` (injected less than 10 days before arrival),
`vaccination_expired` (no longer valid on arrival: the certificate's own `expires_on` when it has one, else `issued_on` + the agency's
`meningitis_validity_years`, 3 by default). Every other requirement keeps `rule: null` and `vaccinate_by: null`.

`completeness`: `{ mandatory_total, mandatory_done, complete, blocking[] {requirement_id, code, label, status} }`. A mandatory document counts
once it is `verified` or `waived`; `received` is not yet checked.

| method | address | permission | body | answers |
|---|---|---|---|---|
| GET | `/travellers/:id/document-checks` | `visa.read` | — | `{ traveller {id, booking_id, booking_ref, booking_kind, booking_status, departure_id, person_id, pax_type, status, names, sex, birth_date, nationality, phone, is_live}, items, total, completeness }` |
| POST | `/document-checks/:id/status` | `verified`, `waived`, or changing a check that is verified / waived: `visa.write`. `received`, `rejected`, `missing`: `visa.write` or (`visa.read` + `bookings.write`) | `to`*, `note?`, `person_document_id?` (a document of the same person and, when the requirement names a kind, of that kind; null unlinks) | the item. `rejected` needs a `note`. A note is kept only while the status does not move; `missing` unlinks the document. Sending what is stored writes nothing |
| POST | `/departures/:id/documents/auto-verify` | `visa.write` | — | `{ received, checks[] {id, booking_traveller_id, requirement_id, person_document_id}, not_valid[] {id, booking_traveller_id, requirement_id, reason, expires_on, required_until} }`. Passport checks still `missing` whose traveller has a valid passport on file become `received` and are linked to it — never `verified`: a person verifies. Creates missing check rows first |

## Documents board of a departure

| method | address | permission | answers |
|---|---|---|---|
| GET | `/departures/:id/documents` | `visa.read` | `{ departure {id, code, title, kind, status, departs_on, returns_on, documents_deadline, days_to_documents_deadline}, requirements_source, requirements[] (requirement + applies_to_count + counts per status), travellers[] {traveller_id, booking_id, booking_ref, person_id, pax_type, is_lead, names (Latin and Arabic), sex, birth_date, phone, cells[], completeness}, totals {travellers, complete, incomplete, mandatory_total, mandatory_done, percent}, blocking[] {traveller_id, booking_id, booking_ref, first_name, last_name, phone, missing[]} }` |

`cells` has one entry per column of `requirements`, in the same order: the checklist item, or null where the requirement does not apply to
that traveller. `blocking` lists the travellers with a mandatory document not yet verified or waived.

## Visa cases

Case as answered: the `visa_case` columns (`id, booking_traveller_id, departure_id, kind, destination_country, status, supplier_id, application_ref,
submitted_on, decided_on, visa_no, issued_on, enter_by, max_stay_days, entered_on, exited_on, rejection_reason, fee_minor, fee_currency, notes,
cancelled_at, cancelled_by, cancel_reason, cancel_source, created_at, updated_at`) + `supplier_name`, `travel_start`, `travel_end` (the departure's
dates, else the file's), `departure` {id, code, title, kind, status, visa_deadline} or null, `traveller` {id, person_id, booking_id, booking_ref,
pax_type, is_live, first_name, last_name, first_name_ar, last_name_ar, sex, birth_date, nationality, phone, passport_no, passport_expires_on}
and `warnings[]` {code, message}.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/visa-cases` | `visa.read` | query `departure_id?` (also accepted as `departure`), `status?` (one or several, comma-separated), `kind?`, `q?` (traveller name / phone / CIN, file ref, application ref, visa number, passport number), `booking_id?`, `traveller_id?`, `limit`, `offset` | `{ items, total }`, by travel date then name |
| GET | `/visa-cases/:id` | `visa.read` | — | the case |
| GET | `/departures/:id/visas` | `visa.read` | — | `{ departure {id, code, title, kind, status, departs_on, returns_on, visa_deadline, days_to_visa_deadline}, chain (Umrah departures, else null), counts {one number per status}, total, not_submitted, travellers_without_case (Umrah: travellers the sync has not given a case yet), warnings[] {code, message, count, visa_case_ids}, items }` |
| GET | `/visa-progress` | `visa.read` | query `q?` (departure code or title, French or Arabic), `kind?` (`umrah`, `organised_tour`), `status?` (departure statuses, one or several, comma-separated; absent = `open`, `closed`, `departed`), `from?`, `to?` (departure day), `limit`, `offset` | `{ items, total, today }`, nearest departure first. One line per departure of the caller's branches: `{ departure {id, code, title, title_ar, kind, status, departs_on, returns_on, visa_deadline, days_to_visa_deadline}, counts {one number per status}, total, not_submitted, travellers_without_case, chain {ok, missing[]} (Umrah departures, else null) }` — the same numbers as the board of that departure, for every departure in one answer. It needs no right on the departures module |
| PATCH | `/visa-cases/:id` | `visa.write` | any of `application_ref`, `submitted_on`, `decided_on`, `visa_no`, `issued_on`, `enter_by`, `max_stay_days` (1–3650), `fee_minor`, `fee_currency`, `notes`, `supplier_id`, `destination_country` (2 letters) | the case. Corrects data, never the status. Sending what is stored writes nothing |
| POST | `/visa-cases/:id/status` | `visa.write` | `to`* + the fields of that move (below) | the case |
| POST | `/departures/:id/visas/bulk-status` | `visa.write` | `ids`* (1–500 cases of this departure), `to`*, the shared fields of that move (never `visa_no`), `visa_numbers?` {case id: number} when approving, `application_refs?` {case id: reference} when submitting (overrides the shared `application_ref`) | `{ to, changed, unchanged[] (ids already in that status), items }`. All or nothing: one refusal answers `bulk_refused` and nothing is written. An id that is not a case of this departure: 404 |

`chain`: `{ ok, missing[], saudi_company {id, name, licence_no, is_active} | null, nusuk_contract {id, reference, season_label, starts_on, ends_on, status} | null }`.

### The machine

`not_started → documents_pending → ready_to_submit → submitted → approved | rejected`, one step at a time; any state `→ cancelled`.
Three moves back exist: `ready_to_submit → documents_pending` (a document turned out wrong), `rejected → documents_pending` (the request is prepared
again: `application_ref`, `submitted_on`, `decided_on`, `rejection_reason` are cleared) and `cancelled → not_started` (a person reopens the case: it
starts empty). Any other move: `bad_status`. A traveller who no longer travels: the case can only be cancelled (`not_travelling`).
A field that does not belong to the move is refused (400).

| to | accepts | needs |
|---|---|---|
| `documents_pending` | — | — |
| `ready_to_submit` | — | every mandatory check of the traveller `verified` or `waived` (`documents_incomplete`, `details.missing` lists them). For `kind: umrah`: the chain (`chain_incomplete`, `details.missing` names the links) |
| `submitted` | `application_ref`, `submitted_on` | the two conditions of `ready_to_submit` again, and `application_ref` or `submitted_on`, sent or already stored (`submission_details_required`). `submitted_on` defaults to today |
| `approved` | `visa_no`, `issued_on`, `decided_on`, `enter_by`, `max_stay_days` | `visa_no` and `issued_on`, sent or already stored (`approval_details_required`, `details.missing`). `decided_on` defaults to `issued_on`. `enter_by` and `max_stay_days` are stored as given: they are the issuer's decision, not a rule |
| `rejected` | `reason`, `decided_on` | `reason` (`reason_required`), stored in `rejection_reason`. `decided_on` defaults to today |
| `cancelled` | `reason` | — . Stores `cancelled_at`, `cancelled_by`, `cancel_reason`, `cancel_source: user`; closes an open `visa_to_cancel` |
| `not_started` | — | from `cancelled` only |

**The chain of an Umrah visa.** For a case of an Umrah departure: the departure's `saudi_company_id` and `nusuk_contract_id`. For an Umrah visa
sold without an Umrah departure: the case's `supplier_id` and that company's Nusuk contract that best fits the travel dates. Links
(`details.missing`): `saudi_company_missing`, `saudi_company_wrong_kind` (not a `saudi_umrah_company`), `saudi_company_inactive`,
`nusuk_contract_missing`, `nusuk_contract_wrong_kind` (not `nusuk_agent`), `nusuk_contract_other_company`, `nusuk_contract_not_active`,
`nusuk_contract_not_covering_dates` (its `starts_on`–`ends_on` must cover departure day to return day; an empty side covers everything).

### Warnings

On each case (`warnings`) and summed on the board. Cancelled and rejected cases, and cases of travellers who no longer travel, carry none.

| code | when | work item |
|---|---|---|
| `enter_by_before_departure` | `enter_by` is before the departure day and no entry is recorded | kind `enter_by_before_departure` on the `visa_case`, priority `high` |
| `stay_exceeds_visa` | the return day is after (start of stay) + `max_stay_days`, and no exit is recorded. Start of stay = `entered_on` once recorded; before that, the departure day, or `enter_by` when it is earlier | kind `stay_exceeds_visa` on the `visa_case`, priority `high` |
| `visa_deadline_near` | the departure's `visa_deadline` is 7 days away or less (or passed), the case is `not_started`, `documents_pending` or `ready_to_submit`, and the departure is not completed or cancelled | none |
| `evisa_missing` | an Umrah case is `approved`, has no e-visa file, no entry is recorded, and the departure is not departed, completed or cancelled | none |

The two work items are raised and closed by the server whenever a case is written (PATCH, status, bulk, entry, exit), by every sync, and by
the job `visa.alerts` (every hour, for trips not over for more than 30 days), which is how a change of the departure's dates made in another
module is picked up. Reading a board writes nothing; the warnings on the boards are always computed live.

## Travel tracking

| method | address | permission | body | answers |
|---|---|---|---|---|
| POST | `/visa-cases/:id/entry` | `visa.write` | `entered_on`* (a day, or null to remove) | the case. Needs an `approved` case (`not_approved`); not after today (`date_in_future`); not after a recorded exit (`exit_before_entry`); cannot be removed while an exit is recorded (`exit_recorded`) |
| POST | `/visa-cases/:id/exit` | `visa.write` | `exited_on`* (a day, or null to remove) | the case. Needs an entry (`not_entered`), on or after it (`exit_before_entry`), not after today (`date_in_future`) |
| GET | `/departures/:id/visas/still-abroad` | `visa.read` | — | `{ departure, today, items[], total, overstayed }`. Once today is after the return day: every case of the departure with an entry and no exit — `visa_case_id, kind, status, visa_no, entered_on, enter_by, max_stay_days, booking_traveller_id, person_id, booking_id, booking_ref, names, sex, phone, emergency_name, emergency_phone, passport_no, days_since_return, stay_until` (`entered_on + max_stay_days`, null when unknown), `overstayed`, `days_left`. Empty until the return day has passed |

## Passports in custody

Every hand-over is one line of `passport_custody`; the last line of a person says where their passport is (`v_passport_location`).
Everything recorded by one `POST /passports/moves` shares one `batch_id`: that is the family's or the group's hand-over, and its slip can be printed again from it.
`holder`: `agency`, `partner`, `guide`, `customer`, `lost`, or `none` when the passport was never handled.

| action | holder after | rule |
|---|---|---|
| `received_from_customer` | `agency` | refused when the agency already holds it (`already_in_custody`) |
| `returned_from_partner` | `agency` | refused when the agency already holds it (`already_in_custody`). Also the way a passport comes back from a guide, or is found after a loss. Without `counterparty`, the line takes the name of whoever had it |
| `sent_to_partner` | `partner` | the agency must hold it (`not_in_custody`); `counterparty` required (`counterparty_required`) |
| `handed_to_guide` | `guide` | the agency must hold it (`not_in_custody`); `counterparty` required (`counterparty_required`) |
| `returned_to_customer` | `customer` | the agency must hold it (`not_in_custody`) |
| `stored` | `agency` | putting a held passport away, or moving it to another place inside the agency: the agency must hold it (`not_in_custody`) and `location` is required (`location_required`). `visa.write` only. It is not a hand-over: it has no slip (`no_slip`) |
| `lost` | `lost` | always accepted. Raises the work item `passport_lost` on the `person`, priority `urgent`; it is closed when the passport comes in again |

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| POST | `/passports/moves` | `visa.write`; `received_from_customer` and `returned_to_customer` also with `visa.read` + `bookings.write` | `person_ids` or `traveller_ids`* (one of the two, 1–500), `action`*, `counterparty?` (≤ 200), `location?` (≤ 200; the agency's own list of places is in its settings, `passport_storage_places`, but any text is accepted), `note?` | `{ action, holder, batch_id, moved, ids[], items[] }`. One line per person (a person named twice counts once), dated now, linked to the person's newest passport on file (or to none) and, with `traveller_ids`, to the traveller. All or nothing: if the rule refuses one person, nothing is recorded and `details.persons` lists who and their holder |
| GET | `/passports` | `visa.read` | query `departure_id?`, `holder?`, `q?` (name, phone, CIN, passport number), `location?` (one storage place, whatever the capitals), `without_location?` (`1`: held by the agency with no place written), `booking_id?` (one file of the departure; needs `departure_id`), `limit`, `offset` | `{ items, total, counts {one number per holder}, places[] {location, n} }`. `places`: what each storage place holds among the passports the agency has (`location: null`: no place written); like `counts`, it ignores the `holder`, `location` and `without_location` filters. With `departure_id`: one row per traveller of the departure who travels, handled or not (`holder: none`). Without: every person whose passport was ever handled (`holder=none` then needs `departure_id`). Row: `person_id, first_name, last_name, first_name_ar, last_name_ar, nationality, phone, holder, last_action, last_at, counterparty, location, person_document_id, passport_no, passport_expires_on, booking_traveller_id, booking_id, booking_ref` (the last three with `departure_id` only). `counts` ignores the `holder` filter |
| GET | `/persons/:id/passport-custody` | `visa.read` | — | `{ person, current {holder, last_action, last_at, counterparty, location, person_document_id, booking_traveller_id}, items[], total }`, newest line first |
| GET | `/passports/batches` | `visa.read` | query `departure_id?`, `limit` (≤ 200, default 30), `offset` | `{ items[] {batch_id, action, holder, at, total, counterparty, location, user_id, user_name, names[] (the first three)}, total }`, newest first. One line per recorded hand-over; `counterparty` and `location` are given when every passport of the hand-over has the same. Lines recorded before `batch_id` existed are not listed |
| GET | `/passports/slip` | `visa.read` | query `ids` (comma-separated ids of custody lines, as answered by `moves`) or `batch` (a `batch_id`), one of the two | `{ batch_id (when every line is of one hand-over, else null), agency {legal_name, trade_name, licence_type, licence_no, city, address, phone, email}, action, direction (incoming / outgoing), counterparty, location, date (agency day), handled_by[] {id, full_name}, passports[] {passport_custody_id, person_id, names (Latin and Arabic), nationality, passport_no, passport_expires_on, booking_ref, at, note}, total }`. The lines must be one hand-over: same action, same counterparty, same day (`slip_mixed`). A change of place (`stored`) has no slip (`no_slip`). An unknown id or batch: 404 |

Custody line (`items` of `moves` and of the history): `id, person_id, person_document_id, booking_traveller_id, batch_id, action, holder, at, location, counterparty, user_id, user_name, note,
created_at, first_name, last_name, first_name_ar, last_name_ar, nationality, phone, passport_no, passport_expires_on, booking_ref`.

## Manifest

One line per traveller who travels, by family name.

| method | address | permission | query | answers |
|---|---|---|---|---|
| GET | `/departures/:id/manifest` | `visa.read` | `stay_id?`, `format?` `json` (default) or `csv` | json: `{ departure, stay (the stay asked for, else null), rooming_plan {id, version, status, published_at, sent_at} or null, stays[] (all stays of the departure), items[], total, totals {men, women, adults, children, infants, without_passport, without_visa, without_room} }`. Item: `no, traveller_id, booking_id, booking_ref, person_id, pax_type, is_lead, first_name, last_name, first_name_ar, last_name_ar, sex, birth_date, nationality, passport_no, passport_expires_on, visa_no, phone, tier_id, tier_code, tier_name, stay_id, stay_city, hotel_name, room_label, hotel_room_no, mahram_person_id, mahram_name`. csv: the file `manifeste-<code>[-<city>].csv` |
| GET | `/departures/:id/manifest/airline` | `visa.read` | `format?` `json` (default) or `csv` | json: `{ departure, items[], total, incomplete }`. Item: `no, traveller_id, person_id, booking_ref, name, last_name, first_name, title, birth_date, passport_no, passport_expires_on, nationality, missing[]`. csv: the file `liste-compagnie-<code>.csv` with `NO;NAME;DATE OF BIRTH;PASSPORT NO;PASSPORT EXPIRY;NATIONALITY` |

- **Passport**: the person's newest passport (the one that expires last). **Visa number**: the traveller's approved visa case.
- **Room**: `room.label` and `room.hotel_room_no` from the newest plan of the stay whose status is `published`, `sent_to_hotel` or `locked`
  (drafts and superseded plans are ignored); empty when the stay has no such plan or the traveller is not placed in it.
  With `stay_id`: that stay, and when the stay belongs to one tier, only the travellers of that tier are listed. Without: each traveller's first stay.
- **Airline name**: `LASTNAME/FIRSTNAME TITLE`, capital Latin letters and spaces only (accents removed). The names printed on the passport
  (`surname_latin`, `given_names_latin`) are used when both are on file, else the person's names. `TITLE` by age on the day of departure:
  `INF` under 2, `CHD` under 12, else `MR` / `MRS` from the person's sex (or civility when no sex is recorded). Without a birth date the
  traveller's `pax_type` decides. When nothing says whether it is `MR` or `MRS`, the title is left out and `missing` contains `title`.
- **CSV**: semicolon-separated, UTF-8 with a byte-order mark, CRLF line ends, dates `YYYY-MM-DD`. A cell a spreadsheet would run as a formula
  is prefixed with an apostrophe (phone numbers keep their `+`).

## Visa papers

### E-visa file of a case

The file the issuer sends once the visa is granted (the Umrah visa is only this file): PDF, JPEG, PNG or WebP, 10 MB at most, its type read
from its first bytes. One per case; a new one replaces the old (the old row and file are deleted). The files are rows of `attachment` with
`entity_type: visa_case`, written through `domain/file-store`; the files module does not serve them (unknown record type), this module does,
with its own rights and branch check. A case answers `evisa` {attachment_id, file_name, mime_type, size_bytes, uploaded_at} or null.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| POST | `/visa-cases/:id/evisa` | `visa.write` | the file's bytes as the body; query `file_name?` | the case. Only a `submitted` or `approved` case (`evisa_not_expected`), not cancelled (`case_closed`), of a traveller who travels (`not_travelling`) |
| GET | `/visa-cases/:id/evisa` | `visa.read` | — | the file, as an attachment. 404 when there is none |
| DELETE | `/visa-cases/:id/evisa` | `visa.write` | — | the case without its file. 404 when there is none |
| POST | `/departures/:id/visas/evisa-match` | `visa.write` | one file as the body; query `file_name?`, `kind?` (a visa kind: only cases of that kind) | `{ status, matched_by (file_name, content or null), case (or null), candidates[] {visa_case_id, traveller, passport_no, kind}, reason? }`. One file of a bulk drop, placed on the case of this departure (not cancelled) whose passport number it names: in its file name first, else in the text of the PDF (plain or in compressed streams). Numbers are compared on letters and digits only, 5 at least. `status`: `attached`; `already_attached` (the same bytes are on that case); `already_has_evisa` (another file is: nothing is replaced, a person replaces it on the case); `not_expected` (that case cannot hold one, `reason` says why); `unmatched` (no passport named); `ambiguous` (several, `candidates` lists them). Nothing is written but on `attached` |
| GET | `/departures/:id/visas/evisas.zip` | `visa.read` | — | a zip of every e-visa of the departure's cases not cancelled, stored uncompressed, named `NNN-LASTNAME-Firstname-PASSPORT.ext` in the order of the list (name, then kind). `no_evisa` when there is none; `evisa_file_missing` when a file is no longer on disk |

### Travel insurance of a traveller

One per traveller (`travel_insurance`). Warnings (computed, never stored, no work item): `starts_after_departure`, `ends_before_return`,
`below_schengen_minimum` (the traveller has a Schengen case not cancelled or rejected and the cover is in `EUR` below 30 000),
`schengen_cover_unknown` (such a case and no cover given), `no_certificate`.

| method | address | permission | body | answers |
|---|---|---|---|---|
| GET | `/travellers/:id/insurance` | `visa.read` | — | `{ traveller_id, booking_id, booking_ref, person_id, names, travel_start, travel_end, schengen, insurance {id, insurer, policy_no, starts_on, ends_on, cover_minor, cover_currency, notes, certificate, created_at, updated_at} or null, warnings[] }` |
| PUT | `/travellers/:id/insurance` | `visa.write` | `insurer`* (≤ 120), `policy_no`* (≤ 80), `starts_on`*, `ends_on`*, `cover_minor?` with `cover_currency?` (both or neither: `cover_incomplete`), `notes?` (≤ 2000) | the same. Creates or replaces the fields; `dates_reversed` when it ends before it starts; `not_travelling`. Sending what is stored writes nothing |
| DELETE | `/travellers/:id/insurance` | `visa.write` | — | the same with `insurance: null`; its certificate goes with it |
| POST | `/travellers/:id/insurance/certificate` | `visa.write` | the file's bytes; query `file_name?` | the same. `insurance_missing` before the insurance is recorded. Replaces the earlier certificate |
| GET | `/travellers/:id/insurance/certificate` | `visa.read` | — | the file |
| DELETE | `/travellers/:id/insurance/certificate` | `visa.write` | — | the same without the certificate |
| GET | `/departures/:id/insurances` | `visa.read` | — | `{ departure, items[] (the line above, for every traveller who travels), totals {travellers, insured, without, with_warnings} }` |

### Appointments at a visa centre

`visa_appointment`: `centre`, `city`, `on_date`, `at_time` (`HH:MM`), `documents[]` (the papers to bring, ≤ 30), `notes`, `outcome` (`booked`,
`attended`, `missed`, `cancelled`), `outcome_note`, `outcome_at`, `outcome_by`. A case holds one `booked` appointment at a time.

| method | address | permission | body | answers |
|---|---|---|---|---|
| GET | `/visa-cases/:id/appointments` | `visa.read` | — | `{ items }`, newest day first |
| POST | `/visa-cases/:id/appointments` | `visa.write` | `centre`*, `on_date`*, `at_time`*, `city?`, `documents?`, `notes?` | the appointment. `appointment_already_booked`; `case_closed` (cancelled case); `not_travelling` |
| PATCH | `/visa-appointments/:id` | `visa.write` | any of `centre`, `city`, `on_date`, `at_time`, `documents`, `notes` | the appointment. Centre, city, day and hour only while `booked` (`appointment_closed`); papers and notes at any time |
| POST | `/visa-appointments/:id/outcome` | `visa.write` | `to`* (`attended`, `missed`, `cancelled`), `note?` (≤ 1000) | the appointment. Only from `booked` (`appointment_closed`); `attended` and `missed` not before the day (`appointment_in_future`) |

### Nusuk-ready file

| method | address | permission | query | answers |
|---|---|---|---|---|
| GET | `/departures/:id/visas/nusuk` | `visa.read` | `format?` `json` (default) or `csv` | Umrah departures and departures to `SA` only (`nusuk_not_saudi`). json: `{ departure, items[], totals {travellers, complete, incomplete} }`. Item: `n, traveller_id, group, surname, given_names, names_from_passport, last_name_ar, first_name_ar, sex, birth_date, birth_place, nationality, passport_no, passport_country, passport_issued_on, passport_expires_on, phone, mahram, meningitis_on, booking_ref, visa_status, application_ref, missing[]` (`passport_no`, `passport_expires_on`, `birth_date`, `sex`, `meningitis_on`). One line per traveller who travels, by group (sort order), then passport surname. Names: the passport's machine-zone names when on file, else the person's, in Latin capitals without accents. csv: `nusuk-<code>.csv`, French headers with the two Arabic name columns |

The file is prepared for the agency's Saudi company to type or import into Nusuk; nothing is sent from here.

## Codes (422 unless said otherwise)

| code | meaning | `details` |
|---|---|---|
| `duplicate` (409) | the list already has a requirement with this `code` | `field: "code"` |
| `requirement_in_use` | deleting a requirement that checks were recorded against | `checks` |
| `departure_locked` | the departure is completed or cancelled: its own list no longer changes | `status` |
| `not_travelling` | the traveller no longer travels: their checks are closed, their visa case can only be cancelled | |
| `check_not_applicable` | the check belongs to a requirement that no longer applies to the traveller | |
| `note_required` | rejecting a document without saying why | |
| `document_not_of_traveller` | `person_document_id` is on another person's file | |
| `document_wrong_kind` | `person_document_id` is not of the kind the requirement names | `expected`, `got` |
| `bad_status` | a move the machine does not have | `from`, `to`, `allowed` |
| `documents_incomplete` | mandatory documents not verified or waived | `visa_case_id`, `booking_traveller_id`, `missing[]` {requirement_id, code, label, status} |
| `chain_incomplete` | Umrah: the Saudi company or the Nusuk contract is missing or not valid on the travel dates | `visa_case_id`, `missing[]` (links), `saudi_company`, `nusuk_contract` |
| `submission_details_required` | neither `application_ref` nor `submitted_on` | `missing` |
| `approval_details_required` | `visa_no` or `issued_on` missing | `missing` |
| `reason_required` | rejecting a visa case without a reason | |
| `date_in_future` | `submitted_on`, `issued_on`, `decided_on`, `entered_on` or `exited_on` after today | `field`, `value`, `today` |
| `bulk_refused` | at least one case of the batch cannot move; nothing was written | `to`, `failures[]` {id, traveller, booking_ref, code, message, details} |
| `case_closed` | changing anything but `notes` on a cancelled case | |
| `supplier_from_departure` | changing the supplier of an Umrah case of an Umrah departure (change the departure's Saudi company) | |
| `not_approved` | recording an entry on a case that is not approved | `status` |
| `not_entered` | recording an exit without an entry | |
| `exit_before_entry` | the exit would be before the entry | |
| `exit_recorded` | removing an entry while an exit is recorded | |
| `not_in_custody` | sending, handing to a guide or giving back a passport the agency does not hold | `action`, `persons[]` {person_id, name, holder} |
| `already_in_custody` | receiving a passport the agency already holds | `action`, `persons[]` {person_id, name, holder} |
| `counterparty_required` | sending to a partner or handing to a guide without saying to whom | |
| `location_required` | putting a passport away (`stored`) without saying where | |
| `no_slip` | asking the slip of a change of place | |
| `slip_mixed` | the lines asked for are not one hand-over | `differs[]` (`action`, `counterparty`, `day`) |
| `unsupported_file`, `empty_file` | an e-visa or certificate that is not a PDF, JPEG, PNG or WebP, or is empty | |
| `evisa_not_expected` | keeping an e-visa on a case that is not submitted or approved | `visa_case_id`, `status` |
| `no_evisa`, `evisa_file_missing` | the zip of a departure that has no e-visa, or whose file is no longer on disk | `visa_case_id` |
| `insurance_missing` | a certificate before the insurance | |
| `dates_reversed`, `cover_incomplete` | insurance ending before it starts; an amount of cover without its currency, or the reverse | |
| `appointment_already_booked` | a second booked appointment on one case | `appointment_id`, `on_date` |
| `appointment_closed` | changing the day of, or recording again what happened to, an appointment no longer booked | `outcome` |
| `appointment_in_future` | attended or missed before the day | `on_date`, `today` |
| `nusuk_not_saudi` | the Nusuk file of a departure that does not go to Saudi Arabia | `kind`, `destination_country` |

## Work items

| kind | on | priority | raised when | closed when |
|---|---|---|---|---|
| `visa_to_cancel` | `visa_case` | high | a traveller with an approved visa no longer travels | the case is cancelled, or the traveller travels again |
| `enter_by_before_departure` | `visa_case` | high | the warning of that name appears | it disappears |
| `stay_exceeds_visa` | `visa_case` | high | the warning of that name appears | it disappears |
| `passport_lost` | `person` | urgent | a passport is declared lost | it comes in again (`received_from_customer`, `returned_from_partner`) |

## Journal

`document_requirement.created`, `.updated` (`detail.changed`), `.deleted` (on the `document_requirement`); `departure.document_requirements_copied`
(on the `departure`); `visa.documents_synced` (on the `departure` or the `booking`, with the result, only when something changed);
`document_check.status_changed` (on the `document_check`; `detail.from`, `detail.to`, `auto: true` when auto-verify did it);
`visa_case.status_changed` (on the `visa_case`; `detail.from`, `detail.to`, what the move stored, and `cancel_source: "sync"` or `by: "sync"` when
the sync did it); `visa_case.updated` (`detail.changed` {field: {from, to}}); `visa_case.entry_recorded`, `visa_case.exit_recorded` (`detail.from`, `detail.to`);
`visa_case.evisa_attached` (`detail.file_name`, `sha256`, `size_bytes`, `matched_by`, `replaced`), `visa_case.evisa_removed`;
`travel_insurance.saved` (`detail.created`, the fields or `changed`), `.removed`, `.certificate_attached`, `.certificate_removed` (on the `travel_insurance`);
`visa_appointment.created`, `.updated` (`detail.changed`), `.outcome` (`detail.from`, `to`, `note`) (on the `visa_appointment`);
`passport.moved` (on the `person`, one line per passport; `detail.action`, `from_holder`, `to_holder`, `counterparty`, `location`, `passport_custody_id`, `person_document_id`, `batch_id`).

## Not built

- A passport movement is always dated at the moment it is recorded: there is no way to record yesterday's hand-over with yesterday's date.
- Entries and exits are recorded one case at a time (no group endpoint).
- The slip is data for the screen that prints it; the server renders no PDF.
- `visa_deadline_near` and `evisa_missing` are warnings on the boards only: they raise no work item.
- No single PDF of a group's e-visas: the server has no PDF library. The zip holds the files; the screen prints the pictures and the list.
- A PDF whose text is drawn with an embedded font's own codes cannot be read for a passport number: such a file is placed by its name or by hand.
- The Nusuk file follows the fields this module holds; it is not checked against a real Nusuk import template.
