# BrandHub Voyage — engineering conventions

This is the contract every part of the code follows. Read it before writing a module.

## 1. Layout

```
db/migrations/           SQL, applied in name order. The schema is the source of truth for field names.
packages/shared/         permissions, closed lists (enums), money helpers, agency settings. Used by server and browser.
packages/ui/             design tokens and React components shared by the two browser apps.
apps/server/             Node 22 + TypeScript + Fastify 5 + pg + zod. One process serves both hosts.
  src/core/              config, db, auth, http (route helper), console guard, migrate, static files. Shared; do not fork.
  src/domain/            helpers several modules need: numbering, booking total, payment plan, hooks, provisioning.
  src/modules/<name>/    one folder per module: index.ts (routes) + any files it needs. A module edits only its folder.
  test/                  vitest against a real PostgreSQL. helpers.ts gives agencies, clients and fixtures.
apps/web/                the agencies' application (React 19 + Vite 7 + React Router 7 + TanStack Query 5) → voyage.brandhub.ma
apps/console/            BrandHub's own back office → voyage.brandhubos.cloud
deploy/                  Dockerfile, compose, reverse-proxy and service files, environment example.
docs/                    SCHEMA.md, DECISIONS.md, HOSTING.md, this file.
```

Commands (from the repository root):

```
npm install
npm test                         # server tests (needs PostgreSQL on 127.0.0.1:5432, role voyage/voyage with CREATEDB CREATEROLE)
npm run typecheck                # every workspace
npm run build                    # web + console + server bundle
npm run test -w @voyage/server -- test/<file>.test.ts     # one test file
```

The test run creates its own database, applies all migrations, and drops it at the end. Tests never touch `voyage_dev`.

## 2. Rules that hold everywhere

- **Money** is an integer in minor units (centimes) in a field named `*_minor`, with a 3-letter currency. Never a float. Percentages are basis points (`*_bp`, 100 bp = 1 %). Use `@voyage/shared` (`formatMoney`, `percentOf`, `toMad`, `splitEvenly`).
- **Dates** without a time are `'YYYY-MM-DD'` strings end to end. Instants are ISO strings with offset.
- **API JSON is snake_case and mirrors the table columns.** A row is returned as it is stored. Computed fields are added beside them with clear names. No renaming layer.
- **Statuses and kinds** are the closed lists in `packages/shared/src/enums.ts`, identical to the CHECK constraints.
- **Tenant isolation**: a tenant handler only ever uses `ctx.db`. It is a transaction that row-level security limits to the caller's agency. Never use `withOwner` in a tenant module (public endpoints are the documented exception: look the token up with `withOwner`, then do the work in `withTenant(agencyId, null, …)`).
- **Nothing that matters is deleted**: receipts are voided, bookings cancelled, with who/when/why. The tenant role has no DELETE on money tables.
- **Every state-changing action writes the journal**: `await ctx.audit('booking.confirmed', 'booking', id, 'Short human summary', { any: 'detail' })`.
- **No secrets, no real personal data in the repository** (it is public). Test and demo data are fictional.
- Comments say why, not what. No dead code, no TODO left behind: if something is not built, the module's README section says so.

## 3. Writing a server module

A module is `apps/server/src/modules/<name>/index.ts` exporting `default async function (app: FastifyInstance)`. It is already listed in `src/modules/index.ts`. Declare endpoints with `route()`:

```ts
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { route, zId, zIdParams, zListQuery, zOptText, zDate, zMoney } from '../../core/http';
import { notFound, ruleViolation, conflict, badRequest } from '../../core/errors';

const hotelBody = z.object({
  name: z.string().trim().min(1).max(200),
  city: z.string().trim().min(1).max(100),
  country: z.string().length(2).default('SA'),
  stars: z.number().int().min(1).max(5).nullish(),
  distance_m: z.number().int().min(0).nullish(),
  notes: zOptText,
}).strict();

export default async function catalogueModule(app: FastifyInstance): Promise<void> {
  route(app, {
    method: 'GET', url: '/hotels', permission: 'catalogue.read',
    query: zListQuery.extend({ city: z.string().optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (query.q) { params.push(`%${query.q.toLowerCase()}%`); where += ` AND lower(name) LIKE $${params.length}`; }
      if (query.city) { params.push(query.city); where += ` AND city = $${params.length}`; }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM hotel ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`SELECT * FROM hotel ${where} ORDER BY city, name LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total };
    },
  });

  route(app, {
    method: 'POST', url: '/hotels', permission: 'catalogue.write', body: hotelBody,
    handler: async (ctx, { body }) => {
      const row = await ctx.db.insert('hotel', body);            // agency_id is filled automatically
      await ctx.audit('hotel.created', 'hotel', row.id, row.name);
      return row;
    },
  });

  route(app, {
    method: 'PATCH', url: '/hotels/:id', permission: 'catalogue.write', params: zIdParams, body: hotelBody.partial(),
    handler: async (ctx, { params, body }) => ctx.db.update('hotel', params.id, body, 'Hotel'),   // 404 if not this agency's
  });
}
```

### The handler context (`Ctx`, from `core/http.ts`)

| member | meaning |
|---|---|
| `ctx.db` | tenant transaction. Commits when the handler returns, rolls back when it throws. |
| `ctx.agencyId`, `ctx.userId`, `ctx.user`, `ctx.agency` | who is calling |
| `ctx.settings` | the agency's rules (`AgencySettings`: deposit %, balance days, stamp duty, prefixes…) |
| `ctx.can(p)`, `ctx.require(p)` | finer permission checks inside a handler |
| `ctx.branchIds` | `null` = all branches, else the branches this user is limited to. `branchClause(ctx, 'b.branch_id', params)` returns the SQL to append. |
| `ctx.audit(action, entityType, entityId, summary?, detail?)` | journal line in the same transaction |
| `ctx.now`, `ctx.ip` | request time and address |

### The database handle (`Db`, from `core/db.ts`)

`query(sql, params)` → rows · `one(sql, params, what?)` → one row or 404 · `maybeOne` → row or null · `scalar` → first value · `exec` → affected count · `insert(table, values)` → row (skips `undefined`, fills `agency_id`) · `update(table, id, patch, what?)` → row or 404 (skips `undefined`, `null` sets NULL) · `get(table, id, what?)` → row or 404 · `find(table, id)` → row or null · `remove(table, id)`.

Always use `$1, $2` parameters. `bigint`/`numeric` come back as JS numbers, `date` as `'YYYY-MM-DD'`, `timestamptz` as `Date` (ISO string in JSON). Objects written to jsonb columns named `settings`, `features`, `detail`, `details`, `payload`, `snapshot`, `cancellation_policy` are serialised for you; for any other jsonb column pass `JSON.stringify(value)`.

The database's own refusals become API errors automatically: unique → 409 `duplicate`, foreign key → 409 `still_referenced`, CHECK → 422 `check_failed`, bad uuid/date → 400 `validation`, missing privilege/RLS → 403.

### Errors (`core/errors.ts`)

`badRequest(msg, details?)` 400 `validation` · `forbidden()` 403 · `notFound('Booking')` 404 · `conflict(msg)` 409 · `ruleViolation(code, msg, details?)` 422 with **your own stable `code`** (e.g. `room_over_capacity`) so the screen can translate it. Response shape: `{ "error": { "code", "message", "details"? } }`.

### Request schemas

zod 4 (`import { z } from 'zod'`). Bodies are strict objects (`z.strictObject({...})` or `.strict()`); `z.record` takes two arguments (`z.record(z.string(), …)`); read validation problems from `error.issues`. Helpers in `core/http.ts`: `zId`, `zIdParams`, `zDate`, `zDateTime`, `zMoney`, `zCurrency`, `zText`, `zLongText`, `zOptText` (''/undefined → null), `zQueryBool`, `zListQuery` (`q`, `limit` ≤ 500 default 50, `offset`). Query values arrive as strings: use `z.coerce.number()` for numbers.

### REST conventions

- `GET /things?q=&limit=&offset=&<filters>` → `{ items, total }`, sorted usefully (most recent or by name).
- `GET /things/:id` → the row, plus nested collections the screen always needs.
- `POST /things` → the created row. `PATCH /things/:id` → the updated row. `DELETE /things/:id` → `{ ok: true }` (only where deleting is harmless; otherwise an `is_active`/`is_archived` flag or a status).
- Actions are `POST /things/:id/<verb>` (`/confirm`, `/cancel`, `/void`, `/publish`).
- State machines are enforced on the server: an illegal transition is a `ruleViolation('bad_status', …)`.
- Mutating requests must carry `X-Requested-With: VoyageApp` (the browser client and the test client add it). A POST may carry `Idempotency-Key`; the same key replays the stored answer.
- Optimistic concurrency where two people may edit the same record (bookings): the client sends `version`, the server answers 409 `conflict` if it moved.

### Shared helpers (`src/domain/`)

- `nextRef(ctx.db, scope, prefix)` → `"BV-2026-00042"`; `nextNumber(ctx.db, scope)`. Gapless per agency/scope/year. Scopes in use: `booking`, `receipt`, `refund`, `invoice`, `credit_note`, `contract`, `quote`, `incident`, `settlement`.
- `recomputeBookingTotal(ctx.db, bookingId)` — the only place that defines a booking's total. Call it after any change to lines, discount, status or cancellation fee.
- `buildDefaultSchedule(…)` / `replaceSchedule(db, bookingId, lines)` — the deposit + balance plan.
- `onBookingEvent(moduleName, hook)` / `emitBookingEvent(ctx, bookingId, event)` (`domain/hooks.ts`) — the bookings module announces `created | updated | optioned | confirmed | traveller_cancelled | cancelled | completed`, the money module announces `payment_changed`. Other modules register a reaction at load (create document checks and visa cases, compute commissions, free rooms…). **A module never imports another module's files**; it reads other modules' tables directly through `ctx.db` and reacts through hooks. A hook receives a `WorkCtx` (`db, agencyId, userId | null, settings, now, audit`): the part of `Ctx` that also exists when the system acts by itself. Write shared logic against `WorkCtx`. **Whatever a hook does must also be reachable by an endpoint that is safe to repeat** (a "sync"/"recompute" action, or computed on read), so the result never depends on a hook having fired, and so your tests do not depend on another module being finished.
- `registerJob(name, everyMinutes, perAgency)` (`domain/jobs.ts`) — work the server does by itself; runs once per active agency with a `WorkCtx`. Export the job's function and test it directly (`await a.tenant(async (db) => myJob(await systemCtx(db, a.agencyId)))`); timers do not run in tests.
- `raiseWorkItem(db, { kind, title, entity_type, entity_id, due_at, priority })` / `resolveWorkItems(db, kind, entityId)` (`domain/work-items.ts`) — the "À traiter" list. Raising the same item twice is harmless.
- `provisionAgency(db, input)` — creates an agency with head office, roles, owner, cash desk, default document checklist.
- Read models (SQL views, safe under row-level security): `v_booking_balance` (total, paid, pending cheques, refunded, balance), `v_schedule_status`, `v_departure_summary`, `v_passport_location`.

### Files

Uploads are the raw request body (`Content-Type` one of `application/pdf`, `image/jpeg`, `image/png`, `image/webp`, `application/octet-stream`), which arrives in the handler as a `Buffer` in `raw.req.body`; the route sets `bodyLimit`. Files are stored on disk under `config.dataDir`, never in the database or the repository. To send a file or an export back, return `new RawResponse(contentType, body, filename)`.

### Schema changes

The base schema is `0001`…`0012`. If your module truly needs a column or table that is missing, add **a new file** `db/migrations/01NN_<module>_<what>.sql` (NN = two digits of your choice; the module name keeps files apart), never edit an existing migration, and end the file with `SELECT apply_tenant_security();` so new tables get row-level security and grants. Say what you added in your final report.

### Tests

`apps/server/test/<module>.test.ts` (one or more files, prefixed with the module name), vitest, real PostgreSQL. Start from `test/helpers.ts`:

```ts
const a = await makeAgency();                 // fresh isolated agency; a.api is signed in as owner
const res = await a.api.post('/hotels', { name: 'Hôtel X', city: 'Makkah' });   // paths without /api
expect(res.status).toBe(200);
const cashier = await a.userWithRole('cashier');                                   // another user with a standard role
expect((await cashier.api.post('/hotels', {...})).status).toBe(403);
const dep = await makeDeparture(a);           // open Umrah departure: 2 tiers, 2 stays, full price grid
const bk = await makeBooking(a, dep, [{ sex: 'M' }, { sex: 'F' }]);               // confirmed booking with priced travellers
await a.tenant((db) => db.query('SELECT …'));  // direct SQL inside the agency's tenant transaction
```

Test what the module promises: the happy path of each endpoint family, every rule that says no (with its error code), permissions (a role that may not → 403), and tenant isolation for at least one resource (a second `makeAgency()` gets 404 on the first one's ids). Do not edit `test/helpers.ts`; put module-specific fixtures in your own test file or `test/<module>.fixtures.ts`.

A module is done when `npx tsc -p apps/server/tsconfig.json` is clean and its test files pass.

## 4. Who owns which addresses (under `/api`)

| module | resources |
|---|---|
| core | `/auth/login`, `/auth/logout`, `/auth/me` (GET, PATCH), `/auth/change-password`, `/auth/lock`, `/auth/unlock`, `/auth/alive` (the quick lock, below) |
| settings | `/agency` (profile + settings), `/branches`, `/users`, `/roles`, `/permissions`, `/audit-log` |
| files | `/attachments` (upload as raw body, list by record, download, delete) |
| crm | `/persons` (+ `/persons/:id/documents`, `/persons/:id/relations`, `/persons/:id/history`), `/organisations`, `/leads` (+ `/leads/:id/activities`) |
| catalogue | `/suppliers`, `/supplier-contracts`, `/hotels`, `/services` |
| departures | `/departures` and everything under `/departures/:id/` for tiers, stays, flights, prices, extras, inventory, staff, status, duplicate |
| bookings | `/bookings` and `/bookings/:id/…` for travellers, lines, status actions, documents; `/bookings/price-preview`; `/tickets` |
| rooming | `/departures/:id/rooming`, `/rooming-plans/…`, `/departures/:id/share-requests` |
| money | `/bookings/:id/schedule`, `/bookings/:id/account`, `/payments`, `/refunds`, `/cash-desks`, `/cash-sessions`, `/bank-accounts`, `/bank-deposits`, `/expenses`, `/invoices`, `/instruments` |
| finance | `/supplier-invoices`, `/supplier-payments`, `/fx-rates`, `/departures/:id/costs`, `/departures/:id/pnl`, `/suppliers/:id/statement` |
| commissions | `/partners`, `/commission-rules`, `/commission-entries`, `/commission-settlements`, `/bookings/:id/commissions` |
| visa | `/document-requirements`, `/departures/:id/documents`, `/travellers/:id/document-checks`, `/visa-cases`, `/departures/:id/visas`, `/passports`, `/departures/:id/manifest` |
| messages | `/whatsapp-messages/prepare`, `/whatsapp-messages/departure/:id`, `/whatsapp-messages` (history of a person, record of an opening) |
| pack | `/departures/:id/pack`, `/departures/:id/groups`, `/departures/:id/days`, `/departures/:id/packs`, `/packs/:id` (and its photos), the public `/public/departures/:key/contact` |
| buses | `/departures/:id/buses` (with `/fill`, `/:busId/passengers`, `/:busId/remove`, `/:busId/seats`), `/departures/:id/bus-lists`, `/bus-lists/:id` |
| field | `/departures/:id/field`, `/departures/:id/meetings` (with `/:meetingId/attendance`), `/departures/:id/handovers` (with `/:handoverId/cancel`), `/departures/:id/roll-calls`, `/roll-calls/:id` (with `/marks`, `/close`), `/departures/:id/permits` |
| quality | `/feedback-invitations`, `/feedback`, `/reviews`, `/incidents`, `/supplier-reviews`, and the public `/public/feedback/:token`, `/public/agencies/:slug/reviews` |
| dashboard | `/dashboard`, `/work-items`, `/search`, `/reports/…` |
| os-bridge (under `/os-api/v1`, only with `OS_BRIDGE_KEY`) | `/agencies`, `/plans`, `/subscriptions` for the shared back office |
| console (under `/console-api`) | `/auth/…` (core), `/agencies`, `/plans`, `/subscriptions`, `/admins`, `/audit-log`, `/stats` |

Each module documents its exact endpoints in `apps/server/src/modules/<name>/README.md` (method, address, permission, body, answer in one line each) so the screens can be built from it.

### The quick lock (core, both applications)

A session opened with the header `X-Voyage-Launch: new` is tied to its launch: the sign-in answers `launch_key`, every later request carries it in the same header, and the cookie alone gets 423 `session_locked` with `details.launch = true` (`core/launch.ts`, `packages/ui/src/lib/launch.ts`). `POST /auth/unlock` with the same header gives a new key.

A session can be locked: by its user (`POST /auth/lock`, body `{ reason: 'manual' | 'idle' }`) or by the server when the session was last seen longer ago than the agency's `idle_lock_minutes` plus 2 minutes (the back office: `CONSOLE_IDLE_LOCK_MINUTES`, 10). While it is locked, `authenticate()` refuses every request with **423 `session_locked`**; only `/auth/lock`, `/auth/unlock` and `/auth/logout` pass (`authenticate(req, { allowLocked: true })`). A module has nothing to do: the refusal happens before its handler. `POST /auth/unlock { password }` always checks the password, locked or not; a wrong one answers 400 `bad_credentials` with `details.tries_left`, the fifth ends the session (401 `session_ended`). `POST /auth/alive` says somebody is at the keyboard (the browser sends it at most once a minute); without it only real requests keep a session from the idle lock. The back office has the same three addresses under `/console-api/auth/`.

In the browser the lock is one hook and one component of the kit (`useSessionLock`, `LockScreen`, packages/ui/README.md), wired once per application (`core/auth.tsx` and `App.tsx` in apps/web, `core/session.tsx` and `core/AppFrame.tsx` in apps/console). When the session locks, the gate draws `LockScreen` instead of the router, so every page is unmounted, and the query cache is cleared: **a page must not keep customer data anywhere that outlives its components** (a module-level variable, `localStorage`, `sessionStorage`), or the lock no longer hides it. Public pages (`publicRoutes`) are outside the lock.

## 5. The browser apps

React 19, Vite 7, React Router 7 (`react-router-dom`), TanStack Query 5, TypeScript strict. No CSS framework: plain CSS with the design tokens, components from `@voyage/ui`.

### A web module

`apps/web/src/modules/<name>/index.tsx` default-exports `defineModule({...})`; the shell discovers modules with `import.meta.glob`. A module edits only its folder.

```tsx
import { defineModule } from '../../core/module';
import { HotelsPage } from './HotelsPage';

