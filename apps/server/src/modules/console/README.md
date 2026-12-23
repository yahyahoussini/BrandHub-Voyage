# console — BrandHub's own back office API

Served under `/console-api` on the console's host (`voyage.brandhubos.cloud`). Everything here needs a signed-in
platform administrator (cookie `vcsid`); there are no finer permissions: every administrator may do everything.
An agency's session cookie gets `401` here, and a console cookie gets `401` on `/api`.

What the console can see is decided query by query: agencies **as accounts** (identity, status, plan, users who sign
in), and **counts and dates** about their work. It never answers an agency's customers, bookings, money rows or
`settings`, and there is no "sign in as the agency".

- Dates without a time are `'YYYY-MM-DD'`; instants are ISO strings. "Today", "this month" and date filters are read
  on Moroccan time (`Africa/Casablanca`), whatever the server's clock.
- Money is an integer in minor units (`*_minor`) with a 3-letter `currency`.
- Writes must carry `X-Requested-With: VoyageApp` (else `403 csrf`). Bodies are strict: an unknown field is `400 validation`.
- Lists take `q`, `limit` (1–500, default 50), `offset` and answer `{ items, total }`.
- Errors: `{ "error": { "code", "message", "details"? } }`.
- Every write adds a line to the platform journal (`platform_audit_log`, read with `GET /audit-log`).
- No answer ever carries a password hash, an authenticator secret or a session token. A one-time password is answered
  once, by the call that creates it; it is stored only as a hash and is not written to any journal or log.

## Sign-in (owned by `core/console.ts`, listed here for the screens)

| | | body | answers |
|---|---|---|---|
| GET | `/auth/state` | — | `{ needs_setup, setup_enabled }` (no sign-in needed) |
| POST | `/auth/setup` | `setup_code, email, full_name, password` | `{ ok: true }` · `403 bad_setup_code` · `409 conflict` once an administrator exists |
| POST | `/auth/login` | `email, password, totp?` | `{ ok: true }` + cookie · `401 bad_credentials` · `401 totp_required` (send `totp`) · `401 bad_totp` · `429 too_many_requests` |
| POST | `/auth/logout` | — | `{ ok: true }` |
| GET | `/auth/me` | — | `{ admin: { id, email, full_name, totp_enabled }, idle_lock_minutes }` · `401 unauthorized` · `401 totp_required` · `423 session_locked` |
| POST | `/auth/lock` | `reason?` (`manual`, the default, or `idle`) | `{ ok: true }`: the quick lock (docs/ENGINEERING.md). From then on every endpoint of the back office answers `423 session_locked` for this session, except lock, unlock and logout |
| POST | `/auth/unlock` | `password` | `{ ok: true }` · `400 bad_credentials` with `details.tries_left` · `401 session_ended` at the fifth wrong password (the session is closed) |
| POST | `/auth/alive` | — | `{ ok: true }`: somebody is at the keyboard. A session not seen for 10 minutes (plus 2) locks by itself |
| POST | `/auth/totp/start` | — | `{ secret, uri }` (`uri` is the `otpauth://` address for the QR code) · `409 conflict` when one is linked |
| POST | `/auth/totp/enable` | `code` | `{ ok: true }` · `400 bad_totp` · `409 conflict` |
| POST | `/auth/change-password` | `current_password, new_password` (10+ characters) | `{ ok: true }` · `400 bad_credentials` · `400 validation` |

### An administrator who is held back

Two situations stop **every endpoint of this module except `GET /admins/me`** with `403`:

- `password_change_required` — the administrator still uses a one-time password another administrator created
  (`POST /admins`, `POST /admins/:id/reset-password`). Cleared by `POST /auth/change-password`.
- `totp_enrolment_required` — another administrator reset their authenticator (`POST /admins/:id/reset-totp`).
  Cleared by `POST /auth/totp/start` then `POST /auth/totp/enable`.

The `/auth/…` routes stay reachable so the administrator can put things right. After sign-in, call `GET /admins/me`:
`must_change_password` and `must_enrol_totp` say which screen to show first (password first, then authenticator).

