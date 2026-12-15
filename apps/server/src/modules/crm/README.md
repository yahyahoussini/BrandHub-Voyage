# crm

The people and organisations the agency deals with, their identity papers and family links, and the prospects (leads) before there is a booking.
All addresses are under `/api`. Errors answer `{ error: { code, message, details? } }`. Reading needs `crm.read`, changing needs `crm.write`.
Dates are `YYYY-MM-DD`, instants are ISO 8601 with an offset, amounts are integers in centimes. A `?` marks an optional field; optional text sent as `""` is stored as null.

## How things are written

- **Phones** (`phone`, `phone2`, `whatsapp`, `emergency_phone`, an organisation's or a lead's `phone`) are stored in one form: `+` and digits for international numbers
  (`+…`, `00…`, `212…`), a Moroccan national number `05…`–`08…` becomes `+212…` (`0661 12 34 56` → `+212661123456`), another local number is kept as its digits (6 to 15).
  Anything else is refused (400 `validation`).
- **CIN and document numbers** are stored upper-case without spaces, dots and dashes (3 to 30 letters and digits).
- **Country codes** (`nationality`, `issuing_country`) are three letters as on a passport (`MAR`), stored upper-case.
- **Sex and civility**: `civility` `M` implies sex `M`, `MME` and `MLLE` imply `F` (filled in when `sex` is not sent); `ENF` says nothing. A contradiction is refused.

## Persons

