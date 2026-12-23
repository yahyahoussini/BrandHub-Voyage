# BrandHub Voyage: the database

<!-- Written by `npm run schema-doc` from the database itself. Do not edit by hand: change a migration, or the
     descriptions in apps/server/src/tools/schema-doc.ts, then run the command again. -->

PostgreSQL 16. 93 tables in 10 areas, 4 views, 37 migration files (the last one: `0300_launch_and_keys.sql`).
This file is written by a command from the database itself, so it says what the schema is, not what it was meant to be.
Why the schema has this shape (how agencies work in Morocco, what was left out on purpose) is in
[build/SCHEMA-AND-DECISIONS.md](build/SCHEMA-AND-DECISIONS.md); the decisions are in [DECISIONS.md](DECISIONS.md).

## Rules that hold in every table

- **Ids** are `uuid`, made by the database.
- **Money** is a whole number of centimes in a column named `*_minor`, beside a 3-letter currency. Never a decimal. Percentages are basis points in `*_bp` (100 = 1 %).
- **Dates** without a time are `date`; instants are `timestamp with time zone`.
- **Statuses and kinds** are `text` with a closed list the database enforces (shown as "one of" below). The same lists are in `packages/shared/src/enums.ts`.
- **Nothing that matters is deleted.** A receipt is voided, a file is cancelled, with who, when and why. Where the list below says the agency side may never delete rows, the database itself refuses.
- **`updated_at`** is kept by a trigger on every table that has the column.

## How agencies are walled off

Every table of an agency carries `agency_id`. The database, not the application, keeps agencies apart:

- A request of an agency runs in a transaction under the role `voyage_tenant`, with the agency's id set for that transaction only (`app.agency_id`).
- Each such table has row-level security with one policy, `tenant_isolation`: a row is visible and writable only when its `agency_id` is the one set. With none set, nothing is visible.
- The four views run with the rights of the caller (`security_invoker`), so they obey the same wall.
- The role that owns the tables (used by the back office, the sign-in lookup, the timed jobs and the migrations) is not held by the policies and always filters by agency itself.
- A migration that adds a table ends with `SELECT apply_tenant_security();`, which puts the wall, the rights and the `updated_at` trigger on every table that has the columns.

Tables marked "no agency wall" below belong to BrandHub's own side.

## Changing the schema

Add a new file in `db/migrations/` (`01NN_<module>_<what>.sql`); never edit a file that was already applied somewhere.
The server applies new files by itself at start, in name order, each in its own transaction (`schema_migration` keeps the list).
Then run `npm run schema-doc` and commit this file with the migration: a test fails while the two disagree.

## The areas

