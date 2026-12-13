# Brief 10 — browser foundation: the shared UI kit and the agencies' app shell

Own: packages/ui/** and apps/web/** (their package.json files exist with every dependency already installed: do not add or change dependencies).
Do not touch apps/console (built later on top of your kit) or anything under apps/server.
Read first: docs/ENGINEERING.md section 5 (module contract, design direction and tokens), packages/shared/src/*.ts, apps/server/src/core/auth-routes.ts
and core/http.ts (the API's shapes: /api/auth/login, /auth/logout, /auth/me, /auth/change-password, PATCH /auth/me; errors { error: { code, message,
details } }; lists { items, total }; mutating requests need the header X-Requested-With: VoyageApp), apps/server/src/core/static.ts (how the build is served:
SPA fallback, /assets/ cached forever).

Stack: React 19, TypeScript strict, Vite 7 (@vitejs/plugin-react 5), react-router-dom 7, @tanstack/react-query 5, lucide-react for icons,
@fontsource-variable/alexandria for the typeface. Plain CSS with custom properties; no CSS framework, no CSS-in-JS.
There is no browser on this machine: you cannot look at the result, so write careful, conventional CSS and prove correctness by type check and build:
`npm run typecheck -w @voyage/ui`, `npm run typecheck -w @voyage/web`, `npm run build -w @voyage/web` (from the repository root) must all pass.

## packages/ui (source-only TypeScript package, imported as @voyage/ui; main is src/index.ts; add its tsconfig.json)
- styles: tokens.css (the tokens table of ENGINEERING.md as custom properties, plus spacing, radius, shadow, z-index scales), base.css (reset, type
  scale on the Alexandria family with a system fallback, tabular numerals utility, focus-visible ring, print rules), components.css (or one CSS file
  per component). Logical properties everywhere (margin-inline, padding-inline, inset-inline, text-align: start) so Arabic right-to-left works by
  setting dir on <html>. Works from 360 px wide. Touch targets ≥ 44 px. Respect prefers-reduced-motion.
- Components (typed props, accessible: labels tied to inputs, aria attributes, keyboard support, visible focus):
  Button (variant primary | secondary | ghost | danger; size; loading; leading icon), IconButton, Input, Textarea, Select, Checkbox, Switch, Segmented
  (small set of exclusive choices), Field (label, hint, error, required) and FormGrid, DateInput (native date, value 'YYYY-MM-DD'), MoneyInput (value in
  integer minor units; shows and parses "1 250,00"), SearchInput (debounced), AsyncSelect (search-as-you-type picker: load(q) → options, value,
  onChange, renderOption, clearable; keyboard navigation; used everywhere to pick a person, a departure, a supplier), Card, Section, PageHeader (title,
  subtitle, back link, actions), Tabs, Badge, StatusPill (tone ok | warn | danger | info | paper | supplier | neutral; always with its word), Table
  (column definitions, row click, loading and empty states, right-aligned numeric columns, turns into stacked cards under 720 px), Pagination, Modal
  (focus trap, Escape, sizes), Drawer, ConfirmDialog with a promise-based useConfirm(), Toasts with useToast(), EmptyState, Spinner, Skeleton, KpiTile,
  Alert (tones), DescriptionList (label/value pairs), Menu (actions dropdown), Stepper (wizard steps), FileButton (pick a file and hand it to a callback),
  Money (formatMoney from @voyage/shared, tabular), DateText (dates and date-times through Intl in the current language; Arabic keeps Western digits:
  use the nu-latn numbering), Icon (a curated name → lucide component map so modules can name icons as strings), ErrorBoundary, QueryState (renders
  loading / error with retry / empty / children for a TanStack query), PrintPage (A4 layout with an agency header block and footer, hidden chrome,
  page-break helpers).
- i18n engine: I18nProvider, useI18n() → { t(key, vars?), lang, dir, setLang }, dictionaries merged from several sources ({ fr, ar, en } maps), `{name}`
  interpolation, falls back to French then to the key, sets <html lang dir>. A common dictionary for words every screen needs (save, cancel, search,
  confirm, yes/no, loading, statuses of bookings/payments/visas from @voyage/shared enums, payment methods, pax types, occupancy labels…) in the three
  languages, written with care: proper Moroccan business French, Modern Standard Arabic as used on Moroccan documents, plain English.
- api: createApi({ prefix, baseUrl?, fetch? }) → { get, post, patch, put, del, upload(path, file), download(path) } returning parsed JSON, sending
  credentials and the X-Requested-With header on every non-GET, optional idempotencyKey on post, throwing ApiError { status, code, message, details }.
  baseUrl and fetch are injectable so the client can be driven from tests outside a browser. A tiny onUnauthorized hook.
- packages/ui/README.md: every export with its props in a compact table and a three-line example. Other engineers will build all screens from it alone.

## apps/web (the agencies' application; served at / by the server; dev server proxies /api to http://127.0.0.1:8080)
- vite.config.ts (aliases to the sources of @voyage/ui and @voyage/shared, build to dist, chunking that keeps vendor code apart), tsconfig.json,
  index.html, src/main.tsx, src/styles.
- core/api.ts (the '/api' instance), core/auth.tsx (AuthProvider: loads /auth/me, signIn, signOut, can(permission), user, agency, settings, branches;
  a 401 anywhere returns to the sign-in page keeping the wanted address; forced password change when user.must_change_password; a clear screen for
  agency_suspended / agency_closed), core/i18n (provider wiring: language from the user's profile, changed through PATCH /auth/me and remembered locally),
  core/module.ts (defineModule + types exactly as in ENGINEERING.md: id, nav items { to, label, icon, permission, group, order }, routes, optional
  printRoutes rendered outside the shell under /print/, optional `home: true` on a module that provides the page at '/', i18n dictionaries) and module
  discovery with import.meta.glob('../modules/*/index.tsx', { eager: true }) — an empty modules folder must still build.
- core/AppShell.tsx: BrandHub blue top header (agency name, brand mark as inline SVG text "BrandHub Voyage"), primary navigation built from the modules'
  nav items the user may see, grouped (groups: home, sales, operations, money, catalogue, quality, admin — labels in the three languages), collapsing to
  a drawer under 960 px; user menu (profile, language, change password, sign out); breadcrumb-free, one PageHeader per page; content area max width
  1280 px; a route-level ErrorBoundary; NotFound and Forbidden pages; a guarded route helper <RequirePermission permission="…">.
- Pages owned by the core: SignIn (email, password, show the API's message on failure incl. too many attempts), ChangePassword, Profile (name, phone,
  language), and a default Home shown only when no module declares `home` (welcome + the sections the user can open).
- Installable: public/manifest.webmanifest (name BrandHub Voyage, theme colour the brand blue, SVG icons), a small hand-written service worker that
  caches only the hashed static assets and never /api, registered in production builds only.
- apps/web/README.md: how a module plugs in, with one complete example module of two screens (list + form) using the kit, TanStack Query and i18n —
  keep the example in the README only, do not ship a demo module.

Report also: the exact output of the three commands, the size of the built assets, and anything in ENGINEERING.md section 5 you had to interpret.