Row: `id, agency_id, branch_id, civility, sex, first_name, last_name, first_name_ar, last_name_ar, birth_date, birth_place, nationality, cin, phone, phone2, whatsapp, email, address, city,
profession, emergency_name, emergency_phone, special_needs, notes, source, marketing_consent, consent_at, is_archived, created_by, created_at, updated_at`.
A person is never deleted: archive with `is_archived`.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/persons` | `crm.read` | query `q`, `is_archived` (default `false`), `sex`, `city` (exact, any case), `nationality`, `source`, `branch_id`, `marketing_consent`, `limit` (default 50, max 500), `offset` | `{ items, total }` by last name, first name |
| GET | `/persons/duplicates` | `crm.read` | query `first_name?`, `last_name?`, `birth_date?`, `cin?`, `phone?`, `passport_number?`, `exclude_id?` | `{ candidates, total }` — the check of `POST /persons`, nothing is created |
| GET | `/persons/:id` | `crm.read` | – | the person + `documents` (as in the documents list) + `relations` (as in the relations list) + `counts: { bookings_as_customer, bookings_as_traveller, payments, leads, attachments }` |
| POST | `/persons` | `crm.write` | `first_name`, `last_name` (1–100), `civility?` (`M`, `MME`, `MLLE`, `ENF`), `sex?` (`M`, `F`), `first_name_ar?`, `last_name_ar?`, `birth_date?` (1900 to today), `birth_place?`, `nationality?` (default `MAR`), `cin?`, `phone?`, `phone2?`, `whatsapp?`, `email?`, `address?`, `city?`, `profession?`, `emergency_name?`, `emergency_phone?`, `special_needs?`, `notes?`, `source?` (free text ≤60), `marketing_consent?`, `branch_id?` (default: the caller's home branch), `passport?` (`{ number, expires_on, issuing_country?, issued_on?, surname_latin?, given_names_latin?, mrz_line1?, mrz_line2? }`, stored as the main passport), `force?` | the person as `GET /persons/:id` |
| PATCH | `/persons/:id` | `crm.write` | any field of the create body except `passport` and `force`, plus `is_archived?` | the person as `GET /persons/:id` |

- `q` finds: every word typed in the names (Latin or Arabic), CIN, phone or e-mail, in any order, with or without accents; or a CIN or **any document number** (passport, residence card…) typed with or without spaces; or a phone number in any form (`0661…`, `+212 661…`, `00212661…`).
- `consent_at` is set when `marketing_consent` becomes true and cleared when it becomes false.
- **Duplicates.** `POST /persons` first looks for the same person. A candidate matches for one or more `reasons`:
  `cin` (same CIN), `passport` (same passport number), `name_birth_date` (same names, in any order, case and accents ignored, and same birth date), `phone_first_name` (same last nine digits in any of the person's phones, and same first name).
  Archived persons are candidates too. When there is at least one, the answer is 409 `possible_duplicate` with `details.candidates = [{ id, civility, sex, first_name, last_name, first_name_ar, last_name_ar, birth_date, cin, phone, city, is_archived, created_at, reasons[] }]` (at most 20, strongest first), unless the body carries `force: true`.
  `force` never allows a second person with the same CIN: 409 `duplicate` (`details.field = "cin"`, `details.candidates`). Changing a CIN to one already held answers 409 `duplicate` as well.

**Edits made offline.** `PATCH /persons/:id` with the header `X-Base-Version` (the `updated_at` of the copy the edit was made on) is refused with 409 `conflict`, details `current_version`, when the person changed since: the device then shows both versions and the user decides. Without the header the edit applies as before.

## Documents of a person

Row: `id, agency_id, person_id, kind, number, issuing_country, issued_on, expires_on, surname_latin, given_names_latin, mrz_line1, mrz_line2, is_primary, attachment_id, notes, created_at, updated_at`.
`kind`: `passport`, `cin`, `residence_card`, `vaccination`, `photo`, `family_book`, `marriage_certificate`, `birth_certificate`, `parental_authorisation`, `other`.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/persons/:id/documents` | `crm.read` | – | `{ items, total }`: passports first, the main one of each kind first, then the one that expires last |
| POST | `/persons/:id/documents` | `crm.write` | `kind`, `number?`, `issuing_country?`, `issued_on?`, `expires_on?`, `surname_latin?`, `given_names_latin?`, `mrz_line1?`, `mrz_line2?` (30–44 characters among `A–Z 0–9 <`, spaces removed), `is_primary?`, `attachment_id?`, `notes?` | the document |
| PATCH | `/persons/:id/documents/:docId` | `crm.write` | any field of the create body | the document |
| DELETE | `/persons/:id/documents/:docId` | `crm.write` | – | `{ ok: true }` |
| GET | `/persons/:id/passport-check` | `crm.read` | query `on?` (date, default today in Morocco), `months?` (0–120, default: the agency's setting `passport_min_validity_months`) | `{ ok, passport, expires_on, reason, on, months, required_until }` |

- A passport needs `number` and `expires_on`; its MRZ lines are optional and, when given, have 44 characters each.
- `is_primary: true` takes the mark away from the person's other documents of the same kind.
- `attachment_id` (the scan) must be a file uploaded through `/attachments` for this person (`entity_type=person`) or for this document (`entity_type=person_document`).
- The same kind and number cannot be recorded twice for one person (409 `duplicate`, `details.document_id`).
- A document that a visa file points at cannot be deleted (409 `still_referenced`).
- **Passport check**: the newest passport is the one that expires last. `ok` is true when it expires on or after `required_until` = `on` + `months` months (calendar months).
  `reason` is null when ok, else `no_passport`, `no_expiry_date`, `expired` (before `on`) or `expires_too_soon`. `passport` is the document row or null.

## Relations of a person

A row reads "`related_person` is the `relation` of the person". `relation`: `spouse`, `parent`, `child`, `sibling`, `grandparent`, `grandchild`, `mahram`, `ward`, `guardian`, `other_family`.
Every relation is stored from both sides; the other side gets the inverse: spouse ↔ spouse, sibling ↔ sibling, other_family ↔ other_family, parent ↔ child, grandparent ↔ grandchild, mahram → ward, guardian → ward,
and ward → `mahram` when the person who looks after the ward is a man, `guardian` otherwise.

Item: `{ id, person_id, related_person_id, relation, notes, created_at, inferred, related_person: { id, first_name, last_name, first_name_ar, last_name_ar, sex, birth_date, phone, is_archived } }`.
`inferred: true` marks a relation that exists only from the other person's side (imported data); it is shown inverted and can be deleted like the others.

| method | address | permission | body | answers |
|---|---|---|---|---|
| GET | `/persons/:id/relations` | `crm.read` | – | `{ items, total }` |
| POST | `/persons/:id/relations` | `crm.write` | `related_person_id`, `relation`, `notes?` (≤500) | the item + `inverse_relation` (what was written on the other side) |
| DELETE | `/persons/:id/relations/:relationId` | `crm.write` | – | `{ ok: true }`; the other side is removed with it. `:id` may be either of the two persons |

## History of a person

| method | address | permission | answers |
|---|---|---|---|
| GET | `/persons/:id/history` | `crm.read` | `{ bookings, payments, leads }` |

- `bookings` (as customer or traveller, newest travel first): `[{ id, ref, kind, status, branch_id, total_minor, currency, travel_start, travel_end, created_at, is_customer, is_traveller, traveller_status, pax_type, departure_id, departure_code, departure_title, departs_on, returns_on }]`. **null** when the caller lacks `bookings.read`.
- `payments` (made by the person, newest first): `[{ id, receipt_no, method, amount_minor, currency, stamp_duty_minor, received_at, status, instrument_status, payer_name, branch_id }]`. **null** when the caller lacks `payments.read`.
- `leads`: `[{ id, full_name, status, source, interest_kind, interest_detail, departure_id, pax_count, next_action_at, booking_id, assigned_to, branch_id, created_at }]`.
- A user limited to some branches sees only the bookings, payments and leads of those branches (and those without a branch).

## Organisations

Row: `id, agency_id, name, kind, ice, rc, if_no, address, city, contact_name, phone, email, notes, is_archived, created_at, updated_at`. `GET /organisations/:id`, `POST` and `PATCH` add `booking_count`.
`kind`: `company` (default), `association`, `school`, `administration`, `agency`, `other`.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/organisations` | `crm.read` | query `q` (name, contact, ICE, phone, e-mail), `kind`, `city` (exact, any case), `is_archived` (default `false`), `limit`, `offset` | `{ items, total }` by name |
| GET | `/organisations/:id` | `crm.read` | – | the organisation |
| POST | `/organisations` | `crm.write` | `name` (1–200), `kind?`, `ice?` (15 digits), `rc?`, `if_no?`, `address?`, `city?`, `contact_name?`, `phone?`, `email?`, `notes?` | the organisation |
| PATCH | `/organisations/:id` | `crm.write` | any field of the create body, `is_archived?` | the organisation |
| DELETE | `/organisations/:id` | `crm.write` | – | `{ ok: true }`. An organisation a booking or an invoice names answers 409 `still_referenced`: archive it instead |

## Leads

Row: `id, agency_id, branch_id, person_id, full_name, phone, interest_kind, interest_detail, departure_id, pax_count, budget_minor, source, status, lost_reason, assigned_to, next_action_at, booking_id, notes, created_by, created_at, updated_at`
+ `assigned_to_name, departure_code, departure_title, departure_departs_on, booking_ref, last_activity_at, ready_for_booking`.

- `interest_kind`: `umrah`, `organised_tour`, `alacarte`, `umrah_service`, `single_service`, `hajj`.
- `source`: `walk_in` (default), `phone`, `whatsapp`, `facebook`, `instagram`, `tiktok`, `website`, `referral`, `partner`, `other`.
- `status`: `new` → `contacted` → `quoted` → `won` or `lost`. `ready_for_booking` is true when the lead is linked to a person and still open (`new`, `contacted`, `quoted`): the booking screen can start from it.
- **Branches**: a user limited to some branches sees and changes only the leads of those branches and the leads without a branch; any other lead answers 404.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/leads` | `crm.read` | query `q` (name, interest detail, phone), `status`, `source`, `assigned_to`, `departure_id`, `person_id`, `due=true` (open leads whose `next_action_at` has come), `limit`, `offset` | `{ items, total }`: open leads first by soonest follow-up, then the closed ones, newest first |
| GET | `/leads/:id` | `crm.read` | – | the lead + `person` (`{ id, civility, sex, first_name, last_name, first_name_ar, last_name_ar, birth_date, cin, phone, city, is_archived }` or null) + `activities` (newest first, at most 200) |
| POST | `/leads` | `crm.write` | `full_name` (1–200) and `phone` — both required unless `person_id` is given (they then default to the person's); `person_id?`, `interest_kind?`, `interest_detail?` (≤500), `departure_id?`, `pax_count?` (≥1), `budget_minor?`, `source?`, `assigned_to?` (an active user; default: the caller), `next_action_at?`, `notes?`, `branch_id?` (default: the caller's home branch) | the lead, status `new` |
| PATCH | `/leads/:id` | `crm.write` | any field of the create body, `booking_id?` | the lead |
| POST | `/leads/:id/status` | `crm.write` | `status`, `lost_reason?` (≤500, required for `lost`) | the lead |
| GET | `/leads/:id/activities` | `crm.read` | – | `{ items: [{ id, lead_id, kind, body, at, user_id, user_name }], total }`, newest first |
| POST | `/leads/:id/activities` | `crm.write` | `kind` (`call`, `whatsapp`, `visit`, `email`, `note`, `quote_sent`), `body?` (≤2000, required for `note`), `at?` (not in the future; default now), `next_action_at?` | the activity + `user_name` + `lead` (the lead after the activity) |
| POST | `/leads/:id/convert` | `crm.write` | one of: nothing; `person_id`; `person` (the fields of `POST /persons` without `passport` and `force`); plus `force?` | `{ lead, person, person_created }` |

- **Status moves** (`POST /leads/:id/status`): `new` → `contacted`, `quoted`, `lost`; `contacted` → `quoted`, `lost`; `quoted` → `contacted`, `lost`; `lost` → `contacted` (reopens, clears the reason). `won` is final.
  Asking for the status the lead already has changes nothing (on a lost lead, a new `lost_reason` replaces the old one). Losing a lead clears `next_action_at`.
- **Won**: `PATCH /leads/:id` with `booking_id` (a booking the caller can reach) sets `status: won`, clears `lost_reason` and `next_action_at`, and fills `person_id` with the booking's customer when the lead had none.
  `booking_id: null` on a won lead puts it back to `quoted`.
- **Activities**: `next_action_at` in the body replaces the lead's follow-up date (`null` removes it; leaving it out keeps it). A first contact (`call`, `whatsapp`, `visit`, `email`) moves a `new` lead to `contacted`;
  `quote_sent` moves a `new` or `contacted` lead to `quoted`; a `note` never changes the status; closed leads keep theirs.
- **Convert**: links the lead to a person and leaves it ready for a booking (a `new` lead becomes `contacted`). With `person_id` the lead is linked to that person. Otherwise a person is created —
  from `person` when given, else from the lead: first word of `full_name` as first name, the rest as last name; the lead's `phone`, `source` and `branch_id` fill what `person` leaves out.
  Creation runs the duplicate check of `POST /persons` (409 `possible_duplicate` with candidates; answer with `person_id` to link one of them, or `force: true` to create anyway).
  Converting an already linked lead again answers the same person (`person_created: false`).
- There is no deletion of leads: a lead ends `won` or `lost`.

## Importing a list from Excel

A customer list, or the traveller list of a departure, read from a file the agency already has. The file goes up once and becomes a **draft**:
the program finds the sheet, the title line and what each column holds; the person corrects that, sees every line as it was understood, decides the doubtful ones, and confirms.
Nothing is written to persons or bookings before the confirmation. The code is in `import.ts` (routes), `import-file.ts` (reading `.xlsx` and `.csv`, no outside library),
`import-values.ts` (reading one cell), `import-fields.ts` (what a column can fill, the titles it knows) and `import-rows.ts` (lines, families, duplicates).

Reading needs `crm.read`, the other calls `crm.write`. A traveller list (`purpose=departure`) also needs `bookings.read` to be read and `bookings.write` to be sent, changed, confirmed or discarded.

| method | address | body / query | answers |
|---|---|---|---|
| POST | `/person-imports` | the file's bytes (`content-type: application/octet-stream`, at most 5 MB); query `file_name`, and for a traveller list `purpose=departure` with `departure_id` | the draft |
| GET | `/person-imports` | query `status?` (`draft`, `confirmed`), `departure_id?`, `limit`, `offset` | `{ items: [{ id, status, purpose, departure_id, departure_code, departure_title, file_name, file_kind, attachment_id, created_at, created_by, created_by_name, confirmed_at, counts }], total }`, newest first |
| GET | `/person-imports/:id` | – | the import (below) |
| PUT | `/person-imports/:id/mapping` | `sheet_name?`, `header_row?` (1 = first line), `columns?` (one field or null per column, in the file's order), `options?` (`{ default_occupancy? 1–6, default_tier_id? }`, traveller lists only), `remember?` | the draft, read again |
| GET | `/person-imports/:id/rows` | query `filter?`, `limit` (max 200), `offset` | the lines of a draft, or the outcomes of a confirmed import (below) |
| POST | `/person-imports/:id/confirm` | `decisions?`: `{ "<line>": { action: "create" \| "merge" \| "skip", person_id?, line? } }` | the import, confirmed, with `counts` and `files` |
| DELETE | `/person-imports/:id` | – | `{ ok: true }`. Drafts only; the file is deleted with it |

**The import**: `id, status, purpose, departure_id, file_name, file_kind (xlsx|csv), attachment_id, sheet_name, header_row, options, created_at, created_by, created_by_name, confirmed_at`,
`fields` (every field a column can fill for this purpose) and `departure` (null, or `{ id, code, title, kind, status, departs_on, returns_on, currency, capacity, tiers: [{ id, code, name }], sellable, seats_left }`).
A draft adds `sheets: [{ name, lines }]`, `columns: [{ index, title, field, samples }]` and `mapping_problems` (`name_missing` until the names have a column).
A confirmed import adds `counts: { lines, created, merged, skipped, errors, passports_added, relations_added, files_opened, travellers_added, already_booked }` and `files: [{ booking_id, ref, travellers, total_minor, customer }]`.

- **The file.** `.xlsx` (Excel, LibreOffice, Google Sheets) and `.csv` (comma, semicolon or tab; UTF-8 or Excel's Windows encoding). The old `.xls` is refused with a sentence that says to save it again as `.xlsx`.
  The original is kept as an attachment (`entity_type=person_import`, kind `import_list`); it cannot be added to or removed by hand (`not_attachable`).
- **Columns.** A column fills one field or none; no field is filled twice. Fields: `civility, sex, last_name, first_name, full_name` (family name first), `full_name_first` (first name first), `last_name_ar, first_name_ar,
  birth_date, birth_place, nationality, cin, phone, phone2, whatsapp, email, address, city, profession, emergency_name, emergency_phone, special_needs, notes, passport_number, passport_issued_on, passport_expires_on,
  passport_country, family_group` (the "Dossier" or "Famille" column: the same value on the lines of one family), `relation` (link to the head of the family), and for a traveller list `room`.
  Titles are recognised in French, Arabic and English; with `remember: true` (the screen's default) the agency's own titles are kept in `import_mapping` and recognised next time.
- **Lines of a draft** (`GET …/rows`, `filter`: `all`, `errors`, `warnings`, `duplicates`, `decide`): `{ status: "draft", counts: { lines, empty, errors, warnings, duplicates, create, merge, decide }, mapping_problems,
  departure: null | { seats_left, seats_needed, files, total_minor, currency }, items, total }`. An item: `{ line, cells, person, passport, passport_number, family, relation, room, errors: [{ code, field? }],
  warnings: [{ code, field? }], suggestion, candidates: [{ person_id, line, reasons, person }], merge: null | { person_id, line, fills, differs, adds_passport }, seat: null | { pax_type, occupancy, tier_id, price_minor },
  booked: null | { booking_id, ref } }`. `line` is the line number in the file.
- **Errors and warnings.** A line with an error is left out and reported; a warning is imported with the unreadable value left empty.
  Errors: `name_incomplete, civility_sex_mismatch, birth_date_unreadable, birth_date_out_of_range, nationality_unreadable, cin_unreadable, passport_number_unreadable, too_long, passport_expiry_unreadable`,
  and on a traveller list `room_unreadable, tier_missing, not_sold, no_bed_adult, group_too_large`.
  Warnings: `name_split_guessed, latin_name_missing, civility_unreadable, sex_unreadable, sex_missing, birth_year_only, birth_date_missing, phone_unreadable, email_unreadable, passport_no_expiry, passport_no_number,
  passport_expired, passport_issue_unreadable, passport_country_unreadable, relation_unreadable, relation_without_family, mahram_must_be_male, age_unknown, already_booked`.
- **Duplicates.** Every line is compared with the agency's persons and with the lines above it, by the reasons of `POST /persons` (`cin`, `passport`, `name_birth_date`, `phone_first_name`).
  `suggestion` is `create` (nobody alike), `merge` (same CIN or passport number: certain), `decide` (alike by name or phone: a person must say) or `none` (the line has an error).
- **Decisions** (`POST …/confirm`). Lines without a decision follow their suggestion; every `decide` line needs one (422 `decisions_missing`, `details: { lines, count }`).
  `merge` names one of the line's candidates (`person_id`, or `line` for a person created by a line above). `create` is refused when a candidate holds the same CIN.
  A decision that cannot be applied answers 422 `decision_invalid` (`details.lines: [{ line, reason: "not_a_candidate" | "cin_taken" }]`) and nothing is written.
- **Merging** fills the fields the record leaves empty and never overwrites one: a value that differs is reported in `merge.differs` and the record keeps its own.
  A passport the person does not have yet is added; it becomes the main one when it expires later than all those on record. A passport without expiry date is not recorded, but its number still recognises the person.
- **Families.** Lines with the same `family_group` are linked. The head is the line whose `relation` says so, else the first line of the group. On a customer list, a member without a relation word becomes `other_family` of the head;
  on a traveller list, no link is written without a word.
- **A traveller list** opens one **quote** file per family on the departure (customer: the head, else the first adult), through the bookings module's own pricing and checks (`domain/hooks.ts`, departure desk).
  A line's room comes from its `room` column, else from `options.default_occupancy` (2 when not set); its tier from `options.default_tier_id` (the departure's only tier when it has one).
  Quotes hold no seat. A person already travelling on the departure is completed but not added to a file (`already_booked`). The files carry `source = 'import'` and the file name in their internal notes.
  The departure must be open for sale when the file is sent and when it is confirmed (422 `departure_not_open`). A file the bookings module refuses stops the whole confirmation (422 `file_refused`, `details: { lines, code, details }`).
- **Outcomes of a confirmed import** (`GET …/rows`, `filter`: `all`, `created`, `merged`, `skipped`, `errors`): `{ status: "confirmed", counts, items: [{ line, name, outcome: "created" | "merged" | "skipped" | "error", person_id?, problems?: code[],
  booking_id?, booking_ref? }], total }`.
- **Limits**: 5 MB (413 `file_too_large`) and 5,000 lines (422 `too_many_rows`, `details: { max, lines }`).

## Codes

| status | code | meaning |
|---|---|---|
| 409 | `possible_duplicate` | the person may already be recorded; `details.candidates` lists who and why. Send `force: true` to create anyway |
| 409 | `duplicate` | another person holds this CIN (`details.field = "cin"`); or the document (same kind and number) or the relation is already recorded |
| 409 | `still_referenced` | the document or organisation is named by another record (visa file, booking, invoice) |
| 422 | `civility_sex_mismatch` | the civility and the sex do not agree (send both when changing one) |
| 422 | `passport_incomplete` | a passport needs its number and its expiry date |
| 422 | `bad_mrz` | a passport MRZ line does not have 44 characters |
| 422 | `bad_dates` | a document must expire after it is issued |
| 422 | `bad_attachment` | `attachment_id` is not a file uploaded for this person or this document |
| 422 | `document_has_files` | files are still attached to the document (`details.files`); delete them through `/attachments` first |
| 422 | `self_relation` | a person cannot be related to themselves |
| 422 | `mahram_must_be_male` | the person given as mahram is recorded as a woman |
| 422 | `lost_reason_required` | a lead cannot be marked lost without `lost_reason` |
| 422 | `booking_required` | `won` cannot be set by hand: attach the booking with `PATCH /leads/:id { booking_id }` |
| 422 | `bad_status` | the status move is not allowed (`details: { from, to, allowed[] }`); or the lead is won or lost and cannot be converted |
| 422 | `person_name_required` | the lead's name is a single word: send `person` with first and last name |
| 422 | `lead_already_linked` | the lead is already linked to another person (`details.person_id`); change it with `PATCH /leads/:id { person_id }` |
| 422 | `user_inactive` | a lead cannot be assigned to a deactivated user |
| 413 | `file_too_large` | the list is larger than 5 MB |
| 422 | `unreadable_file` | the file is not a list the program reads; `details.reason`: `old_excel`, `not_a_spreadsheet`, `damaged`, `too_large`, `empty` |
| 422 | `too_many_rows` | more than 5,000 lines (`details: { max, lines }`): cut the list in several files |
| 422 | `import_closed` | the import is confirmed: nothing more can be changed in it |
| 422 | `sheet_unknown`, `header_row_invalid`, `field_unknown`, `field_twice` | the mapping names a sheet the file does not have, a title line below the last line, a field no column can fill, or the same field for two columns |
| 422 | `tier_invalid` | the tier chosen for a traveller list does not belong to its departure |
| 422 | `mapping_incomplete` | no column holds the names yet (`details.missing`) |
| 422 | `nothing_to_import` | no line of the list can be read with the columns chosen |
| 422 | `decisions_missing`, `decision_invalid` | some doubtful lines have no decision, or a decision cannot be applied (`details.lines`, `details.count`) |
| 422 | `departure_not_open` | the departure of a traveller list is not open for sale (`details: { departure_id, departure_status }`) |
| 422 | `file_refused` | the bookings module refused the quote file of a family (`details: { lines, code, details }`); nothing was written |
| 400 | `validation` | malformed input: unknown field, bad phone, date, country code, number, missing `full_name` / `phone` on a lead without person, a note without text, an activity in the future, both `person_id` and `person` on convert |
| 403 | `forbidden` | missing `crm.read` / `crm.write`; or a lead filed under a branch the caller does not work in |
| 404 | `not_found` | no such person, document, relation, organisation, lead, branch, departure, user or booking in this agency (or, for leads and bookings, in the caller's branches) |

## Journal

`person.created` (`detail.created_despite` = ids of the candidates when forced), `person.updated` (`detail.changed`), `person.archived`, `person.restored`,
`person.document_added`, `person.document_updated`, `person.document_deleted`, `person.relation_added`, `person.relation_removed`,
`organisation.created`, `organisation.updated`, `organisation.archived`, `organisation.restored`, `organisation.deleted`,
`lead.created`, `lead.updated` (`detail.changed`), `lead.status_changed` (`detail.from`, `detail.to`), `lead.won`, `lead.activity_added`, `lead.converted`.
`person_import.uploaded` (`detail.purpose`, `detail.lines`), `person_import.confirmed` (`detail` = the counts), `person_import.discarded`, `import_mapping.saved` (`detail.titles`).
A person created or completed by an import has its usual `person.created` / `person.updated` line, with `detail.import_id` and `detail.line`.

## Not built

- Merging two persons found to be the same.
- Reading an MRZ (the lines are stored as typed; their check digits are not verified, nor compared with the number and dates).
- Deleting a person or a lead.
- Importing organisations or leads from a file; reading the old `.xls` format; undoing a confirmed import as a whole.
- `booking.lead_id` is not written when a booking is attached to a lead (the column belongs to the bookings module).
