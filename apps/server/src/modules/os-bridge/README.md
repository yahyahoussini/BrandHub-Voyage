# os-bridge: the door of the one back office for every BrandHub product

Server to server, under `/os-api/v1`, on the back office's host name only. It exists only when `OS_BRIDGE_KEY` (32
characters or more) is set. Every request carries `Authorization: Bearer <key>`. The rules are those of
`modules/console`: this module calls its functions and writes none of its own.

| Request | Body | Answer |
|---|---|---|
| `GET /agencies?limit=&offset=&status=` | | `{ items: Agency[], total }`, oldest first, 500 a page at most |
| `GET /agencies/:id` | | Agency |
| `POST /agencies` | the form of the console's `POST /agencies` | Agency with `owner`, `temporary_password` (shown once, kept nowhere), `sign_in_url` |
| `POST /agencies/:id/suspend` | `{ reason }` | Agency |
| `POST /agencies/:id/reactivate` | `{}` | Agency |
| `POST /agencies/:id/activate` | `{}` | Agency (ends a trial) |
| `GET /plans` | | the plans on offer |
| `GET /agencies/:id/subscriptions` | | the agency's periods, latest first |
| `POST /agencies/:id/subscriptions` | the console's form | the new period |
| `PATCH /subscriptions/:id` | the console's form | the period |

**Agency:** `id, slug, legal_name, trade_name, status, suspended_reason, city, address, phone, email, ice, created_at,
subscription_id, plan_id, plan_code, plan_name, subscription_status, subscription_starts_on, subscription_ends_on,
billing_period, subscription_price_minor, subscription_currency, users_count, bookings_count, last_login_at`.
Amounts are in centimes.

**Never crosses:** customers, bookings, money rows, administrators. **Not possible here:** closing an agency for good,
resetting a password, changing an agency's details.

**Refusals:** 401 without the exact key; 404 on another host, or from an address missing from `OS_BRIDGE_ALLOWED_IPS`
when that list is set; 429 after 10 wrong keys or 240 requests in a minute from one address; otherwise the console's
own codes (`bad_status`, `period_overlap`, `plan_inactive`, `conflict`…).

**Journal:** each write is a line of `platform_audit_log` with no administrator and `detail.by = 'BrandHub OS'`.
