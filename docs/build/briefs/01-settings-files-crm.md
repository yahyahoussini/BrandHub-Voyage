# Brief 01 — server modules: settings, files, crm

Own: apps/server/src/modules/settings/**, apps/server/src/modules/files/**, apps/server/src/modules/crm/**,
tests apps/server/test/settings*.test.ts, test/files*.test.ts, test/crm*.test.ts.
Read first: db/migrations/0001_platform_identity.sql, 0002_crm.sql, 0012_security.sql, packages/shared/src/{permissions,settings,enums}.ts,
apps/server/src/core/{http,db,errors,security,auth,auth-routes,config}.ts, src/domain/provision.ts, test/helpers.ts, test/core.test.ts.

## settings (permission settings.manage unless said)
- GET /agency (any signed-in user): identity + resolved settings. PATCH /agency: legal/trade name, licence type and number, ICE, RC, IF, patente, CNSS,
  address, city, phone, email, website, default locale; `settings` is validated key by key against AgencySettings (types and sane ranges: percents 0–100,
  basis points 0–10000, days ≥ 0, prefixes 1–6 chars A–Z0-9) and merged. Status, slug and plan are never editable here.
- /branches: list, create, patch, deactivate (never the last active branch; never one that still has active users limited to it — say which).
- /users: list (with roles), create (email unique across the whole platform → 409 code `duplicate`; answer includes a one-time `temporary_password`
  from core/security.temporaryPassword, stored hashed, must_change_password true), patch (name, phone, locale, home branch, is_active),
  POST /users/:id/reset-password (new temporary password, all sessions revoked), PUT /users/:id/roles (full replacement: [{role_id, branch_id|null}]),
  POST /users/:id/revoke-sessions. Rules: you cannot deactivate yourself or remove your own owner role; the agency always keeps at least one active user
  holding the owner role (`last_owner`).
- /roles: list (with user counts), create custom (code, names fr/ar/en, permissions ⊆ PERMISSIONS), patch custom, delete custom only when unused.
  System roles (is_system) are read-only (`system_role`). GET /permissions → PERMISSION_GROUPS with labels.
- GET /audit-log (permission audit.read): filters entity_type, entity_id, user_id, action (prefix), from, to; newest first; joins the user's name.

## files (attachment table; see "Files" in ENGINEERING.md)
- POST /attachments?entity_type=&entity_id=&kind=&file_name= with the raw body (pdf, jpeg, png, webp; 10 MB limit via bodyLimit; verify the real type
  from the file's first bytes, not the header; refuse others with `unsupported_file`). Stored at <dataDir>/<agency_id>/<attachment_id>, sha256 recorded.
  Allowed entity types: person, person_document, booking, departure, supplier, supplier_invoice, expense, payment, incident, agency.
  Permission: the write permission that matches the entity (crm.write for person…, bookings.write, departures.write, catalogue.write, finance.write,
  payments.collect, quality.write, settings.manage) — keep the mapping in one table in the code. Reading needs the matching read permission.
- GET /attachments?entity_type=&entity_id= (list), GET /attachments/:id/download (RawResponse, original file name), DELETE /attachments/:id
  (row and file; audit). Never build a path from user input: the storage key is derived from ids only.

## crm (crm.read / crm.write)
- /persons: list with q (uses person.search_text, also matches phone, CIN and any document number), filters; create; get (person + documents + relations
  + counts); patch. On create, look for likely duplicates (same CIN; same passport number; same normalised name + birth date; same phone + first name)
  and answer 409 with code `possible_duplicate` and the candidates unless the body carries `force: true`. GET /persons/duplicates?… gives the same check
  without creating. Normalise phones to digits with a leading + when they start with 00 or 212 (Moroccan numbers 06…/07… → +2126…/+2127…).
- /persons/:id/documents: list, add, patch, delete. A passport needs number and expires_on; MRZ lines optional. GET /persons/:id/passport-check?on=YYYY-MM-DD&months=6
  → { ok, passport, expires_on, reason }: valid when the newest passport expires at least `months` after `on`.
- /persons/:id/relations: list (both directions resolved with the other person's name), add { related_person_id, relation } → writes both rows using
  INVERSE_RELATION (sex-aware where the list needs it), delete (both rows). No self relation, no duplicates.
- /persons/:id/history: bookings as customer or traveller (ref, kind, status, departure, total), payments made, leads. Read the tables directly.
- /organisations: CRUD (companies, associations, schools buying for groups).
- /leads: list (filters status, source, assigned_to, departure_id, due follow-ups), create (with or without an existing person: name + phone are enough),
  patch, POST /leads/:id/status (state machine from LEAD_STATUSES; `lost` needs a reason), activities (list/add: call, whatsapp, visit, note, with next
  follow-up date that updates the lead), POST /leads/:id/convert → creates or links the person and marks the lead ready for a booking (`won` is set when a
  booking id is attached later via PATCH). Branch scope applies to leads (branchClause).

Tests: every rule above that says no, permissions for at least sales_agent, cashier and viewer presets, tenant isolation on persons and attachments,
upload/download round trip with a tiny valid PNG and a refused disguised file.