| Area | Tables | What it settles |
|---|---|---|
| [Platform and identity](#platform-and-identity) (21) | plan, agency, agency\_subscription, platform\_admin, platform\_session, platform\_audit\_log, data\_key\_check, login\_attempt, branch, app\_user, role, user\_role, user\_session, audit\_log, idempotency\_key, outbox\_event, sequence\_counter, attachment, message\_log, work\_item, offline\_device | Who is who, who may do what, what happened, numbering without gaps. |
| [Customers](#customers) (8) | person, person\_document, person\_relation, organisation, person\_import, import\_mapping, lead, lead\_activity | One record per person, with documents and family. |
| [Catalogue](#catalogue) (4) | supplier, supplier\_contract, hotel, service\_catalog | Who the agency buys from, including the Saudi Umrah company. |
| [Departures](#departures) (21) | departure, departure\_tier, departure\_stay, departure\_flight, departure\_price, departure\_extra, departure\_room\_inventory, departure\_cost, departure\_staff, departure\_group, departure\_day, pack\_document, departure\_bus, bus\_seat, bus\_list\_document, departure\_meeting, meeting\_attendance, field\_handover, roll\_call, roll\_call\_entry, nusuk\_permit | The product: dates, hotels, flights, price grid, rooms held, costs. |
| [Bookings](#bookings) (6) | partner, booking, booking\_traveller, booking\_line, ticket, contract\_document | The file of a sale, its travellers, its lines, its frozen documents. |
| [Documents and visa](#documents-and-visa) (6) | document\_requirement, document\_check, visa\_case, visa\_appointment, travel\_insurance, passport\_custody | What each traveller must hand over, the visa, where the passport is. |
| [Rooming](#rooming) (4) | rooming\_plan, room, room\_assignment, room\_share\_request | Who sleeps with whom, per hotel stay, in versions. |
| [Money](#money) (15) | payment\_schedule, cash\_desk, cash\_session, bank\_account, payment, payment\_allocation, refund, invoice, bank\_deposit, bank\_deposit\_item, expense, cash\_movement, fx\_rate, supplier\_invoice, supplier\_payment | Customer money in, supplier money out, the drawer and the bank. |
| [Commissions](#commissions) (3) | commission\_rule, commission\_entry, commission\_settlement | What partners and sales staff earn, what suppliers owe the agency, and when. |
| [Quality](#quality) (5) | feedback\_invitation, feedback, public\_review, incident, supplier\_review | What travellers say after the trip, what went wrong during it, how suppliers performed. |

One more table, `schema_migration`, is the list of migration files already applied. It holds no business data.

## Platform and identity

Who is who, who may do what, what happened, numbering without gaps.

### plan

A subscription plan BrandHub offers to agencies: price, billing period, limits on users and branches.

No agency wall. The agency side may read rows, never add, change or delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `code` | text | yes |  | unique |
| `name` | text | yes |  |  |
| `price_minor` | bigint | yes | `0` |  |
| `currency` | character(3) | yes | `'MAD'` |  |
| `billing_period` | text | yes | `'year'` | one of: month, year |
| `max_users` | integer |  |  |  |
| `max_branches` | integer |  |  |  |
| `features` | jsonb | yes | `'{}'::jsonb` |  |
| `is_active` | boolean | yes | `true` |  |
| `sort_order` | integer | yes | `0` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |
| `max_bookings_per_month` | integer |  |  |  |

Also enforced by the database:

- rule: `(((max_users IS NULL) OR (max_users >= 1)) AND ((max_branches IS NULL) OR (max_branches >= 1)) AND ((max_bookings_per_month IS NULL) OR (max_bookings_per_month >= 1)))`
- rule: `(price_minor >= 0)`

### agency

One travel agency: its names, licence and legal numbers, status, language, time zone and its own rules (`settings`).

Agency wall: yes. The agency side may read rows and change some of their columns, never add or delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `slug` | text | yes |  | unique |
| `legal_name` | text | yes |  |  |
| `trade_name` | text | yes |  |  |
| `status` | text | yes | `'trial'` | one of: trial, active, suspended, closed |
| `licence_type` | text |  |  | one of: ODV, DV |
| `licence_no` | text |  |  |  |
| `ice` | text |  |  |  |
| `rc` | text |  |  |  |
| `if_no` | text |  |  |  |
| `patente` | text |  |  |  |
| `cnss` | text |  |  |  |
| `city` | text |  |  |  |
| `address` | text |  |  |  |
| `phone` | text |  |  |  |
| `email` | text |  |  |  |
| `website` | text |  |  |  |
| `logo_attachment_id` | uuid |  |  |  |
| `default_currency` | character(3) | yes | `'MAD'` |  |
| `default_locale` | text | yes | `'fr'` | one of: fr, ar, en |
| `timezone` | text | yes | `'Africa/Casablanca'` |  |
| `settings` | jsonb | yes | `'{}'::jsonb` |  |
| `suspended_reason` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(slug ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$')`

### agency_subscription

Which plan an agency is on, since when and until when. The agency reads it; only the back office writes it.

Agency wall: yes. The agency side may read rows, never add, change or delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `plan_id` | uuid | yes |  | → `plan` |
| `status` | text | yes | `'trial'` | one of: trial, active, past_due, cancelled, expired |
| `starts_on` | date | yes |  |  |
| `ends_on` | date |  |  |  |
| `price_minor` | bigint | yes | `0` |  |
| `currency` | character(3) | yes | `'MAD'` |  |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(price_minor >= 0)`

### platform_admin

A BrandHub back-office administrator, with the password hash and the authenticator secret. Not an agency's user.

No agency wall. The agency side has no access: only the back office and the server itself use this table.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `email` | text | yes |  | unique |
| `full_name` | text | yes |  |  |
| `password_hash` | text | yes |  |  |
| `totp_secret` | text |  |  |  |
| `totp_enabled` | boolean | yes | `false` |  |
| `is_active` | boolean | yes | `true` |  |
| `last_login_at` | timestamp with time zone |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |
| `temporary_password_hash` | text |  |  |  |
| `must_enrol_totp` | boolean | yes | `false` |  |

Also enforced by the database:

- rule: `(email = lower(email))`

### platform_session

A back-office administrator's signed-in session. Only a hash of the cookie, and of the key of its launch, is stored.

No agency wall. The agency side has no access: only the back office and the server itself use this table.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `admin_id` | uuid | yes |  | → `platform_admin`, removed with it |
| `token_hash` | text | yes |  | unique |
| `totp_passed` | boolean | yes | `false` |  |
| `ip` | text |  |  |  |
| `user_agent` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `expires_at` | timestamp with time zone | yes |  |  |
| `revoked_at` | timestamp with time zone |  |  |  |
| `last_seen_at` | timestamp with time zone | yes | `now()` |  |
| `locked_at` | timestamp with time zone |  |  |  |
| `lock_reason` | text |  |  | one of: manual, idle |
| `unlock_failures` | smallint | yes | `0` |  |
| `launch_hash` | text |  |  |  |

Also enforced by the database:

- rule: `((locked_at IS NULL) = (lock_reason IS NULL))`

### platform_audit_log

The journal of the back office: every action an administrator took on an agency, a plan or another administrator.

No agency wall. The agency side has no access: only the back office and the server itself use this table.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | bigint | yes |  | primary key |
| `admin_id` | uuid |  |  | → `platform_admin` |
| `at` | timestamp with time zone | yes | `now()` |  |
| `action` | text | yes |  |  |
| `target_type` | text |  |  |  |
| `target_id` | uuid |  |  |  |
| `detail` | jsonb | yes | `'{}'::jsonb` |  |
| `ip` | text |  |  |  |

### data_key_check

Which data keys the uploaded files and the stored secrets were sealed with: a sample per key, never the key, so that a server started with the wrong one refuses to run.

No agency wall. The agency side has no access: only the back office and the server itself use this table.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `key_id` | text | yes |  | primary key |
| `sample` | bytea | yes |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |

### login_attempt

Sign-in attempts, kept to slow down guessing. The e-mail typed may belong to nobody.

No agency wall. The agency side has no access: only the back office and the server itself use this table.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | bigint | yes |  | primary key |
| `scope` | text | yes |  | one of: agency, console |
| `email` | text | yes |  |  |
| `ip` | text |  |  |  |
| `success` | boolean | yes |  |  |
| `at` | timestamp with time zone | yes | `now()` |  |

### branch

A branch (agence, point de vente) of an agency. Users, cash desks and files can belong to one.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `code` | text | yes |  |  |
| `name` | text | yes |  |  |
| `city` | text |  |  |  |
| `address` | text |  |  |  |
| `phone` | text |  |  |  |
| `is_head_office` | boolean | yes | `false` |  |
| `is_active` | boolean | yes | `true` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- unique: (`agency_id`, `code`)

### app_user

A person who signs in to an agency: e-mail, password hash, language, home branch, lock after failed attempts.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `branch_id` | uuid |  |  | → `branch` |
| `email` | text | yes |  |  |
| `full_name` | text | yes |  |  |
| `phone` | text |  |  |  |
| `password_hash` | text | yes |  |  |
| `locale` | text | yes | `'fr'` | one of: fr, ar, en |
| `is_active` | boolean | yes | `true` |  |
| `must_change_password` | boolean | yes | `false` |  |
| `failed_logins` | integer | yes | `0` |  |
| `locked_until` | timestamp with time zone |  |  |  |
| `last_login_at` | timestamp with time zone |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(email = lower(email))`
- unique: (`email`)

### role

A named set of permissions inside an agency. The standard roles are created with the agency; an agency may add its own.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `code` | text | yes |  |  |
| `name` | text | yes |  |  |
| `permissions` | text[] | yes | `'{}'[]` |  |
| `is_system` | boolean | yes | `false` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |
| `name_ar` | text |  |  |  |
| `name_en` | text |  |  |  |

Also enforced by the database:

- unique: (`agency_id`, `code`)

### user_role

Which user holds which role, everywhere (no branch) or in one branch only.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `user_id` | uuid | yes |  | → `app_user`, removed with it |
| `role_id` | uuid | yes |  | → `role`, removed with it |
| `branch_id` | uuid |  |  | → `branch` |
| `created_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- unique: (`user_id, role_id, COALESCE(branch_id, '00000000-0000-0000-0000-000000000000'::uuid)`)

### user_session

An agency user's signed-in session. Only a hash of the cookie, and of the key of its launch, is stored.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `user_id` | uuid | yes |  | → `app_user`, removed with it |
| `token_hash` | text | yes |  | unique |
| `ip` | text |  |  |  |
| `user_agent` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `last_seen_at` | timestamp with time zone | yes | `now()` |  |
| `expires_at` | timestamp with time zone | yes |  |  |
| `revoked_at` | timestamp with time zone |  |  |  |
| `locked_at` | timestamp with time zone |  |  |  |
| `lock_reason` | text |  |  | one of: manual, idle |
| `unlock_failures` | smallint | yes | `0` |  |
| `launch_hash` | text |  |  |  |

Also enforced by the database:

- rule: `((locked_at IS NULL) = (lock_reason IS NULL))`

### audit_log

The agency's journal: who did what, to which record, when. Rows are added and read, never changed or removed.

Agency wall: yes. The agency side may read and add rows, never change or delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | bigint | yes |  | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `user_id` | uuid |  |  | → `app_user` |
| `at` | timestamp with time zone | yes | `now()` |  |
| `action` | text | yes |  |  |
| `entity_type` | text | yes |  |  |
| `entity_id` | uuid |  |  |  |
| `summary` | text |  |  |  |
| `detail` | jsonb | yes | `'{}'::jsonb` |  |
| `ip` | text |  |  |  |

### idempotency_key

The stored answer of a request that carried an Idempotency-Key, so a repeated request does not act twice.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `agency_id` | uuid | yes |  | → `agency` |
| `key` | text | yes |  |  |
| `user_id` | uuid |  |  |  |
| `method` | text | yes |  |  |
| `path` | text | yes |  |  |
| `request_hash` | text | yes |  |  |
| `response_status` | integer |  |  |  |
| `response_body` | jsonb |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- primary key: (`agency_id`, `key`)

### outbox_event

Things to deliver outside the database (messages, exports), written in the same transaction as the change that caused them.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | bigint | yes |  | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `topic` | text | yes |  |  |
| `payload` | jsonb | yes | `'{}'::jsonb` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `processed_at` | timestamp with time zone |  |  |  |
| `attempts` | integer | yes | `0` |  |
| `last_error` | text |  |  |  |

### sequence_counter

The next number per agency, kind of number and year: file references, receipts, invoices. No gaps.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `agency_id` | uuid | yes |  | → `agency` |
| `scope` | text | yes |  |  |
| `year` | integer | yes |  |  |
| `next_value` | bigint | yes | `1` |  |

Also enforced by the database:

- primary key: (`agency_id`, `scope`, `year`)

### attachment

A file stored on disk (scan, photo, PDF) and the record it belongs to. The bytes are not in the database.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `entity_type` | text | yes |  |  |
| `entity_id` | uuid |  |  |  |
| `kind` | text | yes | `'file'` |  |
| `file_name` | text | yes |  |  |
| `mime_type` | text | yes |  |  |
| `size_bytes` | bigint | yes |  |  |
| `storage_key` | text | yes |  |  |
| `sha256` | text |  |  |  |
| `uploaded_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(size_bytes >= 0)`

### message_log

Every message the agency prepared or sent to a customer or a supplier (WhatsApp, SMS, e-mail), with its text.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `channel` | text | yes |  | one of: whatsapp, sms, email, phone, other |
| `to_address` | text | yes |  |  |
| `template` | text |  |  |  |
| `body` | text | yes |  |  |
| `status` | text | yes | `'draft'` | one of: draft, prepared, queued, sent, failed |
| `entity_type` | text |  |  |  |
| `entity_id` | uuid |  |  |  |
| `error` | text |  |  |  |
| `created_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `sent_at` | timestamp with time zone |  |  |  |
| `person_id` | uuid |  |  | → `person`, removed with it |
| `booking_id` | uuid |  |  | → `booking`, emptied when it is removed |
| `departure_id` | uuid |  |  | → `departure`, emptied when it is removed |
| `locale` | text |  |  | one of: fr, ar, en |

### work_item

One line of the "À traiter" list: a follow-up somebody has to do, tied to the record it is about.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `branch_id` | uuid |  |  | → `branch` |
| `kind` | text | yes | `'task'` |  |
| `title` | text | yes |  |  |
| `detail` | text |  |  |  |
| `entity_type` | text |  |  |  |
| `entity_id` | uuid |  |  |  |
| `due_at` | timestamp with time zone |  |  |  |
| `priority` | text | yes | `'normal'` | one of: low, normal, high, urgent |
| `assigned_to` | uuid |  |  | → `app_user` |
| `status` | text | yes | `'open'` | one of: open, done, dismissed |
| `created_by` | uuid |  |  | → `app_user` |
| `done_by` | uuid |  |  | → `app_user` |
| `done_at` | timestamp with time zone |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |
| `snoozed_until` | timestamp with time zone |  |  |  |

### offline_device

A browser that keeps working offline, for one user: a code unique in the agency that starts its provisional receipt numbers, and the key it needs to read what it keeps on the disk. Revoked, never deleted.

Agency wall: yes. The agency side may read, add and change rows, never delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `user_id` | uuid | yes |  | → `app_user` |
| `code` | text | yes |  |  |
| `label` | text | yes |  |  |
| `data_key` | bytea | yes |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `last_seen_at` | timestamp with time zone |  |  |  |
| `last_offline_at` | timestamp with time zone |  |  |  |
| `revoked_at` | timestamp with time zone |  |  |  |
| `revoked_by` | uuid |  |  | → `app_user` |
| `revoke_reason` | text |  |  |  |

Also enforced by the database:

- rule: `((length(label) >= 1) AND (length(label) <= 120))`
- rule: `(code ~ '^[A-HJ-NP-Z2-9]{5}$')`
- rule: `(length(data_key) = ANY (ARRAY[32, 68]))`
- rule: `(length(revoke_reason) <= 300)`
- unique: (`agency_id`, `code`)

## Customers

One record per person, with documents and family.

### person

A person recorded once, who may travel many times: names in both scripts, sex, birth, nationality, CIN, contact, consent.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `branch_id` | uuid |  |  | → `branch` |
| `civility` | text |  |  | one of: M, MME, MLLE, ENF |
| `sex` | text |  |  | one of: M, F |
| `first_name` | text | yes |  |  |
| `last_name` | text | yes |  |  |
| `first_name_ar` | text |  |  |  |
| `last_name_ar` | text |  |  |  |
| `birth_date` | date |  |  |  |
| `birth_place` | text |  |  |  |
| `nationality` | character(3) | yes | `'MAR'` |  |
| `cin` | text |  |  |  |
| `phone` | text |  |  |  |
| `phone2` | text |  |  |  |
| `whatsapp` | text |  |  |  |
| `email` | text |  |  |  |
| `address` | text |  |  |  |
| `city` | text |  |  |  |
| `profession` | text |  |  |  |
| `emergency_name` | text |  |  |  |
| `emergency_phone` | text |  |  |  |
| `special_needs` | text |  |  |  |
| `notes` | text |  |  |  |
| `source` | text |  |  |  |
| `marketing_consent` | boolean | yes | `false` |  |
| `consent_at` | timestamp with time zone |  |  |  |
| `is_archived` | boolean | yes | `false` |  |
| `search_text` | text |  |  | computed by the database: `lower(((((((((((((((((COALESCE(first_name, ''::text) \|\| ' '::text) \|\| COALESCE(last_name, ''::text)) \|\| ' '::text) \|\| COALESCE(last_name, ''::text)) \|\| ' '::text) \|\| COALESCE(first_name, ''::text)) \|\| ' '::text) \|\| COALESCE(first_name_ar, ''::text)) \|\| ' '::text) \|\| COALESCE(last_name_ar, ''::text)) \|\| ' '::text) \|\| COALESCE(cin, ''::text)) \|\| ' '::text) \|\| COALESCE(phone, ''::text)) \|\| ' '::text) \|\| COALESCE(email, ''::text)))` |
| `created_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- unique: (`agency_id, upper(cin)`) among rows where `((cin IS NOT NULL) AND (cin <> ''))`

### person_document

An identity or travel document of a person (passport, CIN, residence card), with its number and its dates.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `person_id` | uuid | yes |  | → `person`, removed with it |
| `kind` | text | yes |  | one of: passport, cin, residence_card, vaccination, photo, family_book, marriage_certificate, birth_certificate, parental_authorisation, other |
| `number` | text |  |  |  |
| `issuing_country` | character(3) |  |  |  |
| `issued_on` | date |  |  |  |
| `expires_on` | date |  |  |  |
| `surname_latin` | text |  |  |  |
| `given_names_latin` | text |  |  |  |
| `mrz_line1` | text |  |  |  |
| `mrz_line2` | text |  |  |  |
| `is_primary` | boolean | yes | `false` |  |
| `attachment_id` | uuid |  |  | → `attachment` |
| `verified_by` | uuid |  |  | → `app_user` |
| `verified_at` | timestamp with time zone |  |  |  |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

### person_relation

A family link between two persons (spouse, parent, child, mahram and so on), written in both directions.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `person_id` | uuid | yes |  | → `person`, removed with it |
| `related_person_id` | uuid | yes |  | → `person`, removed with it |
| `relation` | text | yes |  | one of: spouse, parent, child, sibling, grandparent, grandchild, mahram, ward, guardian, other_family |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(person_id <> related_person_id)`
- unique: (`person_id`, `related_person_id`, `relation`)

### organisation

A company, association or school that buys for a group of people.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `kind` | text | yes | `'company'` | one of: company, association, school, administration, agency, other |
| `name` | text | yes |  |  |
| `ice` | text |  |  |  |
| `rc` | text |  |  |  |
| `if_no` | text |  |  |  |
| `address` | text |  |  |  |
| `city` | text |  |  |  |
| `contact_name` | text |  |  |  |
| `phone` | text |  |  |  |
| `email` | text |  |  |  |
| `notes` | text |  |  |  |
| `is_archived` | boolean | yes | `false` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

### person_import

One list of people brought in from an Excel or CSV file: the file kept, the columns matched, and after confirmation what became of each line.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `status` | text | yes | `'draft'` | one of: draft, confirmed |
| `purpose` | text | yes |  | one of: customers, departure |
| `departure_id` | uuid |  |  | → `departure` |
| `file_name` | text | yes |  |  |
| `file_kind` | text | yes |  | one of: xlsx, csv |
| `attachment_id` | uuid | yes |  | → `attachment` |
| `sheet_name` | text | yes |  |  |
| `header_row` | integer | yes | `1` |  |
| `mapping` | jsonb | yes | `'[]'::jsonb` |  |
| `options` | jsonb | yes | `'{}'::jsonb` |  |
| `result` | jsonb |  |  |  |
| `created_by` | uuid |  |  | → `app_user` |
| `confirmed_by` | uuid |  |  | → `app_user` |
| `confirmed_at` | timestamp with time zone |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((purpose = 'departure') = (departure_id IS NOT NULL))`
- rule: `((status = 'confirmed') = ((confirmed_at IS NOT NULL) AND (result IS NOT NULL)))`
- rule: `(header_row >= 1)`

### import_mapping

What a column title of the agency's lists means ("GSM" is the phone), remembered for its next list.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `header_key` | text | yes |  |  |
| `field` | text |  |  |  |
| `updated_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(header_key <> '')`
- unique: (`agency_id`, `header_key`)

### lead

A prospect before there is a sale: what they asked for, where they came from, who follows them, how it ended.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `branch_id` | uuid |  |  | → `branch` |
| `person_id` | uuid |  |  | → `person` |
| `full_name` | text | yes |  |  |
| `phone` | text |  |  |  |
| `interest_kind` | text |  |  | one of: umrah, organised_tour, alacarte, umrah_service, single_service, hajj |
| `interest_detail` | text |  |  |  |
| `departure_id` | uuid |  |  | → `departure` |
| `pax_count` | integer |  |  |  |
| `budget_minor` | bigint |  |  |  |
| `source` | text | yes | `'walk_in'` | one of: walk_in, phone, whatsapp, facebook, instagram, tiktok, website, referral, partner, other |
| `status` | text | yes | `'new'` | one of: new, contacted, quoted, won, lost |
| `lost_reason` | text |  |  |  |
| `assigned_to` | uuid |  |  | → `app_user` |
| `next_action_at` | timestamp with time zone |  |  |  |
| `booking_id` | uuid |  |  | → `booking` |
| `notes` | text |  |  |  |
| `created_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((pax_count IS NULL) OR (pax_count > 0))`

### lead_activity

One contact with a prospect: a call, a message, a visit, a note.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `lead_id` | uuid | yes |  | → `lead`, removed with it |
| `kind` | text | yes |  | one of: call, whatsapp, visit, email, note, quote_sent |
| `body` | text |  |  |  |
| `at` | timestamp with time zone | yes | `now()` |  |
| `user_id` | uuid |  |  | → `app_user` |

## Catalogue

Who the agency buys from, including the Saudi Umrah company.

### supplier

A company the agency buys from: airline, hotel, Saudi Umrah company, transport, visa service and so on.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `kind` | text | yes |  | one of: airline, hotel, saudi_umrah_company, dmc, transport, consolidator, wholesaler, visa_service, insurance, guide, restaurant, other |
| `name` | text | yes |  |  |
| `legal_name` | text |  |  |  |
| `country` | character(2) |  |  |  |
| `city` | text |  |  |  |
| `contact_name` | text |  |  |  |
| `phone` | text |  |  |  |
| `email` | text |  |  |  |
| `iata_code` | text |  |  |  |
| `licence_no` | text |  |  |  |
| `default_currency` | character(3) | yes | `'MAD'` |  |
| `payment_terms` | text |  |  |  |
| `bank_details` | text |  |  |  |
| `notes` | text |  |  |  |
| `is_active` | boolean | yes | `true` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

### supplier_contract

A contract with a supplier for a season: reference, dates, terms. A departure names the one it runs under.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `supplier_id` | uuid | yes |  | → `supplier` |
| `kind` | text | yes |  | one of: nusuk_agent, hotel_allotment, flight_block, transport, ground_services, general |
| `reference` | text |  |  |  |
| `season_label` | text |  |  |  |
| `starts_on` | date |  |  |  |
| `ends_on` | date |  |  |  |
| `currency` | character(3) | yes | `'MAD'` |  |
| `total_minor` | bigint |  |  |  |
| `deposit_minor` | bigint |  |  |  |
| `release_date` | date |  |  |  |
| `status` | text | yes | `'draft'` | one of: draft, active, expired, terminated |
| `terms` | text |  |  |  |
| `attachment_id` | uuid |  |  | → `attachment` |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((deposit_minor IS NULL) OR (deposit_minor >= 0))`
- rule: `((ends_on IS NULL) OR (starts_on IS NULL) OR (ends_on >= starts_on))`
- rule: `((total_minor IS NULL) OR (total_minor >= 0))`

### hotel

A hotel the agency sells nights in: city, category, distance to the Haram, the supplier it is bought through.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `supplier_id` | uuid |  |  | → `supplier` |
| `name` | text | yes |  |  |
| `city` | text | yes |  |  |
| `country` | character(2) | yes | `'SA'` |  |
| `stars` | smallint |  |  |  |
| `distance_m` | integer |  |  |  |
| `distance_label` | text |  |  |  |
| `address` | text |  |  |  |
| `map_url` | text |  |  |  |
| `notes` | text |  |  |  |
| `is_active` | boolean | yes | `true` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((distance_m IS NULL) OR (distance_m >= 0))`
- rule: `((stars >= 1) AND (stars <= 5))`

### service_catalog

What the agency sells line by line outside a package: a flight, a visa, a transfer, an insurance, with its usual price and cost.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `kind` | text | yes |  | one of: flight, hotel, visa, transfer, insurance, ziyara, guide, meal, train, excursion, ferry, car_rental, package, fee, other |
| `code` | text |  |  |  |
| `name` | text | yes |  |  |
| `default_price_minor` | bigint |  |  |  |
| `default_cost_minor` | bigint |  |  |  |
| `currency` | character(3) | yes | `'MAD'` |  |
| `vat_regime` | text | yes | `'margin'` | one of: margin, standard, exempt, out_of_scope |
| `vat_rate_bp` | integer | yes | `2000` |  |
| `supplier_id` | uuid |  |  | → `supplier` |
| `is_active` | boolean | yes | `true` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((default_cost_minor IS NULL) OR (default_cost_minor >= 0))`
- rule: `((default_price_minor IS NULL) OR (default_price_minor >= 0))`
- rule: `((vat_rate_bp >= 0) AND (vat_rate_bp <= 10000))`
- unique: (`agency_id, upper(code)`) among rows where `((code IS NOT NULL) AND (code <> ''))`

## Departures

The product: dates, hotels, flights, price grid, rooms held, costs.

### departure

One dated group product, an Umrah group or an organised trip: dates, capacity, status, deposit and cancellation rules, the Saudi side.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `branch_id` | uuid |  |  | → `branch` |
| `kind` | text | yes |  | one of: umrah, organised_tour |
| `code` | text | yes |  |  |
| `title` | text | yes |  |  |
| `title_ar` | text |  |  |  |
| `destination_country` | character(2) |  |  |  |
| `destination_label` | text |  |  |  |
| `season_label` | text |  |  |  |
| `departs_on` | date | yes |  |  |
| `returns_on` | date | yes |  |  |
| `nights` | integer |  |  | computed by the database: `(returns_on - departs_on)` |
| `status` | text | yes | `'draft'` | one of: draft, open, closed, departed, completed, cancelled |
| `capacity` | integer |  |  |  |
| `min_pax` | integer |  |  |  |
| `currency` | character(3) | yes | `'MAD'` |  |
| `deposit_percent` | smallint | yes | `50` |  |
| `balance_due_days_before` | integer | yes | `15` |  |
| `cancellation_policy` | jsonb | yes | `'[]'::jsonb` |  |
| `saudi_company_id` | uuid |  |  | → `supplier` |
| `nusuk_contract_id` | uuid |  |  | → `supplier_contract` |
| `visa_deadline` | date |  |  |  |
| `documents_deadline` | date |  |  |  |
| `description` | text |  |  |  |
| `inclusions` | text |  |  |  |
| `exclusions` | text |  |  |  |
| `meeting_point` | text |  |  |  |
| `notes` | text |  |  |  |
| `created_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |
| `cancelled_at` | timestamp with time zone |  |  |  |
| `cancelled_by` | uuid |  |  | → `app_user` |
| `cancel_reason` | text |  |  |  |
| `contact_key` | text |  |  | unique |

Also enforced by the database:

- rule: `((capacity IS NULL) OR (capacity >= 0))`
- rule: `((contact_key IS NULL) OR (contact_key ~ '^[A-Za-z0-9_-]{16,64}$'))`
- rule: `((deposit_percent >= 0) AND (deposit_percent <= 100))`
- rule: `((min_pax IS NULL) OR (min_pax >= 0))`
- rule: `(balance_due_days_before >= 0)`
- rule: `(returns_on >= departs_on)`
- unique: (`agency_id`, `code`)

### departure_tier

A formula of a departure (hotel level), such as Économique or Confort.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `code` | text | yes |  |  |
| `name` | text | yes |  |  |
| `description` | text |  |  |  |
| `sort_order` | integer | yes | `0` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- unique: (`departure_id`, `code`)

### departure_stay

One hotel stay of the trip: which hotel, from when to when, for which formula (none = every formula).

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `tier_id` | uuid |  |  | → `departure_tier`, removed with it |
| `seq` | integer | yes | `1` |  |
| `city` | text | yes |  |  |
| `hotel_id` | uuid |  |  | → `hotel` |
| `check_in` | date | yes |  |  |
| `check_out` | date | yes |  |  |
| `nights` | integer |  |  | computed by the database: `(check_out - check_in)` |
| `meal_plan` | text | yes | `'RO'` | one of: RO, BB, HB, FB, AI |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(check_out > check_in)`

### departure_flight

A flight of the group: airline, number, airports, times, baggage.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `direction` | text | yes |  | one of: outbound, return, internal |
| `seq` | integer | yes | `1` |  |
| `airline_supplier_id` | uuid |  |  | → `supplier` |
| `airline_name` | text |  |  |  |
| `flight_no` | text |  |  |  |
| `from_airport` | text | yes |  |  |
| `to_airport` | text | yes |  |  |
| `departs_at` | timestamp with time zone |  |  |  |
| `arrives_at` | timestamp with time zone |  |  |  |
| `pnr` | text |  |  |  |
| `seats_blocked` | integer |  |  |  |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |
| `baggage` | text |  |  |  |

Also enforced by the database:

- rule: `((seats_blocked IS NULL) OR (seats_blocked >= 0))`

### departure_price

One cell of the price grid: formula × people per room (1 to 6, 0 = no bed) × kind of traveller. A missing cell means "not sold".

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `tier_id` | uuid | yes |  | → `departure_tier`, removed with it |
| `occupancy` | smallint | yes |  |  |
| `pax_type` | text | yes |  | one of: adult, child_with_bed, child_no_bed, infant |
| `price_minor` | bigint | yes |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(((pax_type = ANY (ARRAY['child_no_bed', 'infant'])) AND (occupancy = 0)) OR ((pax_type = ANY (ARRAY['adult', 'child_with_bed'])) AND (occupancy >= 1)))`
- rule: `((occupancy >= 0) AND (occupancy <= 6))`
- rule: `(price_minor >= 0)`
- unique: (`departure_id`, `tier_id`, `occupancy`, `pax_type`)

### departure_extra

An option sold on top of the package (excursion, extra night, single supplement), with its price and its cost.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `service_catalog_id` | uuid |  |  | → `service_catalog` |
| `name` | text | yes |  |  |
| `price_minor` | bigint | yes | `0` |  |
| `cost_minor` | bigint |  |  |  |
| `per` | text | yes | `'person'` | one of: person, booking, room |
| `is_optional` | boolean | yes | `true` |  |
| `sort_order` | integer | yes | `0` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((cost_minor IS NULL) OR (cost_minor >= 0))`
- rule: `(price_minor >= 0)`

### departure_room_inventory

Rooms the agency holds at a hotel for one stay, by size. Rooming may not use more.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `stay_id` | uuid | yes |  | → `departure_stay`, removed with it |
| `room_capacity` | smallint | yes |  |  |
| `rooms_count` | integer | yes |  |  |
| `rooms_released` | integer | yes | `0` |  |
| `release_date` | date |  |  |  |
| `cost_per_night_minor` | bigint |  |  |  |
| `cost_currency` | character(3) | yes | `'SAR'` |  |
| `contract_id` | uuid |  |  | → `supplier_contract` |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((cost_per_night_minor IS NULL) OR (cost_per_night_minor >= 0))`
- rule: `((room_capacity >= 1) AND (room_capacity <= 6))`
- rule: `(rooms_count >= 0)`
- rule: `(rooms_released <= rooms_count)`
- rule: `(rooms_released >= 0)`
- unique: (`stay_id`, `room_capacity`)

### departure_cost

What the departure costs the agency: budget lines first, actual lines as supplier invoices arrive.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `supplier_id` | uuid |  |  | → `supplier` |
| `kind` | text | yes |  | one of: flight, hotel, visa, transfer, guide, ziyara, insurance, meal, marketing, other |
| `label` | text | yes |  |  |
| `basis` | text | yes | `'fixed'` | one of: per_pax, per_room_night, fixed |
| `unit_cost_minor` | bigint | yes |  |  |
| `currency` | character(3) | yes | `'MAD'` |  |
| `fx_rate` | numeric(18,8) | yes | `1` |  |
| `quantity` | numeric(12,2) | yes | `1` |  |
| `total_mad_minor` | bigint | yes |  |  |
| `is_actual` | boolean | yes | `false` |  |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(fx_rate > (0)::numeric)`
- rule: `(quantity >= (0)::numeric)`
- rule: `(total_mad_minor >= 0)`
- rule: `(unit_cost_minor >= 0)`

### departure_staff

The people who accompany the group (guide, group leader), from the agency or from outside.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `user_id` | uuid |  |  | → `app_user` |
| `person_id` | uuid |  |  | → `person` |
| `role` | text | yes |  | one of: guide, mourchid, group_leader, doctor, assistant |
| `full_name` | text |  |  |  |
| `phone` | text |  |  |  |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |

### departure_group

A group inside a departure (Groupe A, Groupe B), with its guide; each traveller belongs to one or none. Printed on badges and tags.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `name` | text | yes |  |  |
| `name_ar` | text |  |  |  |
| `guide_staff_id` | uuid |  |  | → `departure_staff`, emptied when it is removed |
| `sort_order` | integer | yes | `0` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((length(name) >= 1) AND (length(name) <= 60))`
- rule: `((name_ar IS NULL) OR ((length(name_ar) >= 1) AND (length(name_ar) <= 60)))`
- rule: `((sort_order >= 0) AND (sort_order <= 10000))`
- unique: (`departure_id, lower(name)`)

### departure_day

One day of the departure's programme (day 1 = the departure day): city, title and text in French and Arabic. Printed in the booklet.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `day_no` | smallint | yes |  |  |
| `city` | text |  |  |  |
| `title` | text | yes |  |  |
| `title_ar` | text |  |  |  |
| `body` | text |  |  |  |
| `body_ar` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((body IS NULL) OR (length(body) <= 4000))`
- rule: `((body_ar IS NULL) OR (length(body_ar) <= 4000))`
- rule: `((city IS NULL) OR ((length(city) >= 1) AND (length(city) <= 100)))`
- rule: `((day_no >= 1) AND (day_no <= 120))`
- rule: `((length(title) >= 1) AND (length(title) <= 200))`
- rule: `((title_ar IS NULL) OR ((length(title_ar) >= 1) AND (length(title_ar) <= 200)))`
- unique: (`departure_id`, `day_no`)

### pack_document

The pilgrim's pack of a departure (badges, luggage tags, booklet), numbered and kept exactly as it was printed. Never deleted.

Agency wall: yes. The agency side may read, add and change rows, never delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure` |
| `number` | text | yes |  |  |
| `issued_at` | timestamp with time zone | yes | `now()` |  |
| `issued_by` | uuid |  |  | → `app_user` |
| `traveller_count` | integer | yes |  |  |
| `snapshot` | jsonb | yes |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(traveller_count >= 0)`
- unique: (`agency_id`, `number`)

### departure_bus

A coach of a departure, for the whole trip or for one stay: name on the lists, company, plate, seats, driver, the guide on board.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `stay_id` | uuid |  |  | → `departure_stay`, removed with it |
| `label` | text | yes |  |  |
| `label_ar` | text |  |  |  |
| `company` | text |  |  |  |
| `plate` | text |  |  |  |
| `capacity` | smallint | yes |  |  |
| `driver_name` | text |  |  |  |
| `driver_phone` | text |  |  |  |
| `guide_staff_id` | uuid |  |  | → `departure_staff`, emptied when it is removed |
| `notes` | text |  |  |  |
| `sort_order` | integer | yes | `0` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((capacity >= 1) AND (capacity <= 90))`
- rule: `((company IS NULL) OR ((length(company) >= 1) AND (length(company) <= 120)))`
- rule: `((driver_name IS NULL) OR ((length(driver_name) >= 1) AND (length(driver_name) <= 120)))`
- rule: `((driver_phone IS NULL) OR ((length(driver_phone) >= 3) AND (length(driver_phone) <= 30)))`
- rule: `((label_ar IS NULL) OR ((length(label_ar) >= 1) AND (length(label_ar) <= 40)))`
- rule: `((length(label) >= 1) AND (length(label) <= 40))`
- rule: `((notes IS NULL) OR (length(notes) <= 1000))`
- rule: `((plate IS NULL) OR ((length(plate) >= 1) AND (length(plate) <= 20)))`
- rule: `((sort_order >= 0) AND (sort_order <= 10000))`
- unique: (`departure_id, lower(label)`)

### bus_seat

A traveller on a bus, with a seat number or none yet. One bus per traveller and leg of the trip (checked by the application).

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `bus_id` | uuid | yes |  | → `departure_bus`, removed with it |
| `booking_traveller_id` | uuid | yes |  | → `booking_traveller`, removed with it |
| `seat_no` | smallint |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((seat_no IS NULL) OR ((seat_no >= 1) AND (seat_no <= 90)))`
- unique: (`bus_id`, `booking_traveller_id`)
- unique: (`bus_id`, `seat_no`)

### bus_list_document

The printed bus lists of a departure, numbered and kept exactly as they were printed. Never deleted.

Agency wall: yes. The agency side may read, add and change rows, never delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure` |
| `number` | text | yes |  |  |
| `issued_at` | timestamp with time zone | yes | `now()` |  |
| `issued_by` | uuid |  |  | → `app_user` |
| `bus_count` | integer | yes |  |  |
| `traveller_count` | integer | yes |  |  |
| `snapshot` | jsonb | yes |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(bus_count >= 0)`
- rule: `(traveller_count >= 0)`
- unique: (`agency_id`, `number`)

### departure_meeting

A meeting with the travellers before the trip (day, time, place), as the agency organises it in its office.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `meeting_date` | date | yes |  |  |
| `meeting_time` | time without time zone | yes |  |  |
| `place` | text | yes |  |  |
| `notes` | text |  |  |  |
| `created_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((length(place) >= 1) AND (length(place) <= 200))`
- rule: `(length(notes) <= 1000)`

### meeting_attendance

Who came to a meeting before the trip: present, absent or excused, with when and by whom it was marked. No row: not marked yet.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `meeting_id` | uuid | yes |  | → `departure_meeting`, removed with it |
| `booking_traveller_id` | uuid | yes |  | → `booking_traveller`, removed with it |
| `status` | text | yes |  | one of: present, absent, excused |
| `marked_at` | timestamp with time zone | yes |  |  |
| `marked_by` | uuid |  |  | → `app_user` |

Also enforced by the database:

- unique: (`meeting_id`, `booking_traveller_id`)

### field_handover

An item handed to a traveller (badge, luggage tags, booklet, e-visa copy, ticket, insurance certificate, kit), with when and by whom. Cancelled, never deleted.

Agency wall: yes. The agency side may read, add and change rows, never delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `booking_traveller_id` | uuid | yes |  | → `booking_traveller`, removed with it |
| `item` | text | yes |  | one of: badge, luggage_tags, booklet, evisa_copy, ticket, insurance_certificate, kit, other |
| `label` | text |  |  |  |
| `note` | text |  |  |  |
| `handed_at` | timestamp with time zone | yes |  |  |
| `handed_by` | uuid |  |  | → `app_user` |
| `cancelled_at` | timestamp with time zone |  |  |  |
| `cancelled_by` | uuid |  |  | → `app_user` |
| `cancel_reason` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((item <> 'other') OR (label IS NOT NULL))`
- rule: `((length(label) >= 1) AND (length(label) <= 80))`
- rule: `(length(cancel_reason) <= 300)`
- rule: `(length(note) <= 500)`
- unique: (`booking_traveller_id, item, lower(COALESCE(label, ''::text))`) among rows where `(cancelled_at IS NULL)`

### roll_call

A roll call at the airport, on a bus or at a hotel door, started and closed on the guide's phone.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `kind` | text | yes |  | one of: airport, bus, hotel, other |
| `bus_id` | uuid |  |  | → `departure_bus`, emptied when it is removed |
| `label` | text | yes |  |  |
| `started_at` | timestamp with time zone | yes |  |  |
| `started_by` | uuid |  |  | → `app_user` |
| `closed_at` | timestamp with time zone |  |  |  |
| `closed_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((length(label) >= 1) AND (length(label) <= 80))`

### roll_call_entry

One traveller expected at a roll call (the list is frozen when the call starts): waiting, here or absent, with the time it was marked.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `roll_call_id` | uuid | yes |  | → `roll_call`, removed with it |
| `booking_traveller_id` | uuid | yes |  | → `booking_traveller`, removed with it |
| `status` | text | yes | `'waiting'` | one of: waiting, here, absent |
| `marked_at` | timestamp with time zone |  |  |  |
| `marked_by` | uuid |  |  | → `app_user` |
| `sort_order` | integer | yes | `0` |  |

Also enforced by the database:

- unique: (`roll_call_id`, `booking_traveller_id`)

### nusuk_permit

A Nusuk permit slot of one pilgrim (Rawdah or Umrah), copied by hand from Nusuk, in Saudi local time.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `booking_traveller_id` | uuid | yes |  | → `booking_traveller`, removed with it |
| `kind` | text | yes |  | one of: rawdah, umrah |
| `slot_date` | date | yes |  |  |
| `slot_time` | time without time zone | yes |  |  |
| `end_time` | time without time zone |  |  |  |
| `reference` | text |  |  |  |
| `notes` | text |  |  |  |
| `created_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((end_time IS NULL) OR (end_time > slot_time))`
- rule: `((length(reference) >= 1) AND (length(reference) <= 60))`
- rule: `(length(notes) <= 300)`
- unique: (`booking_traveller_id, kind, slot_date, slot_time`)

## Bookings

The file of a sale, its travellers, its lines, its frozen documents.

### partner

A reseller or referrer (mandoub, partner agency) who brings customers and earns a commission.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `kind` | text | yes |  | one of: mandoub, reseller_agency, referrer, corporate, staff |
| `name` | text | yes |  |  |
| `person_id` | uuid |  |  | → `person` |
| `organisation_id` | uuid |  |  | → `organisation` |
| `user_id` | uuid |  |  | → `app_user` |
| `phone` | text |  |  |  |
| `city` | text |  |  |  |
| `default_rate_bp` | integer |  |  |  |
| `default_fixed_minor` | bigint |  |  |  |
| `is_active` | boolean | yes | `true` |  |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((default_fixed_minor IS NULL) OR (default_fixed_minor >= 0))`
- rule: `((default_rate_bp IS NULL) OR ((default_rate_bp >= 0) AND (default_rate_bp <= 10000)))`

### booking

The file of one sale, of any of the five kinds: customer, status from quote to completed or cancelled, total, discount, dates, version.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `branch_id` | uuid |  |  | → `branch` |
| `ref` | text | yes |  |  |
| `kind` | text | yes |  | one of: umrah, organised_tour, alacarte, umrah_service, single_service |
| `status` | text | yes | `'quote'` | one of: quote, option, confirmed, cancelled, completed |
| `departure_id` | uuid |  |  | → `departure` |
| `tier_id` | uuid |  |  | → `departure_tier` |
| `customer_person_id` | uuid |  |  | → `person` |
| `organisation_id` | uuid |  |  | → `organisation` |
| `partner_id` | uuid |  |  | → `partner` |
| `sales_user_id` | uuid |  |  | → `app_user` |
| `lead_id` | uuid |  |  | → `lead` |
| `currency` | character(3) | yes | `'MAD'` |  |
| `total_minor` | bigint | yes | `0` |  |
| `discount_minor` | bigint | yes | `0` |  |
| `discount_reason` | text |  |  |  |
| `quote_valid_until` | date |  |  |  |
| `option_expires_at` | timestamp with time zone |  |  |  |
| `confirmed_at` | timestamp with time zone |  |  |  |
| `confirmed_by` | uuid |  |  | → `app_user` |
| `cancelled_at` | timestamp with time zone |  |  |  |
| `cancelled_by` | uuid |  |  | → `app_user` |
| `cancel_reason` | text |  |  |  |
| `cancellation_fee_minor` | bigint | yes | `0` |  |
| `travel_start` | date |  |  |  |
| `travel_end` | date |  |  |  |
| `destination_label` | text |  |  |  |
| `source` | text |  |  |  |
| `notes` | text |  |  |  |
| `internal_notes` | text |  |  |  |
| `version` | integer | yes | `1` |  |
| `created_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((kind <> ALL (ARRAY['umrah', 'organised_tour'])) OR (departure_id IS NOT NULL))`
- rule: `(cancellation_fee_minor >= 0)`
- rule: `(discount_minor >= 0)`
- unique: (`agency_id`, `ref`)

### booking_traveller

A traveller on a file: the person, the kind of traveller, the room size paid for, the price, a cancellation with its fee.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `booking_id` | uuid | yes |  | → `booking`, removed with it |
| `person_id` | uuid | yes |  | → `person` |
| `pax_type` | text | yes | `'adult'` | one of: adult, child_with_bed, child_no_bed, infant |
| `occupancy` | smallint | yes | `2` |  |
| `tier_id` | uuid |  |  | → `departure_tier` |
| `share_group` | text |  |  |  |
| `is_lead` | boolean | yes | `false` |  |
| `price_minor` | bigint | yes | `0` |  |
| `mahram_person_id` | uuid |  |  | → `person` |
| `status` | text | yes | `'active'` | one of: active, cancelled |
| `cancelled_at` | timestamp with time zone |  |  |  |
| `cancel_fee_minor` | bigint | yes | `0` |  |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |
| `departure_group_id` | uuid |  |  | → `departure_group`, emptied when it is removed |

Also enforced by the database:

- rule: `(((pax_type = ANY (ARRAY['child_no_bed', 'infant'])) AND (occupancy = 0)) OR ((pax_type = ANY (ARRAY['adult', 'child_with_bed'])) AND (occupancy >= 1)))`
- rule: `((occupancy >= 0) AND (occupancy <= 6))`
- rule: `(cancel_fee_minor >= 0)`
- rule: `(price_minor >= 0)`
- unique: (`booking_id`, `person_id`)

### booking_line

Everything the customer is charged for, and what each piece costs the agency.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `booking_id` | uuid | yes |  | → `booking`, removed with it |
| `traveller_id` | uuid |  |  | → `booking_traveller`, emptied when it is removed |
| `kind` | text | yes |  | one of: package, flight, hotel, visa, transfer, insurance, ziyara, guide, meal, train, excursion, ferry, car_rental, extra, supplement, fee, discount, penalty, other |
| `service_catalog_id` | uuid |  |  | → `service_catalog` |
| `supplier_id` | uuid |  |  | → `supplier` |
| `label` | text | yes |  |  |
| `details` | jsonb | yes | `'{}'::jsonb` |  |
| `quantity` | numeric(12,2) | yes | `1` |  |
| `unit_price_minor` | bigint | yes | `0` |  |
| `total_minor` | bigint | yes | `0` |  |
| `cost_minor` | bigint | yes | `0` |  |
| `cost_currency` | character(3) | yes | `'MAD'` |  |
| `fx_rate` | numeric(18,8) | yes | `1` |  |
| `cost_mad_minor` | bigint | yes | `0` |  |
| `vat_regime` | text | yes | `'margin'` | one of: margin, standard, exempt, out_of_scope |
| `vat_rate_bp` | integer | yes | `2000` |  |
| `starts_on` | date |  |  |  |
| `ends_on` | date |  |  |  |
| `status` | text | yes | `'pending'` | one of: pending, confirmed, ticketed, cancelled |
| `supplier_ref` | text |  |  |  |
| `sort_order` | integer | yes | `0` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((vat_rate_bp >= 0) AND (vat_rate_bp <= 10000))`
- rule: `(cost_mad_minor >= 0)`
- rule: `(cost_minor >= 0)`
- rule: `(fx_rate > (0)::numeric)`
- rule: `(quantity > (0)::numeric)`

### ticket

A flight ticket issued for a traveller or a line: number, PNR, airline, fare, status.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `booking_line_id` | uuid | yes |  | → `booking_line`, removed with it |
| `traveller_id` | uuid |  |  | → `booking_traveller`, emptied when it is removed |
| `ticket_no` | text | yes |  |  |
| `pnr` | text |  |  |  |
| `airline` | text |  |  |  |
| `issued_on` | date |  |  |  |
| `fare_minor` | bigint |  |  |  |
| `taxes_minor` | bigint |  |  |  |
| `status` | text | yes | `'issued'` | one of: issued, void, refunded, exchanged |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((fare_minor IS NULL) OR (fare_minor >= 0))`
- rule: `((taxes_minor IS NULL) OR (taxes_minor >= 0))`

### contract_document

A document handed to the customer, kept exactly as it was printed: quote, contract, voucher.

Agency wall: yes. The agency side may read, add and change rows, never delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `booking_id` | uuid | yes |  | → `booking`, removed with it |
| `kind` | text | yes |  | one of: quote, contract, voucher, programme |
| `number` | text | yes |  |  |
| `issued_at` | timestamp with time zone | yes | `now()` |  |
| `issued_by` | uuid |  |  | → `app_user` |
| `locale` | text | yes | `'fr'` | one of: fr, ar, en |
| `snapshot` | jsonb | yes | `'{}'::jsonb` |  |
| `signed_at` | timestamp with time zone |  |  |  |
| `signed_by_name` | text |  |  |  |
| `attachment_id` | uuid |  |  | → `attachment` |
| `voided_at` | timestamp with time zone |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- unique: (`agency_id`, `kind`, `number`)

## Documents and visa

What each traveller must hand over, the visa, where the passport is.

### document_requirement

A paper the agency asks of travellers (passport copy, photo, vaccination proof), per kind of sale or per departure.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid |  |  | → `departure`, removed with it |
| `booking_kind` | text |  |  | one of: umrah, organised_tour, alacarte, umrah_service, single_service |
| `code` | text | yes |  |  |
| `label` | text | yes |  |  |
| `label_ar` | text |  |  |  |
| `document_kind` | text |  |  |  |
| `applies_to` | text | yes | `'all'` | one of: all, adult, minor, woman, man |
| `is_mandatory` | boolean | yes | `true` |  |
| `min_validity_months` | integer |  |  |  |
| `sort_order` | integer | yes | `0` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((min_validity_months IS NULL) OR (min_validity_months >= 0))`

### document_check

Where one required paper of one traveller stands: missing, received, verified or refused, by whom.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `booking_traveller_id` | uuid | yes |  | → `booking_traveller`, removed with it |
| `requirement_id` | uuid | yes |  | → `document_requirement`, removed with it |
| `status` | text | yes | `'missing'` | one of: missing, received, verified, rejected, waived |
| `person_document_id` | uuid |  |  | → `person_document` |
| `note` | text |  |  |  |
| `checked_by` | uuid |  |  | → `app_user` |
| `checked_at` | timestamp with time zone |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- unique: (`booking_traveller_id`, `requirement_id`)

### visa_case

The visa of one traveller: application reference, status, visa number, issue and enter-by dates, entry and exit, and the e-visa file once it arrives.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `booking_traveller_id` | uuid | yes |  | → `booking_traveller`, removed with it |
| `departure_id` | uuid |  |  | → `departure` |
| `kind` | text | yes | `'umrah'` | one of: umrah, tourist, schengen, transit, other |
| `destination_country` | character(2) |  |  |  |
| `status` | text | yes | `'not_started'` | one of: not_started, documents_pending, ready_to_submit, submitted, approved, rejected, cancelled |
| `supplier_id` | uuid |  |  | → `supplier` |
| `application_ref` | text |  |  |  |
| `submitted_on` | date |  |  |  |
| `decided_on` | date |  |  |  |
| `visa_no` | text |  |  |  |
| `issued_on` | date |  |  |  |
| `enter_by` | date |  |  |  |
| `max_stay_days` | integer |  |  |  |
| `entered_on` | date |  |  |  |
| `exited_on` | date |  |  |  |
| `rejection_reason` | text |  |  |  |
| `fee_minor` | bigint |  |  |  |
| `fee_currency` | character(3) | yes | `'MAD'` |  |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |
| `cancelled_at` | timestamp with time zone |  |  |  |
| `cancelled_by` | uuid |  |  | → `app_user` |
| `cancel_reason` | text |  |  |  |
| `cancel_source` | text |  |  |  |
| `evisa_attachment_id` | uuid |  |  | → `attachment` |

Also enforced by the database:

- rule: `((cancel_source IS NULL) OR (cancel_source = ANY (ARRAY['user', 'sync'])))`
- rule: `((fee_minor IS NULL) OR (fee_minor >= 0))`
- rule: `((max_stay_days IS NULL) OR (max_stay_days > 0))`
- unique: (`booking_traveller_id`, `kind`)

### visa_appointment

An appointment at a visa centre for one visa case: centre, day and hour, papers to bring, and what happened (attended, missed, cancelled).

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `visa_case_id` | uuid | yes |  | → `visa_case`, removed with it |
| `centre` | text | yes |  |  |
| `city` | text |  |  |  |
| `on_date` | date | yes |  |  |
| `at_time` | time without time zone | yes |  |  |
| `documents` | text[] | yes | `'{}'[]` |  |
| `outcome` | text | yes | `'booked'` | one of: booked, attended, missed, cancelled |
| `outcome_note` | text |  |  |  |
| `outcome_at` | timestamp with time zone |  |  |  |
| `outcome_by` | uuid |  |  | → `app_user` |
| `notes` | text |  |  |  |
| `created_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((city IS NULL) OR ((length(city) >= 1) AND (length(city) <= 80)))`
- rule: `((length(centre) >= 1) AND (length(centre) <= 120))`
- rule: `((notes IS NULL) OR (length(notes) <= 2000))`
- rule: `((outcome_note IS NULL) OR (length(outcome_note) <= 1000))`
- rule: `(cardinality(documents) <= 30)`

### travel_insurance

The travel insurance of one traveller: insurer, policy number, days covered, medical cover abroad and the scanned certificate.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `booking_traveller_id` | uuid | yes |  | → `booking_traveller`, removed with it; unique |
| `insurer` | text | yes |  |  |
| `policy_no` | text | yes |  |  |
| `starts_on` | date | yes |  |  |
| `ends_on` | date | yes |  |  |
| `cover_minor` | bigint |  |  |  |
| `cover_currency` | character(3) |  |  |  |
| `certificate_attachment_id` | uuid |  |  | → `attachment` |
| `notes` | text |  |  |  |
| `created_by` | uuid |  |  | → `app_user` |
| `updated_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((cover_minor IS NULL) = (cover_currency IS NULL))`
- rule: `((cover_minor IS NULL) OR (cover_minor >= 0))`
- rule: `((length(insurer) >= 1) AND (length(insurer) <= 120))`
- rule: `((length(policy_no) >= 1) AND (length(policy_no) <= 80))`
- rule: `((notes IS NULL) OR (length(notes) <= 2000))`
- rule: `(ends_on >= starts_on)`

### passport_custody

Every time a passport changes hands. The last row of a person says where the passport is now.

Agency wall: yes. The agency side may read, add and change rows, never delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `person_id` | uuid | yes |  | → `person` |
| `person_document_id` | uuid |  |  | → `person_document` |
| `booking_traveller_id` | uuid |  |  | → `booking_traveller`, emptied when it is removed |
| `action` | text | yes |  | one of: received_from_customer, sent_to_partner, returned_from_partner, handed_to_guide, returned_to_customer, lost, stored |
| `at` | timestamp with time zone | yes | `now()` |  |
| `location` | text |  |  |  |
| `counterparty` | text |  |  |  |
| `user_id` | uuid |  |  | → `app_user` |
| `note` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `batch_id` | uuid |  |  |  |

## Rooming

Who sleeps with whom, per hotel stay, in versions.

### rooming_plan

A version of the room plan of one hotel stay: draft, published or replaced, with the exceptions somebody allowed.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `stay_id` | uuid | yes |  | → `departure_stay`, removed with it |
| `version` | integer | yes | `1` |  |
| `status` | text | yes | `'draft'` | one of: draft, published, sent_to_hotel, locked, superseded |
| `published_at` | timestamp with time zone |  |  |  |
| `published_by` | uuid |  |  | → `app_user` |
| `sent_at` | timestamp with time zone |  |  |  |
| `notes` | text |  |  |  |
| `created_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |
| `inventory_override_reason` | text |  |  |  |
| `inventory_override_by` | uuid |  |  | → `app_user` |
| `inventory_override_at` | timestamp with time zone |  |  |  |
| `sent_by` | uuid |  |  | → `app_user` |

Also enforced by the database:

- unique: (`stay_id`, `version`)
- unique: (`stay_id`) among rows where `(status = 'draft')`

### room

A room of a plan: its size (1 to 6 beds), kind and label.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `plan_id` | uuid | yes |  | → `rooming_plan`, removed with it |
| `label` | text | yes |  |  |
| `capacity` | smallint | yes |  |  |
| `gender_tag` | text |  |  | one of: M, F, FAMILY, MIXED |
| `hotel_room_no` | text |  |  |  |
| `floor` | text |  |  |  |
| `is_frozen` | boolean | yes | `false` |  |
| `notes` | text |  |  |  |
| `sort_order` | integer | yes | `0` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |
| `gender_tag_auto` | boolean | yes | `true` |  |
| `auto_reason` | text |  |  |  |
| `auto_made` | boolean | yes | `false` |  |

Also enforced by the database:

- rule: `((capacity >= 1) AND (capacity <= 6))`
- unique: (`plan_id`, `label`)

### room_assignment

A traveller placed in a room of a plan.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `plan_id` | uuid | yes |  | → `rooming_plan`, removed with it |
| `room_id` | uuid | yes |  | → `room`, removed with it |
| `booking_traveller_id` | uuid | yes |  | → `booking_traveller`, removed with it |
| `uses_bed` | boolean | yes | `true` |  |
| `override_reason` | text |  |  |  |
| `override_by` | uuid |  |  | → `app_user` |
| `override_at` | timestamp with time zone |  |  |  |
| `created_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `override_codes` | text[] |  |  |  |

Also enforced by the database:

- unique: (`plan_id`, `booking_traveller_id`)

### room_share_request

A wish that crosses files: two travellers to put together, or to keep apart.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `departure_id` | uuid | yes |  | → `departure`, removed with it |
| `traveller_id` | uuid | yes |  | → `booking_traveller`, removed with it |
| `with_traveller_id` | uuid | yes |  | → `booking_traveller`, removed with it |
| `kind` | text | yes | `'together'` | one of: together, apart |
| `note` | text |  |  |  |
| `created_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(traveller_id <> with_traveller_id)`
- unique: (`traveller_id`, `with_traveller_id`)

## Money

Customer money in, supplier money out, the drawer and the bank.

### payment_schedule

The instalments of a file: deposit, balance or any plan agreed with the customer, each with its due date.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `booking_id` | uuid | yes |  | → `booking`, removed with it |
| `seq` | integer | yes | `1` |  |
| `label` | text | yes |  |  |
| `due_on` | date | yes |  |  |
| `amount_minor` | bigint | yes |  |  |
| `is_cancelled` | boolean | yes | `false` |  |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(amount_minor >= 0)`

### cash_desk

A cash drawer of a branch.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `branch_id` | uuid |  |  | → `branch` |
| `name` | text | yes |  |  |
| `currency` | character(3) | yes | `'MAD'` |  |
| `is_active` | boolean | yes | `true` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

### cash_session

A cashier's shift on a desk: opened with a float, closed with a count and, if any, an explained difference.

Agency wall: yes. The agency side may read, add and change rows, never delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `cash_desk_id` | uuid | yes |  | → `cash_desk` |
| `status` | text | yes | `'open'` | one of: open, closed |
| `opened_by` | uuid | yes |  | → `app_user` |
| `opened_at` | timestamp with time zone | yes | `now()` |  |
| `opening_float_minor` | bigint | yes | `0` |  |
| `closed_by` | uuid |  |  | → `app_user` |
| `closed_at` | timestamp with time zone |  |  |  |
| `expected_minor` | bigint |  |  |  |
| `counted_minor` | bigint |  |  |  |
| `variance_minor` | bigint |  |  |  |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(opening_float_minor >= 0)`
- unique: (`cash_desk_id`) among rows where `(status = 'open')`

### bank_account

A bank account of the agency, where transfers arrive and cheques are deposited.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `bank_name` | text | yes |  |  |
| `label` | text | yes |  |  |
| `rib` | text |  |  |  |
| `currency` | character(3) | yes | `'MAD'` |  |
| `is_active` | boolean | yes | `true` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

### payment

Money received from a customer. One row is one numbered receipt, with its method and, for a cheque or LCN, where the paper is.

Agency wall: yes. The agency side may read, add and change rows, never delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `branch_id` | uuid |  |  | → `branch` |
| `receipt_no` | text | yes |  |  |
| `payer_person_id` | uuid |  |  | → `person` |
| `payer_name` | text | yes |  |  |
| `method` | text | yes |  | one of: cash, cheque, lcn, transfer, card, bank_deposit, online |
| `amount_minor` | bigint | yes |  |  |
| `currency` | character(3) | yes | `'MAD'` |  |
| `stamp_duty_minor` | bigint | yes | `0` |  |
| `received_at` | timestamp with time zone | yes | `now()` |  |
| `received_by` | uuid |  |  | → `app_user` |
| `cash_session_id` | uuid |  |  | → `cash_session` |
| `bank_account_id` | uuid |  |  | → `bank_account` |
| `instrument_no` | text |  |  |  |
| `instrument_bank` | text |  |  |  |
| `instrument_holder` | text |  |  |  |
| `instrument_due_on` | date |  |  |  |
| `instrument_status` | text |  |  | one of: in_hand, deposited, cleared, bounced, returned |
| `reference` | text |  |  |  |
| `status` | text | yes | `'valid'` | one of: valid, void |
| `void_reason` | text |  |  |  |
| `voided_by` | uuid |  |  | → `app_user` |
| `voided_at` | timestamp with time zone |  |  |  |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |
| `offline_device_id` | uuid |  |  | → `offline_device` |
| `offline_receipt_no` | text |  |  |  |
| `offline_at` | timestamp with time zone |  |  |  |

Also enforced by the database:

- rule: `(((offline_receipt_no IS NULL) = (offline_device_id IS NULL)) AND ((offline_receipt_no IS NULL) = (offline_at IS NULL)))`
- rule: `((method <> 'cash') OR (cash_session_id IS NOT NULL))`
- rule: `((method <> ALL (ARRAY['cheque', 'lcn'])) OR (instrument_status IS NOT NULL))`
- rule: `(amount_minor > 0)`
- rule: `(offline_receipt_no ~ '^[A-HJ-NP-Z2-9]{5}-[1-9][0-9]{0,6}$')`
- rule: `(stamp_duty_minor >= 0)`
- unique: (`agency_id`, `receipt_no`)
- unique: (`agency_id, offline_receipt_no`) among rows where `(offline_receipt_no IS NOT NULL)`

### payment_allocation

Which file, and which instalment, a receipt pays. One receipt may pay several files of a family.

Agency wall: yes. The agency side may read, add and change rows, never delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `payment_id` | uuid | yes |  | → `payment`, removed with it |
| `booking_id` | uuid | yes |  | → `booking` |
| `schedule_id` | uuid |  |  | → `payment_schedule`, emptied when it is removed |
| `amount_minor` | bigint | yes |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(amount_minor > 0)`
- `TRIGGER DEFERRABLE INITIALLY DEFERRED`

### refund

Money given back to a customer: asked by one person, approved by another, then paid.

Agency wall: yes. The agency side may read, add and change rows, never delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `booking_id` | uuid | yes |  | → `booking` |
| `refund_no` | text | yes |  |  |
| `amount_minor` | bigint | yes |  |  |
| `currency` | character(3) | yes | `'MAD'` |  |
| `method` | text |  |  | one of: cash, cheque, transfer, card |
| `reason` | text | yes |  |  |
| `status` | text | yes | `'requested'` | one of: requested, approved, paid, rejected |
| `requested_by` | uuid |  |  | → `app_user` |
| `requested_at` | timestamp with time zone | yes | `now()` |  |
| `approved_by` | uuid |  |  | → `app_user` |
| `approved_at` | timestamp with time zone |  |  |  |
| `paid_by` | uuid |  |  | → `app_user` |
| `paid_at` | timestamp with time zone |  |  |  |
| `cash_session_id` | uuid |  |  | → `cash_session` |
| `bank_account_id` | uuid |  |  | → `bank_account` |
| `reference` | text |  |  |  |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(amount_minor > 0)`
- unique: (`agency_id`, `refund_no`)

### invoice

An invoice or a credit note, numbered without gaps and frozen once issued.

Agency wall: yes. The agency side may read, add and change rows, never delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `kind` | text | yes | `'invoice'` | one of: invoice, credit_note |
| `number` | text | yes |  |  |
| `booking_id` | uuid |  |  | → `booking` |
| `person_id` | uuid |  |  | → `person` |
| `organisation_id` | uuid |  |  | → `organisation` |
| `related_invoice_id` | uuid |  |  | → `invoice` |
| `issued_on` | date | yes | `CURRENT_DATE` |  |
| `currency` | character(3) | yes | `'MAD'` |  |
| `total_ht_minor` | bigint | yes | `0` |  |
| `vat_minor` | bigint | yes | `0` |  |
| `total_ttc_minor` | bigint | yes | `0` |  |
| `vat_regime` | text | yes | `'margin'` | one of: margin, standard, exempt, out_of_scope |
| `status` | text | yes | `'issued'` | one of: draft, issued, void |
| `snapshot` | jsonb | yes | `'{}'::jsonb` |  |
| `issued_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- unique: (`agency_id`, `kind`, `number`)

### bank_deposit

A deposit slip: cash or paper taken to the bank on a given day.

Agency wall: yes. The agency side may read, add and change rows, never delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `bank_account_id` | uuid | yes |  | → `bank_account` |
| `kind` | text | yes |  | one of: cash, cheques |
| `deposited_on` | date | yes | `CURRENT_DATE` |  |
| `total_minor` | bigint | yes |  |  |
| `reference` | text |  |  |  |
| `cash_session_id` | uuid |  |  | → `cash_session` |
| `user_id` | uuid |  |  | → `app_user` |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(total_minor > 0)`

### bank_deposit_item

One cheque or LCN of a deposit slip.

Agency wall: yes. The agency side may read, add and change rows, never delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `deposit_id` | uuid | yes |  | → `bank_deposit`, removed with it |
| `payment_id` | uuid | yes |  | → `payment` |

Also enforced by the database:

- unique: (`deposit_id`, `payment_id`)

### expense

Money the agency spent outside supplier invoices (rent, fuel, small purchases), paid from a drawer or a bank account.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `branch_id` | uuid |  |  | → `branch` |
| `category` | text | yes | `'other'` | one of: rent, salaries, utilities, marketing, transport, office, taxes, bank_fees, commission, supplier, other |
| `label` | text | yes |  |  |
| `amount_minor` | bigint | yes |  |  |
| `currency` | character(3) | yes | `'MAD'` |  |
| `paid_on` | date | yes | `CURRENT_DATE` |  |
| `method` | text | yes | `'cash'` | one of: cash, cheque, transfer, card |
| `cash_session_id` | uuid |  |  | → `cash_session` |
| `bank_account_id` | uuid |  |  | → `bank_account` |
| `supplier_id` | uuid |  |  | → `supplier` |
| `departure_id` | uuid |  |  | → `departure` |
| `receipt_attachment_id` | uuid |  |  | → `attachment` |
| `user_id` | uuid |  |  | → `app_user` |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |
| `voided_at` | timestamp with time zone |  |  |  |
| `voided_by` | uuid |  |  | → `app_user` |
| `void_reason` | text |  |  |  |

Also enforced by the database:

- rule: `((method <> 'cash') OR (cash_session_id IS NOT NULL))`
- rule: `(amount_minor > 0)`

### cash_movement

The drawer's journal. Signed amounts: in is positive, out is negative. Expected cash = float + the session's movements.

Agency wall: yes. The agency side may read, add and change rows, never delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `cash_session_id` | uuid | yes |  | → `cash_session` |
| `kind` | text | yes |  | one of: payment_in, payment_void, refund_out, expense_out, supplier_payment_out, deposit_to_bank, float_in, float_out, adjustment |
| `amount_minor` | bigint | yes |  |  |
| `payment_id` | uuid |  |  | → `payment` |
| `refund_id` | uuid |  |  | → `refund` |
| `expense_id` | uuid |  |  | → `expense` |
| `bank_deposit_id` | uuid |  |  | → `bank_deposit` |
| `note` | text |  |  |  |
| `at` | timestamp with time zone | yes | `now()` |  |
| `user_id` | uuid |  |  | → `app_user` |

Also enforced by the database:

- rule: `(amount_minor <> 0)`

### fx_rate

The rate used to turn a foreign amount into dirhams on a given day.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `currency` | character(3) | yes |  |  |
| `rate_to_mad` | numeric(18,8) | yes |  |  |
| `valid_on` | date | yes | `CURRENT_DATE` |  |
| `source` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(rate_to_mad > (0)::numeric)`
- unique: (`agency_id`, `currency`, `valid_on`)

### supplier_invoice

What a supplier bills the agency, in its currency, with the rate used.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `supplier_id` | uuid | yes |  | → `supplier` |
| `departure_id` | uuid |  |  | → `departure` |
| `booking_id` | uuid |  |  | → `booking` |
| `number` | text |  |  |  |
| `label` | text |  |  |  |
| `issued_on` | date | yes | `CURRENT_DATE` |  |
| `due_on` | date |  |  |  |
| `currency` | character(3) | yes | `'MAD'` |  |
| `amount_minor` | bigint | yes |  |  |
| `fx_rate` | numeric(18,8) | yes | `1` |  |
| `amount_mad_minor` | bigint | yes |  |  |
| `status` | text | yes | `'open'` | one of: open, partial, paid, void |
| `attachment_id` | uuid |  |  | → `attachment` |
| `notes` | text |  |  |  |
| `created_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |
| `voided_at` | timestamp with time zone |  |  |  |
| `voided_by` | uuid |  |  | → `app_user` |
| `void_reason` | text |  |  |  |

Also enforced by the database:

- rule: `(amount_mad_minor >= 0)`
- rule: `(amount_minor > 0)`
- rule: `(fx_rate > (0)::numeric)`

### supplier_payment

A payment to a supplier, in its currency, with the rate used and the reference of the exchange file for payments abroad.

Agency wall: yes. The agency side may read, add and change rows, never delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `supplier_id` | uuid | yes |  | → `supplier` |
| `supplier_invoice_id` | uuid |  |  | → `supplier_invoice` |
| `departure_id` | uuid |  |  | → `departure` |
| `paid_on` | date | yes | `CURRENT_DATE` |  |
| `method` | text | yes | `'transfer'` | one of: cash, cheque, transfer, card |
| `amount_minor` | bigint | yes |  |  |
| `currency` | character(3) | yes | `'MAD'` |  |
| `fx_rate` | numeric(18,8) | yes | `1` |  |
| `amount_mad_minor` | bigint | yes |  |  |
| `bank_account_id` | uuid |  |  | → `bank_account` |
| `cash_session_id` | uuid |  |  | → `cash_session` |
| `reference` | text |  |  |  |
| `exchange_file_ref` | text |  |  |  |
| `user_id` | uuid |  |  | → `app_user` |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |
| `reversed_at` | timestamp with time zone |  |  |  |
| `reversed_by` | uuid |  |  | → `app_user` |
| `reverse_reason` | text |  |  |  |

Also enforced by the database:

- rule: `(amount_mad_minor >= 0)`
- rule: `(amount_minor > 0)`
- rule: `(fx_rate > (0)::numeric)`

## Commissions

What partners and sales staff earn, what suppliers owe the agency, and when.

### commission_rule

Who earns, on what and how: a percent of the sale or of the margin, or a fixed amount per traveller or per file.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `name` | text | yes |  |  |
| `direction` | text | yes | `'payable'` | one of: payable, receivable |
| `partner_id` | uuid |  |  | → `partner` |
| `user_id` | uuid |  |  | → `app_user` |
| `supplier_id` | uuid |  |  | → `supplier` |
| `booking_kind` | text |  |  | one of: umrah, organised_tour, alacarte, umrah_service, single_service |
| `departure_id` | uuid |  |  | → `departure` |
| `line_kind` | text |  |  |  |
| `basis` | text | yes |  | one of: percent_of_sale, percent_of_margin, fixed_per_pax, fixed_per_booking |
| `rate_bp` | integer |  |  |  |
| `fixed_minor` | bigint |  |  |  |
| `priority` | integer | yes | `0` |  |
| `valid_from` | date |  |  |  |
| `valid_to` | date |  |  |  |
| `is_active` | boolean | yes | `true` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `(((basis ~~ 'percent%') AND (rate_bp IS NOT NULL)) OR ((basis ~~ 'fixed%') AND (fixed_minor IS NOT NULL)))`
- rule: `((fixed_minor IS NULL) OR (fixed_minor >= 0))`
- rule: `((rate_bp IS NULL) OR ((rate_bp >= 0) AND (rate_bp <= 10000)))`

### commission_entry

One commission on one file: pending at confirmation, earned when the file is paid in full, settled when paid out.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `booking_id` | uuid | yes |  | → `booking` |
| `booking_line_id` | uuid |  |  | → `booking_line`, emptied when it is removed |
| `direction` | text | yes |  | one of: payable, receivable |
| `partner_id` | uuid |  |  | → `partner` |
| `user_id` | uuid |  |  | → `app_user` |
| `supplier_id` | uuid |  |  | → `supplier` |
| `rule_id` | uuid |  |  | → `commission_rule` |
| `basis` | text | yes |  |  |
| `basis_minor` | bigint | yes | `0` |  |
| `rate_bp` | integer |  |  |  |
| `amount_minor` | bigint | yes |  |  |
| `status` | text | yes | `'pending'` | one of: pending, earned, settled, cancelled |
| `earned_at` | timestamp with time zone |  |  |  |
| `settlement_id` | uuid |  |  | → `commission_settlement` |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |
| `is_deduction` | boolean | yes | `false` |  |

Also enforced by the database:

- rule: `((NOT is_deduction) OR (status = 'cancelled'))`
- rule: `(amount_minor >= 0)`

### commission_settlement

A payment of earned commissions to one partner or salesperson, numbered.

Agency wall: yes. The agency side may read, add and change rows, never delete them.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `direction` | text | yes |  | one of: payable, receivable |
| `partner_id` | uuid |  |  | → `partner` |
| `user_id` | uuid |  |  | → `app_user` |
| `supplier_id` | uuid |  |  | → `supplier` |
| `number` | text | yes |  |  |
| `period_from` | date |  |  |  |
| `period_to` | date |  |  |  |
| `total_minor` | bigint | yes | `0` |  |
| `status` | text | yes | `'draft'` | one of: draft, paid, void |
| `paid_on` | date |  |  |  |
| `method` | text |  |  | one of: cash, cheque, transfer, card, offset |
| `reference` | text |  |  |  |
| `created_by` | uuid |  |  | → `app_user` |
| `notes` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |
| `paid_by` | uuid |  |  | → `app_user` |
| `cash_session_id` | uuid |  |  | → `cash_session` |
| `expense_id` | uuid |  |  | → `expense` |
| `voided_at` | timestamp with time zone |  |  |  |
| `voided_by` | uuid |  |  | → `app_user` |
| `void_reason` | text |  |  |  |

Also enforced by the database:

- unique: (`agency_id`, `number`)

## Quality

What travellers say after the trip, what went wrong during it, how suppliers performed.

### feedback_invitation

A one-time link given to a traveller after the trip. Only a hash of the link is stored.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `booking_id` | uuid | yes |  | → `booking`, removed with it |
| `booking_traveller_id` | uuid |  |  | → `booking_traveller`, emptied when it is removed |
| `person_id` | uuid |  |  | → `person` |
| `token_hash` | text | yes |  | unique |
| `sent_via` | text |  |  | one of: whatsapp, sms, email, printed, other |
| `sent_at` | timestamp with time zone |  |  |  |
| `expires_at` | timestamp with time zone | yes |  |  |
| `used_at` | timestamp with time zone |  |  |  |
| `created_by` | uuid |  |  | → `app_user` |
| `created_at` | timestamp with time zone | yes | `now()` |  |

### feedback

A traveller's answers: marks, comment, consent to publish.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `booking_id` | uuid |  |  | → `booking`, emptied when it is removed |
| `departure_id` | uuid |  |  | → `departure`, emptied when it is removed |
| `person_id` | uuid |  |  | → `person` |
| `invitation_id` | uuid |  |  | → `feedback_invitation`, emptied when it is removed |
| `rating_overall` | smallint | yes |  |  |
| `rating_hotel` | smallint |  |  |  |
| `rating_transport` | smallint |  |  |  |
| `rating_guide` | smallint |  |  |  |
| `rating_organisation` | smallint |  |  |  |
| `comment` | text |  |  |  |
| `would_recommend` | boolean |  |  |  |
| `consent_publish` | boolean | yes | `false` |  |
| `display_name` | text |  |  |  |
| `submitted_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((rating_guide >= 1) AND (rating_guide <= 5))`
- rule: `((rating_hotel >= 1) AND (rating_hotel <= 5))`
- rule: `((rating_organisation >= 1) AND (rating_organisation <= 5))`
- rule: `((rating_overall >= 1) AND (rating_overall <= 5))`
- rule: `((rating_transport >= 1) AND (rating_transport <= 5))`

### public_review

A review the agency chose to publish after reading it, with the consent of its author.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `feedback_id` | uuid | yes |  | → `feedback`, removed with it; unique |
| `display_name` | text | yes |  |  |
| `body` | text | yes |  |  |
| `rating` | smallint | yes |  |  |
| `trip_label` | text |  |  |  |
| `status` | text | yes | `'pending'` | one of: pending, published, hidden |
| `published_at` | timestamp with time zone |  |  |  |
| `moderated_by` | uuid |  |  | → `app_user` |
| `agency_reply` | text |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((rating >= 1) AND (rating <= 5))`

### incident

Something that went wrong during a trip: what, when, how serious, who handles it, how it was closed.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `ref` | text | yes |  |  |
| `departure_id` | uuid |  |  | → `departure` |
| `booking_id` | uuid |  |  | → `booking` |
| `booking_traveller_id` | uuid |  |  | → `booking_traveller`, emptied when it is removed |
| `supplier_id` | uuid |  |  | → `supplier` |
| `category` | text | yes |  | one of: flight, hotel, visa, health, lost_document, lost_luggage, transport, payment, complaint, other |
| `severity` | text | yes | `'medium'` | one of: low, medium, high, critical |
| `title` | text | yes |  |  |
| `description` | text |  |  |  |
| `status` | text | yes | `'open'` | one of: open, in_progress, resolved, closed |
| `occurred_at` | timestamp with time zone | yes | `now()` |  |
| `reported_by` | uuid |  |  | → `app_user` |
| `assigned_to` | uuid |  |  | → `app_user` |
| `resolution` | text |  |  |  |
| `resolved_at` | timestamp with time zone |  |  |  |
| `cost_minor` | bigint |  |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |
| `updated_at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((cost_minor IS NULL) OR (cost_minor >= 0))`
- unique: (`agency_id`, `ref`)

### supplier_review

The agency's own rating of a supplier after a departure.

Agency wall: yes. The agency side may read, add, change and delete rows.

| Column | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | uuid | yes | `gen_random_uuid()` | primary key |
| `agency_id` | uuid | yes |  | → `agency` |
| `supplier_id` | uuid | yes |  | → `supplier`, removed with it |
| `departure_id` | uuid |  |  | → `departure`, emptied when it is removed |
| `rating` | smallint | yes |  |  |
| `comment` | text |  |  |  |
| `user_id` | uuid |  |  | → `app_user` |
| `at` | timestamp with time zone | yes | `now()` |  |

Also enforced by the database:

- rule: `((rating >= 1) AND (rating <= 5))`

## Views

Read models several modules share. Each obeys the agency wall of the caller.

### v_booking_balance

Where a file stands with money. `paid` counts valid receipts (a bounced or returned cheque does not count), `refunded` counts refunds really paid out, `balance` is what the customer still owes (negative: the agency owes the customer).

Columns: `booking_id`, `agency_id`, `total_minor`, `paid_minor`, `pending_instrument_minor`, `refunded_minor`, `balance_minor`.

### v_departure_summary

Head-count, beds and money of a departure, from its live files.

Columns: `departure_id`, `agency_id`, `capacity`, `pax_confirmed`, `pax_option`, `pax_quote`, `beds_confirmed`, `sold_minor`, `paid_minor`, `balance_minor`, `bookings_confirmed`, `bookings_cancelled`, `to_refund_minor`.

### v_passport_location

Where each passport is now: the last custody row of each person.

Columns: `agency_id`, `person_id`, `person_document_id`, `booking_traveller_id`, `last_action`, `last_at`, `location`, `counterparty`, `holder`.

### v_schedule_status

Each instalment of a file with what has been paid against it.

Columns: `schedule_id`, `agency_id`, `booking_id`, `seq`, `label`, `due_on`, `amount_minor`, `is_cancelled`, `paid_minor`, `remaining_minor`, `status`.
