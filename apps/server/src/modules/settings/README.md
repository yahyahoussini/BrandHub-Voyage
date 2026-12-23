# settings

The agency's own administration: its profile and rules, branches, users, roles, and the journal.
All addresses are under `/api`. Lists answer `{ items, total }`. Errors answer `{ error: { code, message, details? } }`.
Every change writes the journal (`audit_log`); the actions are listed at the end.

Rights: `settings.manage` opens the agency, its branches and its roles. `users.manage` opens the users (it is the right
`@voyage/shared` defines for "create, disable users and give roles", so a director manages users without managing the agency).
Whoever holds either one may read `/branches`, `/roles` and `/permissions`.

## Agency

| method | address | permission | body | answers |
|---|---|---|---|---|
| GET | `/agency` | any signed-in user | – | the `agency` row (`settings` resolved: every rule present, defaults filled in) + `settings_defaults` + `subscription` + `limits` + `usage` |
| PATCH | `/agency` | `settings.manage` | any of the fields below | same as GET, after the change |

PATCH fields (all optional; `""` or `null` clears an optional text): `legal_name` (2–200), `trade_name` (2–200), `licence_type` (`ODV` \| `DV` \| null),
`licence_no` (≤60), `ice` (15 digits), `rc` (≤60), `if_no` (≤60), `patente` (≤60), `cnss` (≤60), `address` (≤300), `city` (≤100), `phone` (≤40, digits and `+ ( ) . - /`),
`email`, `website` (≤200), `default_locale` (`fr` \| `ar` \| `en`), `logo_attachment_id` (uuid of an image uploaded with `entity_type=agency`, or null), `settings` (object, below).
Anything else is refused with 400 `validation`: `status`, `slug`, the plan, `default_currency` and `timezone` are not editable here.

`settings` is merged key by key into what is stored; a key that is not sent keeps its value. Each key is checked (400 `validation`, `details.issues[].path` = `settings.<key>`):

| key | accepted |
|---|---|
| `deposit_percent` | integer 0–100 |
| `balance_due_days_before` | integer 0–365 |
| `option_hold_hours` | integer 1–2160 |
| `quote_valid_days` | integer 0–365 |
| `stamp_duty_cash_enabled` | boolean |
| `stamp_duty_cash_bp` | integer 0–10000 (basis points) |
| `cash_alert_minor` | integer ≥ 0 (centimes) |
| `margin_vat_rate_bp` | integer 0–10000 (basis points) |
| `booking_ref_prefix`, `receipt_prefix`, `invoice_prefix` | 1–6 characters among `A–Z 0–9` |
| `document_footer` | text ≤ 1000 |
| `mahram_required_under_age` | integer 1–120, or null (no rule) |
| `passport_min_validity_months` | integer 0–24 |
| `meningitis_validity_years` | integer 1–10 (default 3): years a meningitis ACWY certificate counts as valid for a trip to Saudi Arabia |
| `idle_lock_minutes` | integer 0–240: minutes without keyboard or mouse after which a session locks itself (the quick lock, docs/ENGINEERING.md). 0: never. Default 10 |
| `passport_storage_places` | list of at most 60 names (1–60 characters each, no name twice whatever the capitals): where the agency keeps the passports it holds (safe, cupboard A, box 3). Empty: the place is written by hand |
| `whatsapp_templates` | the agency's own wording of the WhatsApp messages: `{ <kind>: { fr?, ar?, en? } }`, kinds `missing_documents`, `balance_due`, `meeting_invitation`, `programme`, `visa_ready`. A text is 1 to 1000 characters, names only the values of its kind (`{prenom}`, `{solde}`…) and has matching `[` `]`. A kind or a language left out keeps the product's text. Rules and values: the messages module's README |

