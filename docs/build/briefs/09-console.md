# Brief 09 — server module: console (BrandHub's own back office API, served at /console-api on voyage.brandhubos.cloud)

Own: apps/server/src/modules/console/**, tests test/console*.test.ts.
Read first: apps/server/src/core/console.ts (consoleGuard, consoleRoute, ConsoleCtx, createPlatformAdmin, the auth routes already built: state, setup,
login with TOTP, logout, me, totp start/enable, change-password), core/{db,errors,security,config}.ts, src/app.ts, domain/provision.ts,
db/migrations/0001_platform_identity.sql (plan, agency, agency_subscription, platform_admin, platform_session, platform_audit_log), 0012_security.sql,
test/helpers.ts (makeClient(app, cookie, '/console-api')), test/core.test.ts, test/global-setup.ts (CONSOLE_SETUP_CODE in tests).

The console works with the owner connection (ctx.db, no tenant limit), so every query you write decides what the platform team can see. Decision already
taken: the console manages agencies as accounts and sees counts and dates, never an agency's customers, bookings or money rows, and there is no
"sign in as the agency". Every write calls ctx.audit(…) (platform_audit_log).

Endpoints (all under consoleRoute; any signed-in platform admin unless said):
- GET /stats → agencies by status, created this month, active subscriptions and their monthly total in MAD, subscriptions ending within 30 days,
  the 10 most active agencies in the last 30 days (by number of bookings created; count only).
- /agencies: GET list (q, status; each with plan, subscription state and end date, users count, bookings count, last sign-in date),
  POST (slug a–z0–9- unique, legal/trade name, city, licence type, owner email + name, plan_id?, trial days) → provisionAgency + one-time owner
  temporary password in the answer (never stored in clear, never logged), GET /agencies/:id (identity, branches count, users, usage counts by month,
  subscription history, last platform audit lines about it), PATCH identity fields, POST /agencies/:id/suspend { reason } (their users are signed out:
  revoke sessions), /reactivate, /close { reason } (closed is final here; data stays), POST /agencies/:id/reset-owner-password (new one-time password
  for a chosen active owner, sessions revoked).
- /plans: CRUD (code, name, monthly price in minor units, currency, limits max_users / max_branches / max_bookings_per_month, features jsonb, is_active;
  a plan in use is deactivated, not deleted).
- Subscriptions: GET /subscriptions?ending_before=&status=, POST /agencies/:id/subscriptions (new period: plan, starts_on, ends_on, price, status trial |
  active; the previous open one is closed the day before), PATCH /subscriptions/:id (dates, price, status, notes). `expired` is shown when ends_on has
  passed, computed on read; nothing suspends an agency automatically (a person decides).
- /admins: GET, POST (one-time temporary password), POST /admins/:id/deactivate (never yourself, never the last active admin), /reactivate,
  /reset-totp (the admin must enrol again at next sign-in), /reset-password.
- GET /audit-log (filters admin, action prefix, agency, period).
- GET /agencies/:id/usage → users vs plan limit, branches vs limit, bookings this month vs limit (report only; limits are not enforced on agencies yet —
  say so in your README).

Tests: create admins with createPlatformAdmin inside withOwner (the setup route only works while no admin exists, and other test files may have used it),
sign in through /console-api/auth/login; agency creation then the owner really signs in on /api with the one-time password; suspend signs users out and
blocks sign-in (403 agency_suspended), reactivate restores; plans and subscriptions life; last-admin rule; audit lines written; a tenant session cookie
gets nothing from /console-api (401); answers never contain password hashes or TOTP secrets.