export default defineModule({
  id: 'catalogue',
  nav: [{ to: '/hotels', label: 'catalogue.nav.hotels', icon: 'hotel', permission: 'catalogue.read', group: 'catalogue', order: 20 }],
  routes: [{ path: 'hotels', element: <HotelsPage /> }],
  i18n: { fr: { 'catalogue.nav.hotels': 'Hôtels' }, ar: { 'catalogue.nav.hotels': 'الفنادق' }, en: { 'catalogue.nav.hotels': 'Hotels' } },
});
```

- Data: `api.get/post/patch/put/del` from `core/api` (adds the header, throws `ApiError` with `code`, `message`, `details`), wrapped in TanStack Query hooks. After a mutation, invalidate the queries it changes.
- Permissions: `const { can } = useAuth()`; hide what the user may not do (the server still refuses).
- Text: `const { t } = useI18n()`; every visible string goes through `t('module.key')`. French is the source language; Arabic and English are provided for every key (Arabic flips the layout to right-to-left through `dir` on `<html>`; use logical CSS properties: `margin-inline-start`, `padding-inline`, `inset-inline-end`, `text-align: start`).
- Amounts: `<Money minor={…} currency="MAD" />`; dates: `<DateText value="2027-02-10" />`.
- Errors: show `ApiError.message`, or a translated text for known `code`s. Never fail silently.
- Printing (receipt, contract, rooming list, manifest): a route under `/print/…` rendered without the shell, with print CSS; the page calls `window.print()` from a visible button.
- Pages without sign-in (a traveller's review form, an agency's public reviews): `publicRoutes: [{ path: 'avis/:token', element: <FeedbackFormPage /> }]` in `defineModule`. They are drawn before the session is known, in `BareLayout`, and call only `/api/public/…` addresses. The first word of the path is lower-case letters, digits and hyphens, and is none of the words the application keeps for itself (`sign-in`, `print`, `api`, `console-api`, `assets`, `profile`, `change-password`); `core/public.ts` leaves any other path out and says so in the browser's console, so a public page can never take the place of a signed-in one (`apps/web/test/shell.test.tsx` checks it). A screen test's stand-in for `core/registry` carries `publicRoutes: []` and `isPublicAddress: () => false`.

The exact component list and props are in `packages/ui/README.md`.

### Design direction

BrandHub's identity (white ground, near-black ink, BrandHub blue) with the working-app system already used for HRI (Alexandria type for Arabic and Latin, colours that carry meaning, large touch targets).

| token | value | use |
|---|---|---|
| `--bv-blue` | `#2421C8` | brand, primary action, header |
| `--bv-blue-dark` | `#1C19BE` | pressed / header shade |
| `--bv-blue-soft` | `#EEF0FF` | selected rows, soft panels |
| `--bv-ink` | `#0B0B0B` | text |
| `--bv-ink-2` | `#3D4148` | secondary text |
| `--bv-muted` | `#6B7280` | hints |
| `--bv-ground` | `#F5F6FB` | page background |
| `--bv-card` | `#FFFFFF` | surfaces |
| `--bv-line` | `#E2E5F0` | 1px borders |
| `--bv-ok` | `#0F6B4F` (tint `#E3F1EB`, text `#0A4E39`) | paid, confirmed, verified |
| `--bv-warn` | `#F2B233` (tint `#FFF3D6`, text `#5C3D00`) | balance due, option, pending |
| `--bv-danger` | `#C4372B` (tint `#FCE9E6`, text `#7A1F17`) | overdue, blocked, bounced, cancelled |
| `--bv-paper` | `#7A3E9D` (tint `#F3E8FA`, text `#4A1F66`) | cheques and LCN |
| `--bv-supplier` | `#B5532A` (tint `#FBEADF`, text `#6E2F14`) | suppliers, costs |

Rules: a colour never speaks alone (every status pill carries its word) · one main action per screen · amounts in tabular figures, right-aligned in tables (`1 250,00 DH`) · cards with 14px radius and a 1px line, controls 10px, pills fully round · touch targets at least 44px · works from 360px wide; tables become stacked cards on narrow screens · visible keyboard focus.