## Shapes

**Agency** (list lines, and the answer of every agency action):

```
{ id, slug, legal_name, trade_name, status: 'trial'|'active'|'suspended'|'closed',
  licence_type: 'ODV'|'DV'|null, licence_no, ice, rc, if_no, patente, cnss, city, address, phone, email, website,
  default_currency, default_locale, timezone, suspended_reason, created_at, updated_at,
  subscription_id, plan_id, plan_code, plan_name,
  subscription_status: 'trial'|'active'|'past_due'|'cancelled'|'expired'|null,
  subscription_starts_on, subscription_ends_on,
  users_count, bookings_count, last_login_at }
```

- `suspended_reason` holds the reason of the suspension, or of the closure once closed; `null` otherwise.
- `subscription_*` and `plan_*` describe the agency's **current period**: the one covering today, else the latest one
  that has started, else the next one to come; all `null` when it never had one. `subscription_status` is the status
  as shown (see `effective_status` below).
- `users_count` counts active users; `bookings_count` every booking ever created; `last_login_at` is the latest
  sign-in of any of its users (`null` = never).

**Subscription** (one period of an agency on a plan):

```
{ id, agency_id, plan_id, status: 'trial'|'active'|'past_due'|'cancelled'|'expired', starts_on, ends_on: date|null,
  price_minor, currency, notes, created_at, updated_at,
  effective_status, plan_code, plan_name, billing_period: 'month'|'year', monthly_price_minor,
  agency_slug, agency_trade_name, agency_status }
```

- `status` is what is stored. `effective_status` is what to show: `expired` when the stored status is `trial`,
  `active` or `past_due` and `ends_on` is before today; otherwise the stored status. It is computed on read; nothing
  is rewritten and **nothing suspends an agency automatically** — a person decides.
- `price_minor` is per `billing_period` of the plan; `monthly_price_minor` brings it to one month (yearly ÷ 12, rounded).
- `ends_on: null` = no end date.

**Plan**:

```
{ id, code, name, price_minor, currency, billing_period: 'month'|'year',
  max_users: int|null, max_branches: int|null, max_bookings_per_month: int|null, features: object,
  is_active, sort_order, created_at, updated_at,
  monthly_price_minor, subscriptions_count, agencies_count }
```

- A limit of `null` means "no limit". `subscriptions_count` = periods ever written on this plan;
  `agencies_count` = agencies whose period on this plan covers today.

**Administrator**:

```
{ id, email, full_name, totp_enabled, is_active, last_login_at, created_at, updated_at,
  must_change_password, must_enrol_totp }
```

**Journal line**:

```
{ id, at, admin_id, admin_email, admin_full_name, action, target_type, target_id, detail: object, ip }
```

## Endpoints

### Agencies

