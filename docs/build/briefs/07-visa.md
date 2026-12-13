# Brief 07 — server module: visa (document checklists, visa cases, passports in custody, manifests)

Own: apps/server/src/modules/visa/**, tests test/visa*.test.ts.
Read first: db/migrations/0006_documents_visa.sql, 0011_views.sql (v_passport_location), 0002 (person, person_document), 0003 (supplier,
supplier_contract kind nusuk_agent), 0004 (departure: saudi_company_id, nusuk_contract_id, visa_deadline, flights, stays), 0005 (booking,
booking_traveller), 0007 (rooming tables, read-only for the manifest), packages/shared/src/{enums,settings,permissions}.ts, core/{http,db,errors}.ts,
domain/{hooks,work-items,provision}.ts (provision shows the default requirements an agency starts with), test/helpers.ts.

Why this matters: for an Umrah, the visa depends on a chain the Moroccan agency must be able to prove: its contract with a Saudi Umrah company
(recorded on the Saudi platform), then each pilgrim's file and visa. Agencies also hold their customers' passports for weeks; losing track of one is
a serious incident. Permissions: visa.read, visa.write.

Endpoints:
- Requirements: GET/POST/PATCH/DELETE /document-requirements (agency defaults per booking kind when departure_id is null; per-departure lists override the
  defaults for that departure). POST /departures/:id/document-requirements/copy-defaults.
- Sync (safe to repeat; also run by onBookingEvent('visa') on confirmed/updated/traveller_cancelled/cancelled): POST /departures/:id/documents/sync and
  POST /bookings/:id/documents/sync → for each active traveller of confirmed bookings create the missing document_check rows from the applicable
  requirements (applies_to: all / adult / minor / woman / man, using person.sex and age at departure) and, for Umrah departures, a visa_case
  (kind umrah, destination SA, supplier = the departure's Saudi company). Cancelled travellers: their visa case becomes cancelled unless already approved
  (then raise a work item `visa_to_cancel`). Free-kind bookings with a visa line get a visa case of kind tourist/schengen/other from the line's details.
- Checklist: GET /travellers/:id/document-checks; POST /document-checks/:id/status { to: received | verified | rejected | waived | missing, note,
  person_document_id? } (waive and verify are visa.write; reject needs a note). Passport requirement auto-evaluation: GET answers each check with a
  computed `auto` hint from the person's newest passport (present? expires ≥ min_validity_months after the return date?), and POST
  /departures/:id/documents/auto-verify marks passport checks received when a valid passport is on file (never "verified": a person verifies).
- Board: GET /departures/:id/documents → matrix travellers × requirements with statuses, completeness per traveller and overall, who is blocking.
- Visa cases: GET /visa-cases (filters departure, status, kind, q), GET /departures/:id/visas (board with counts per status), PATCH /visa-cases/:id,
  POST /visa-cases/:id/status { to, … } and POST /departures/:id/visas/bulk-status { ids, to, … } with this machine:
  not_started → documents_pending → ready_to_submit → submitted → approved | rejected; any → cancelled.
  ready_to_submit needs every mandatory check verified or waived (`documents_incomplete`, with the list) and, for kind umrah, the departure's Saudi
  company and a Nusuk contract valid on the travel dates (`chain_incomplete`, saying which link is missing). submitted needs application_ref or
  submitted_on. approved needs visa_no and issued_on; enter_by and max_stay_days are stored as given (the entry window changes by Saudi decision, so
  it is data, not a rule). Rejected needs a reason.
  Warnings on the board: `enter_by_before_departure`, `stay_exceeds_visa` (return date after entered_on/enter_by + max_stay_days), `visa_deadline_near`
  (departure.visa_deadline within 7 days with cases not submitted). Raise work items for the first two.
- Travel tracking: POST /visa-cases/:id/entry { entered_on }, /exit { exited_on }; GET /departures/:id/visas/still-abroad → travellers with an entry
  and no exit after the return date (overstay risk).
- Passports: POST /passports/moves { person_ids | traveller_ids, action, counterparty?, location?, note } (bulk) writes passport_custody lines.
  Rules from the current holder (v_passport_location): the agency must hold a passport to send it to a partner, hand it to a guide or return it
  (`not_in_custody`); receiving one already held is refused (`already_in_custody`); `lost` is always allowed and raises an urgent work item.
  GET /passports?departure_id=&holder= (where is each passport), GET /persons/:id/passport-custody (history), GET /passports/slip?ids= → data for a
  signed handover slip (who, which passports, date, counterparty).
- Manifest: GET /departures/:id/manifest?stay_id=&format=json|csv → one line per active traveller of confirmed bookings: names (Latin and Arabic), sex,
  birth date, nationality, passport number and expiry, visa number, phone, booking ref, tier, room label from the published rooming plan of that stay
  (read room/room_assignment/rooming_plan directly; empty when none), mahram. And GET /departures/:id/manifest/airline?format=csv → the name list in the
  form airlines ask: LASTNAME/FIRSTNAME TITLE (MR, MRS, CHD, INF), birth date, passport number, expiry, nationality.

Tests: sync creates the right checks for a man, a woman and a minor and is repeatable; the status machine with both blocking reasons; bulk approve with
numbers; warnings; custody rules and the location view; manifest content with a published room (insert rooming rows by SQL); CSV exports; permissions;
isolation.