Beside the row: `settings_defaults` (the product's defaults, to show "default: 50 %"), `subscription`
(`{ status, starts_on, ends_on, plan_code, plan_name, max_users, max_branches }` for the period covering today, or `null`; read-only, set by BrandHub),
`limits` (`{ plan_code, plan_name, max_users, max_branches, max_bookings_per_month }`, `null` = no limit) and
`usage` (`{ month: 'YYYY-MM', active_users, active_branches, bookings_this_month }`, the month and "today" being those of Africa/Casablanca).

### Plan limits

The limits are those of the plan BrandHub gave the agency (written in the back office, never from here). They come from
`src/domain/plan-limits.ts`, which the back office's usage report reads too, so both sides always count the same way.

- Which plan: the period covering today; when none does, the latest one that has started; else the next one to come.
  An agency whose period ended therefore keeps that plan's limits (`subscription` is `null`, `limits` is not) until
  BrandHub writes the new period. An agency that never had a period has no limit.
- `max_users` and `max_branches` are seats and are refused once full: `POST /users`, `PATCH /users/:id` with
  `is_active: true` on an inactive account, `POST /branches` and `POST /branches/:id/activate` on an inactive branch
  answer `422 plan_user_limit` / `plan_branch_limit`. Nothing that exists is ever switched off: on a smaller plan the
  agency keeps everyone, and only additions stop until it is back under the limit. Deactivating frees the seat.
  Two additions arriving together take one seat: the count and the write are serialised per agency.
- `max_bookings_per_month` is counted and shown, never refused: a sale at the desk is not turned away because of the
  plan. BrandHub sees the agency "over" in its usage report and deals with it by talking to the agency.

## Branches

A branch is never deleted: it is deactivated. Row: `id, agency_id, code, name, city, address, phone, is_head_office, is_active, created_at, updated_at` + `active_user_count` (active users whose home branch it is).

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/branches` | `settings.manage` or `users.manage` | query `q` (name, code, city), `is_active`, `limit`, `offset` | `{ items, total }`, head office first, then by name |
| POST | `/branches` | `settings.manage` | `code` (1–12 among `A–Z 0–9 - _`, stored upper-case, unique in the agency), `name` (1–120), `city?`, `address?`, `phone?` | the branch |
| PATCH | `/branches/:id` | `settings.manage` | `code?`, `name?`, `city?`, `address?`, `phone?`, `is_head_office?` (only `true`: this branch becomes the head office, the previous one stops being it) | the branch |
| POST | `/branches/:id/deactivate` | `settings.manage` | – | the branch (`is_active: false`); repeating it changes nothing |
| POST | `/branches/:id/activate` | `settings.manage` | – | the branch (`is_active: true`) |

## Users

A user is never deleted: the account is deactivated. Row: `id, agency_id, branch_id (home branch), email, full_name, phone, locale, is_active, must_change_password,
failed_logins, locked_until, last_login_at, created_at, updated_at` + `roles` (`[{ role_id, code, name, is_system, branch_id }]`, `branch_id: null` = every branch)
+ `active_session_count`. The password hash is never answered.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/users` | `users.manage` | query `q` (name, e-mail), `is_active`, `branch_id` (home branch or a role limited to it), `role_id`, `limit`, `offset` | `{ items, total }`, active first, then by name |
| GET | `/users/directory` | any signed-in user | query `include_inactive` | `{ items: [{ id, full_name, branch_id, is_active }], total }` — names for pickers, nothing else |
| GET | `/users/:id` | `users.manage` | – | the user |
| POST | `/users` | `users.manage` | `email`, `full_name` (2–120), `phone?`, `locale?` (default: the agency's), `branch_id?` (an active branch), `roles?` (`[{ role_id, branch_id \| null }]`) | the user + `temporary_password` (shown this once; stored hashed; `must_change_password: true`) |
| PATCH | `/users/:id` | `users.manage` | `email?`, `full_name?`, `phone?`, `locale?`, `branch_id?` (active branch or null), `is_active?` | the user. Deactivating ends every session of the user |
| POST | `/users/:id/reset-password` | `users.manage` | – | `{ ok, id, email, temporary_password, sessions_revoked }`; every session of the user ends, `must_change_password` is set |
| PUT | `/users/:id/roles` | `users.manage` | `{ roles: [{ role_id, branch_id \| null }] }` — full replacement, `[]` removes every role | the user |
| POST | `/users/:id/revoke-sessions` | `users.manage` | – | `{ ok: true, revoked }` |

`POST /users` and `POST /users/:id/reset-password` refuse an `Idempotency-Key` header (400 `validation`): the stored answer would keep the password in clear.
An e-mail already used by any account of the platform answers 409 `duplicate` (`details.field = "email"`), without saying where.
Changing `email` changes the address the person signs in with: it is stored trimmed and in lower case, the password and the open sessions stay,
and the journal keeps both addresses (`user.email_changed`, `detail = { from, to }`). The same address sent again changes nothing and writes nothing.

## Roles and rights

Row: `id, agency_id, code, name (French), name_ar, name_en, permissions[], is_system, created_at, updated_at` + `user_count`.
Standard roles (`is_system: true`) are read-only; their `name_ar` / `name_en` come from the product's presets.

| method | address | permission | body | answers |
|---|---|---|---|---|
| GET | `/roles` | `settings.manage` or `users.manage` | – | `{ items, total }`: standard roles in the product's order, then the agency's own by name |
| POST | `/roles` | `settings.manage` | `code` (2–40 among `a–z 0–9 _`, starts with a letter, stored lower-case, unique in the agency), `name` (1–80), `name_ar?`, `name_en?` (≤80), `permissions` (array of rights from `@voyage/shared`) | the role (`permissions` in the product's order, once each) |
| PATCH | `/roles/:id` | `settings.manage` | `name?`, `name_ar?`, `name_en?`, `permissions?` (full replacement) | the role |
| DELETE | `/roles/:id` | `settings.manage` | – | `{ ok: true }` |
| GET | `/permissions` | `settings.manage` or `users.manage` | – | `{ groups: [{ id, label: { fr, ar, en }, permissions: [{ code, label: { fr, ar, en } }] }] }` (the groups of `PERMISSION_GROUPS`) |

## Journal

| method | address | permission | query | answers |
|---|---|---|---|---|
| GET | `/audit-log` | `audit.read` | `entity_type`, `entity_id`, `user_id`, `action` (prefix, e.g. `booking.`), `from`, `to`, `q` (in the summary), `limit`, `offset` | `{ items: [{ id, at, user_id, user_name, action, action_label, entity_type, entity_id, summary, detail, ip }], total }`, newest first |
| GET | `/audit-log/actions` | `audit.read` | – | `{ items: [{ action, label: { fr, ar, en } }], total }`: every action the agency's journal can hold, by code |

`from` / `to` are either a day `YYYY-MM-DD` (read in the agency's time zone; the `to` day is included whole) or an instant with offset.
`user_name` is null for what the system did by itself.
`action_label` is `{ fr, ar, en }`: what the action is called in each language (`audit-labels.ts`, one entry per action written anywhere in the server,
kept complete by `test/settings-journal.test.ts`, which reads the source). It is null only for a line whose action the product no longer writes.
The summary stays as it was written, in French.

## Rule codes (422)

| code | meaning |
|---|---|
| `bad_logo` | `logo_attachment_id` is not an image attached to the agency |
| `last_active_branch` | the agency must keep at least one active branch |
| `head_office` | the head office cannot be deactivated; make another branch the head office first |
| `branch_has_users` | active users are still tied to the branch; `details.users = [{ id, full_name, email, home_branch, role_limited_here }]` says which and how |
| `branch_inactive` | an inactive branch cannot be a user's home branch, limit a role, or become the head office |
| `cannot_deactivate_self` | you cannot deactivate your own account |
| `own_owner_role` | you cannot remove your own owner role |
| `last_owner` | the agency must keep at least one active user holding the owner role |
| `owner_all_branches` | the owner role cannot be limited to a branch |
| `own_password` | reset-password is for other accounts; change your own from your profile (`/auth/change-password`) |
| `user_outranks_you` | the target account holds rights you do not have (`details.missing`): you cannot reset, deactivate, reactivate, re-role it, change its e-mail or end its sessions |
| `role_beyond_own_rights` | a role you give, create or widen holds rights you do not have (`details.missing`) |
| `system_role` | standard roles cannot be changed or deleted |
| `role_in_use` | the role is still held by users (`details.user_count`) |
| `plan_user_limit` | the plan's active users are all taken; `details = { limit, used, plan_name }` |
| `plan_branch_limit` | the plan's active branches are all taken; `details = { limit, used, plan_name }` |

Other answers: 400 `validation` (bad field, unknown field, same role listed twice for the same branch), 403 `forbidden`, 404 `not_found` (also for another agency's ids), 409 `duplicate` (branch code, role code, user e-mail).

## Journal actions written

From core, about the session itself and shown in the same journal: `auth.locked` (`detail.reason`: `manual` or `idle`), `auth.unlocked`, `auth.reopened` (the application was closed and opened again, and the password typed), `auth.unlock_failed` (`detail.failures`), `auth.lock_ended` (five wrong passwords at the lock: the session is closed).

`agency.updated`, `agency.settings_updated` (`detail.changed = { key: { from, to } }`), `branch.created`, `branch.updated`, `branch.deactivated`, `branch.activated`,
`user.created`, `user.updated`, `user.email_changed` (`detail = { from, to }`), `user.deactivated`, `user.activated`, `user.password_reset`, `user.roles_replaced`, `user.sessions_revoked`,
`role.created`, `role.updated` (`detail = { added, removed, renamed }`), `role.deleted`.

## Not built

- No refusal on files per month (decided: see "Plan limits" above), and no automatic step when a period ends: the plan stays as it was until BrandHub writes the next period.
- Changing `timezone` and `default_currency` of the agency.