| | | body / query | answers |
|---|---|---|---|
| GET | `/agencies` | query `q` (slug, names, city, e-mail, licence no), `status`, `plan_id` (current period's plan), `limit`, `offset` | `{ items: Agency[], total }`, most recently created first |
| POST | `/agencies` | `slug` (3–50 of `a–z 0–9 -`, not starting or ending with `-`), `legal_name`, `trade_name`, `owner_email`, `owner_full_name` (2–120); optional `city`, `phone`, `email`, `licence_type` (`'ODV'`\|`'DV'`\|null), `licence_no`, `plan_id`, `trial_days` (0–365, needs `plan_id`, default 14) | `Agency & { owner: { id, email, full_name, must_change_password: true }, temporary_password }` |
| GET | `/agencies/:id` | — | `Agency & { branches_count, users, usage_by_month, subscriptions, audit }` (below) |
| PATCH | `/agencies/:id` | any of `slug`, `legal_name`, `trade_name`, `licence_type`, `licence_no`, `ice`, `rc`, `if_no`, `patente`, `cnss`, `city`, `address`, `phone`, `email`, `website` (`''` or `null` empties an optional text field; `licence_type` takes `'ODV'`, `'DV'` or `null`; `slug` and the two names cannot be emptied) | `Agency` |
| POST | `/agencies/:id/activate` | — | `Agency` (`trial` → `active`) |
| POST | `/agencies/:id/suspend` | `reason` (3–500) | `Agency` (`trial`\|`active` → `suspended`; every session of its users is ended) |
| POST | `/agencies/:id/reactivate` | optional `status`: `'trial'`\|`'active'` | `Agency` (`suspended` → `trial` when its current period is a running trial, else `active`; `status` overrides) |
| POST | `/agencies/:id/close` | `reason` (3–500) | `Agency` (any status → `closed`, final; sessions ended; running and future periods become `cancelled`, a running one ends today; the data stays) |
| POST | `/agencies/:id/reset-owner-password` | optional `user_id` (required when the agency has several active owners) | `{ user: { id, email, full_name, must_change_password: true }, temporary_password }` (that owner's sessions are ended) |
| GET | `/agencies/:id/usage` | — | `{ agency_id, month: 'YYYY-MM', plan_id, plan_code, plan_name, subscription_status, users: Usage, branches: Usage, bookings_this_month: Usage, enforced: { users: true, branches: true, bookings_this_month: false } }` with `Usage = { used, limit: int|null, over: boolean }` |

`POST /agencies` creates the agency with its head office, standard roles, owner, cash desk and document checklist.
With `plan_id`: a first period starting today at the plan's price — `trial_days > 0` gives a `trial` period ending
`trial_days` days from today and an agency on `trial`; `trial_days: 0` gives an `active` period with no end date and an
`active` agency. Without `plan_id`: an agency on `trial` with no period. The owner must change the one-time password
at first sign-in (`user.must_change_password` on `/api/auth/me`).

`GET /agencies/:id` adds:

```
branches_count: int                                   // active branches
users: [{ id, email, full_name, is_active, must_change_password, last_login_at, created_at,
          roles: string[],                            // role codes, e.g. ['owner']
          is_owner: boolean }]                        // owners first, then active, then by name
usage_by_month: [{ month: 'YYYY-MM', bookings_created, customers_created, sign_ins }]   // 12 lines, oldest first, the last is this month
subscriptions: Subscription[]                         // every period, latest start first
audit: JournalLine[]                                  // the last 20 platform journal lines about this agency, newest first
```

`GET /agencies/:id/usage` reports usage against the plan. `enforced` says what the agencies' side does with each limit:
active users and active branches are refused once full (`422 plan_user_limit` / `plan_branch_limit` in the settings
module), bookings per month are only counted. Both sides read the limits and the counts from
`src/domain/plan-limits.ts`. `users` = active users vs `max_users`, `branches` = active branches vs `max_branches`,
`bookings_this_month` = bookings created this month vs `max_bookings_per_month`. The limits are those of the current
period's plan; without one every `limit` is `null`. `over` is `used > limit`.

Errors: `404 not_found` (agency or plan) · `409 conflict` with `details.field` = `'slug'` or `'owner_email'` (already
taken) · `422 plan_inactive` · `422 bad_status` (`details.status` = the current status) · `422 agency_closed` (PATCH,
reset-owner-password and subscriptions on a closed agency) · `422 no_active_owner` · `422 not_active_owner` ·
`422 owner_choice_required` (`details.owners: [{ id, email, full_name }]`).

### Plans

| | | body / query | answers |
|---|---|---|---|
| GET | `/plans` | query `q` (code, name), `is_active` (`true`\|`false`), `limit`, `offset` | `{ items: Plan[], total }` by `sort_order`, then name |
| POST | `/plans` | `code` (2–40 of `a–z 0–9 - _`), `name`, `price_minor`; optional `currency` (default `'MAD'`), `billing_period` (default `'month'`), `max_users`, `max_branches`, `max_bookings_per_month` (int ≥ 1 or `null`), `features` (object, default `{}`), `is_active` (default `true`), `sort_order` (default 0) | `Plan` |
| GET | `/plans/:id` | — | `Plan` |
| PATCH | `/plans/:id` | any of the POST fields | `Plan` |
| DELETE | `/plans/:id` | — | `{ ok: true, outcome: 'deleted' }`, or `{ ok: true, outcome: 'deactivated' }` when a period was ever written on it (the plan is kept with `is_active: false`) |

Changing a plan's price changes nothing for periods already written: each period keeps its own `price_minor`.
A deactivated plan can no longer be given to an agency; `PATCH { is_active: true }` brings it back.

Errors: `404 not_found` · `409 conflict` with `details.field` = `'code'` · `422 plan_in_use` (changing
`billing_period` of a plan that has periods).

### Subscriptions

| | | body / query | answers |
|---|---|---|---|
| GET | `/subscriptions` | query `status` (matches `effective_status`), `ending_before` (date: `ends_on` strictly before it), `agency_id`, `plan_id`, `q` (agency slug or names, plan code or name), `limit`, `offset` | `{ items: Subscription[], total }`; with `ending_before` soonest end first, otherwise latest start first |
| GET | `/subscriptions/:id` | — | `Subscription` |
| POST | `/agencies/:id/subscriptions` | `plan_id`, `starts_on`; optional `ends_on` (date or `null`), `price_minor` (default: the plan's), `currency` (default: the plan's), `status` (`'trial'`\|`'active'`, default `'active'`), `notes` | `Subscription & { closed_subscription_ids: string[], replaced_subscription_ids: string[], agency_activated: boolean }` |
| PATCH | `/subscriptions/:id` | any of `starts_on`, `ends_on` (date or `null`), `price_minor`, `currency`, `status` (`'trial'`\|`'active'`\|`'past_due'`\|`'cancelled'`), `notes` | `Subscription` |

`POST /agencies/:id/subscriptions` opens a new period. An open period (`trial`, `active`, `past_due`) that is running
at `starts_on` is closed the day before (`ends_on = starts_on − 1`, ids in `closed_subscription_ids`); an open period
starting that same day never ran and becomes `cancelled` (`replaced_subscription_ids`). When the agency is on `trial`
and the new period is `active` and has started, the agency becomes `active` (`agency_activated: true`). A suspended
agency stays suspended: reactivating is its own decision.

`expired` cannot be written: set `ends_on`, and the period reads `expired` once that day has passed.

Errors: `404 not_found` · `422 agency_closed` · `422 plan_inactive` · `422 bad_period` (`ends_on` before `starts_on`) ·
`422 period_overlap` (`details: { subscription_id, starts_on, ends_on }` of the open period in the way: on POST one
that starts later inside the new period; on PATCH any other open period the dates would overlap).

### Administrators

| | | body / query | answers |
|---|---|---|---|
| GET | `/admins/me` | — | `Administrator` (the caller; answers even while held back) |
| GET | `/admins` | query `q` (e-mail, name), `is_active`, `limit`, `offset` | `{ items: (Administrator & { is_self })[], total }` active first, then by name |
| POST | `/admins` | `email`, `full_name` (2–120) | `Administrator & { temporary_password }` (`must_change_password: true`) |
| POST | `/admins/:id/deactivate` | — | `Administrator` (signed out everywhere) |
| POST | `/admins/:id/reactivate` | — | `Administrator` |
| POST | `/admins/:id/reset-totp` | — | `Administrator` (`totp_enabled: false`, `must_enrol_totp: true`; signed out everywhere; must link an authenticator again after the next sign-in) |
| POST | `/admins/:id/reset-password` | — | `Administrator & { temporary_password }` (`must_change_password: true`; signed out everywhere) |

Between `reset-totp` and the new enrolment the account is protected by its password alone: when the authenticator
was lost together with anything else, call `reset-password` too. A new administrator is not obliged to link an
authenticator (neither is the first one, created by setup); only a reset obliges.

Errors: `404 not_found` · `409 conflict` (e-mail already an administrator) · `422 not_yourself` (deactivate,
reset-totp and reset-password are done by a colleague, never on your own account; change your own password with
`/auth/change-password`) · `422 last_admin` · `422 bad_status` (already deactivated / already active) ·
`422 admin_inactive` (reset on a deactivated account: reactivate first).

### Journal

| | | query | answers |
|---|---|---|---|
| GET | `/audit-log` | `admin_id`, `action` (prefix: `agency.` = every agency action), `agency_id` (lines about that agency: the agency itself and its subscriptions), `target_type`, `target_id`, `from`, `to` (days, both included), `q` (action, administrator e-mail or name), `limit`, `offset` | `{ items: JournalLine[], total }` newest first |

Actions written: `agency.created`, `agency.updated`, `agency.activated`, `agency.suspended`, `agency.reactivated`,
`agency.closed`, `agency.owner_password_reset` (target `agency`) · `subscription.created`, `subscription.updated`
(target `agency_subscription`, `detail.agency_id`) · `plan.created`, `plan.updated`, `plan.deactivated`, `plan.deleted`
(target `plan`) · `admin.created`, `admin.deactivated`, `admin.reactivated`, `admin.totp_reset`, `admin.password_reset`
(target `platform_admin`) · from core: `admin.setup`, `admin.login`, `admin.totp_enabled`, `admin.password_changed`, and the quick lock: `admin.locked`
(`detail.reason`: `manual` or `idle`), `admin.unlocked`, `admin.reopened`, `admin.unlock_failed`, `admin.lock_ended` (`detail.failures`).
Updates carry `detail.changes: { field: { from, to } }`.

Account actions also leave a line in the agency's own journal (`platform.account_created`, `…_updated`,
`…_activated`, `…_suspended`, `…_reactivated`, `…_closed`, `platform.owner_password_reset`), saying BrandHub acted,
without the administrator's name or the reason.

### Numbers

| | | answers |
|---|---|---|
| GET | `/stats` | below |

```
{ generated_at,
  agencies: { total, by_status: { trial, active, suspended, closed }, created_this_month },
  subscriptions: {
    active_count,                      // periods with status 'active' covering today, agencies not closed
    monthly_total_mad_minor,           // their monthly prices added up, MAD only
    monthly_other_currencies: [{ currency, count, monthly_minor }],
    ending_within_30_days_count,       // open periods (trial, active, past_due) ending today … today + 30, agencies not closed
    ending_within_30_days: [{ id, agency_id, agency_slug, agency_trade_name, agency_status, plan_id, plan_code, plan_name,
                              status, starts_on, ends_on, price_minor, currency, days_left }]   // soonest first, at most 50
  },
  most_active_agencies: [{ agency_id, slug, trade_name, status, bookings_created }]   // top 10 by bookings created in the last 30 days, count only
}
```

## Rule codes (`422` unless said)

| code | meaning |
|---|---|
| `bad_status` | the agency or administrator is not in a status that allows this action |
| `agency_closed` | the agency is closed: nothing about it can change any more |
| `plan_inactive` | the plan is switched off and cannot be given to an agency |
| `plan_in_use` | the plan has periods: its billing period can no longer change |
| `bad_period` | `ends_on` is before `starts_on` |
| `period_overlap` | the dates meet another open period of the same agency |
| `no_active_owner` | the agency has no active user with the owner role |
| `not_active_owner` | `user_id` is not an active owner of this agency |
| `owner_choice_required` | several active owners: send `user_id` (candidates in `details.owners`) |
| `not_yourself` | this action on an administrator must be done by another administrator |
| `last_admin` | the last active administrator cannot be deactivated |
| `admin_inactive` | the administrator is deactivated: reactivate first |
| `password_change_required` (`403`) | the caller must replace a one-time password first |
| `totp_enrolment_required` (`403`) | the caller must link an authenticator again first |

Database refusals keep their usual codes: `409 duplicate`, `409 still_referenced`, `422 check_failed`.

## Not built

- Bookings per month are reported, never refused (decided; users and branches are refused by the settings module).
- No automatic suspension or expiry job: `expired` is computed on read and a person decides what follows.
- No "sign in as the agency", no access to an agency's customers, bookings or money rows.
- No deletion of agencies or administrators: an agency is closed, an administrator deactivated.
