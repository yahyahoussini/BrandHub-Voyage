# Screens: rules common to every screen brief

You build screen modules of the agencies' application (apps/web). Read first, in this order:
1. docs/build/briefs/WORKER-RULES.md (binding). Where it says "server module" read "screen module"; rule 10 for you = a short README.md in each module folder (what each page does, which endpoints it calls).
2. /home/user/brandhub-voyage/apps/web/README.md — how a module plugs in (defineModule, routes, nav, i18n, api, auth, guards). Follow it exactly.
3. /home/user/brandhub-voyage/packages/ui/README.md — the kit. Build screens from it only.
4. docs/ENGINEERING.md sections on the web contract and the design tokens.
5. For every endpoint you call: the server module's README.md AND its source under apps/server/src/modules/<name>/ (the handler decides the exact field names and shapes; the README is a summary). Type your data layer from what the handler really answers. Never invent an endpoint or a field: if the server lacks something you need, leave that feature out and list it under "Not built".

## Your files
Only apps/web/src/modules/<your module ids>/ and apps/web/test/<your module id>*.test.tsx. Nothing in apps/web/src/core, packages/ui, apps/server. If the kit lacks a component, build it inside your module folder (prefix CSS classes with the module id, use --bv-* tokens and logical properties).

## Standard (production, not a demo)
- Every page: loading, empty, error and forbidden states; works from 360px wide to desktop; keyboard reachable; right-to-left in Arabic.
- Three languages complete (fr source, ar, en) through the module dictionary; reuse the kit's common.* words and enumKey labels first. Write real Arabic, not transliteration. Every rule code your endpoints can answer gets its sentence as `error.<code>` in the three languages.
- Rights: hide what `can()` forbids; a route carries its `permission`.
- Lists: search, the filters the endpoint offers, pagination, totals where the endpoint gives them. Forms: validate before sending, show the server's field errors under the fields, disable the main button while saving, confirm anything that cannot be undone (ConfirmDialog), toast on success.
- Money: integers in minor units, <Money> and <MoneyInput>, the currency always shown. Dates 'YYYY-MM-DD', <DateText>, <DateInput>.
- One main action per screen. A colour never carries meaning alone: a label or an icon goes with it.
- POSTs that must not happen twice (payment, booking, document) send an idempotency key created once per form.
- No placeholder pages, no "coming soon", no dead buttons, no console.log.

## Addresses already agreed (link to them, do not build another module's page)
| Module | Addresses |
|---|---|
| settings | /settings, /settings/branches, /settings/users, /settings/roles, /settings/journal |
| crm | /customers, /customers/new, /customers/:id, /organisations, /organisations/:id, /leads, /leads/:id |
| catalogue | /suppliers, /suppliers/:id, /hotels, /services, /contracts |
| departures | /departures, /departures/new, /departures/:id (tabs by ?tab=) |
| bookings | /bookings, /bookings/new (accepts ?departure_id= ?person_id= ?lead_id=), /bookings/:id; print /print/booking-documents/:id |
| money | /payments, /payments/new?booking_id=, /cheques, /deposits, /refunds, /cash, /expenses, /invoices; print /print/receipts/:id and /print/invoices/:id |
| rooming | /rooming/:departureId; print /print/rooming/:planId |
| visa | /visa, /visa/:departureId |
| finance | /finance/payables, /finance/costs, /finance/fx, /finance/pnl |
| commissions | /commissions |
| quality | /quality/feedback, /quality/incidents, /quality/supplier-reviews |
| dashboard | / (home), /todo |
A link to a page of a module that is not there yet is fine: the shell shows its not-found page until it lands. You may call any module's API (read its README), but never import another module's code.

## Checks you must run (from /home/user/brandhub-voyage)
- npm run typecheck -w @voyage/web      (errors in other modules' folders are not yours)
- npx vitest run --root apps/web test/<your module id>
- npm run build -w @voyage/web          (at the end; if it fails only because of another module's half-written file, say so)
Tests: jsdom, @testing-library/react and @testing-library/user-event are installed. Put `// @vitest-environment jsdom` at the top of your test files, render your pages inside the providers the shell uses (see apps/web/test/shell.test.tsx for how a session and modules are faked; build a small helper in your own test file), answer `fetch` with responses shaped exactly like the server's, and test real behaviour: the list shows rows, the form refuses bad input, the right request body goes out, a server rule error is shown in words, a user without the right does not see the button. At least one test per page.

Work can be cut off at any moment: finish one page completely (code, texts in three languages, test) before the next, most used page first, and keep the type check clean for your files at each step.

## Report (under 350 words)
Pages built (address → what it does), exact last lines of your checks, "Not built", endpoints or fields you found missing or wrong on the server, kit problems.
