# BrandHub Voyage: build progress

Last updated: 2026-12-13 20:20 UTC. Overall: about 87% (my own estimate: what is left is checking, fixing and hosting, not new modules).

## Steps

| # | Step | State |
|---|------|-------|
| 1 | Read the owner's specification, research how Moroccan agencies work, challenge the concept | Done (docs/build/SCHEMA-AND-DECISIONS.md) |
| 2 | Schema: 75 tables in 10 areas, each agency walled off by row-level security | Done (db/migrations) |
| 3 | Server core: agencies, branches, users, roles, sign-in, audit journal | Done, tested |
| 4 | Server modules: settings, files, crm, catalogue, departures, bookings, rooming, money, finance, commissions, visa, quality, dashboard, console API, demo data | Done: 573 tests in 51 files pass together (2026-12-13 20:13 UTC) |
| 5 | Shared UI kit (packages/ui) and web shell | Done, tested |
| 6 | Agencies' screens (apps/web): every module above has its pages | Done: 231 tests in 16 files pass together, typecheck clean (2026-12-13 20:12 UTC); build last checked 16:40 UTC. Never yet seen in a real browser. |
| 7 | Back office app (apps/console) for voyage.brandhubos.cloud | Done: 48 tests pass; checked in a real browser against the real server on 2026-12-13 19:50 UTC (first admin set-up, authenticator, every page, plan, agency creation with the owner's one-time password, owner password reset, trial to active, suspend, close, second admin with forced password change, journal, overview): no refused request, no page error. |
| 8 | End-to-end tests (apps/e2e, jsdom against the real server) | Done: 26 pass, 3 todo (2026-12-13 17:00 UTC) |
| 9 | Hosting package (deploy/, scripts/make-release.mjs, docs/HOSTING.md) | Written and tried on the build machine by its author; not rechecked. npm install --omit=dev, nginx, caddy, docker build and systemd never actually run. |
| 10 | Final docs: README.md, docs/SCHEMA.md, docs/DECISIONS.md | Not written yet (ENGINEERING.md mentions them) |

## Next steps (in order)

1. ~~Check the back office app against the real server.~~ Done 2026-12-13 (step 7 above).
2. ~~Fix the core defects listed below, with tests.~~ Done 2026-12-13 (see the "Fixed on" lists). Sending e-mail needs a mail account the owner sets up, so it moved to step 6.
3. Fill the server gaps the screens reported (below), then let the screens use them.
4. Recheck the hosting package yourself; make the release zip (`npm run release`); keep docs/HOSTING.md exact.
5. Write README.md (what it is, how to run, how to host), docs/SCHEMA.md and docs/DECISIONS.md (from docs/build/SCHEMA-AND-DECISIONS.md plus the decisions below).
6. Not yet built at all: plan and seat limits per agency subscription, online card payment, e-mail sending (no mail setting yet: one-time passwords are shown once on screen and handed over by the admin), WhatsApp/SMS sending, Nusuk and GDS links, the public review page `/avis/<token>`. Each needs an outside account the owner must set up; build the parts that do not need one.
Steps 7 to 14 are in the order the owner chose on 2026-12-13: what agencies feel on day one first, the offline app last.

7. Excel import of customers, travellers and a departure's list. Brief: docs/build/briefs/26-field-and-paperwork.md, part G.
8. Passports and photos (passport strip reading from a photo on the device, photo to the white-background format, storage place, group hand-over slip). Brief 26, part B.
9. WhatsApp buttons (prepared messages, no outside account). Brief 26, part F.
10. Pilgrim pack printing (badges, luggage tags, day-by-day booklet). Brief 26, part A.
11. Visa papers (e-visa PDF per case and group printing, Nusuk-ready file, vaccination rules, insurance certificate, visa centre appointment). Brief 26, part C.
12. Buses and seats (buses per stay, seat lists, printed bus lists). Brief 26, part D.
13. Departure day and the guide on the phone (meeting and attendance, airport and bus roll call, Nusuk permit slots). Brief 26, part E.
14. Offline installable app. Brief: docs/build/briefs/25-offline-app.md.

## Known defects (reported while building; check each before fixing)

None open. The ones found while building were fixed on 2026-12-13, as listed below.

Fixed on 2026-12-13 (20:20 UTC), screens and test set-up, with tests:
- Cash desk: opening a session now always says so ("Caisse … est ouverte : vous pouvez encaisser.") and shows the open session. The message was attached to the form, which closes as soon as the session exists, so it could be lost.
- One wording per error code: a code several modules share (conflict, user_inactive, supplier_archived, bad_dates, possible_duplicate, passport_incomplete, traveller_cancelled, departure_locked, currency_mismatch, no_open_session, session_closed, not_enough_cash, bank_account_inactive, file errors) is now worded once in the shared kit (packages/ui/src/i18n/common.ts), and the modules' differing copies are gone. apps/web/test/dictionaries.test.ts loads the app as the browser does and fails if any key has two wordings, or if a module folder is not loaded.
- AGENCY_HOST is now used: the back office shows "Sign-in address: https://<agency host>/" beside the owner's one-time password, when an agency is made and when the owner's password is reset.
- Server test set-up: dropping the test database waits and retries (up to 30 s) when another connection, such as autovacuum, is still inside.

Fixed on 2026-12-13 (20:15 UTC), with tests in apps/server/test/hardening.test.ts:
- TRUST_PROXY now means a number of proxies (1 = the web server on the same machine), never "trust anyone"; the host check reads only the last forwarded host name.
- Back office: every administrator must have an authenticator before working (first setup, command line and resets included); command-line administrators get a one-time password that must be replaced; /auth/me tells both; the same password is refused; changing it clears the temporary one and ends the other sessions; an unknown e-mail is checked against a decoy hash, so it answers in the same time as a wrong password.
- Agencies: a user on a temporary password is held by the server (403 password_change_required) on every endpoint but changing the password and their language; the same password is refused.
- Answers that carry a one-time password are never stored for Idempotency-Key replays; a replay is told the password is not kept.
- Database: a connection that dies during a transaction is destroyed, and its error no longer stops the whole process.

Fixed on 2026-12-13 (20:40 UTC), rooming:
- The automatic proposal's notes (why a room was made, why someone was left out) are written in the language of the person who asks for it: French, Arabic or English (modules/rooming/engine-texts.ts).
- A man and a woman share a room only if they are spouses or mahram of each other (see the rooming module's README). Before, any chain of recorded links counted, so a brother-in-law and a sister-in-law, or cousins, could be put together without a warning.

Fixed on 2026-12-13 (20:05 UTC), bookings and money, with tests:
- A file made from a lead (lead_id) wins the lead, links the file and the customer to it and writes lead.won in the journal; a second file for the same lead leaves the first link alone.
- A file is completed only once no line still waits for its supplier (rule `lines_pending`, with the waiting line ids): confirm or cancel each line first.
- A departure sold in one tier needs no tier_id, in the price preview or when the file is made.
- Money is taken only on confirmed files (and on cancelled ones for their fee): an option is refused with `booking_not_payable`, like a quote, and the file screen offers no receipt on it.
- A seat on a departure no longer shows the whole sale as its margin: its package line and the file's total margin are unknown (`margin_source: departure`), because the seat costs what the departure costs; the departure's P&L and the margin commissions already share that cost per traveller.
- The departure's money now counts cancelled files that keep a fee or still hold money (migration 0190): `sold_minor` adds their fee, `paid_minor` their money, and the new `to_refund_minor` (shown under the balance on the departure's overview) and `bookings_cancelled` say what is owed back.

## Server gaps the screens reported

- No user list for non-admins, so a to-do can only be assigned to "me" or nobody.
- No balances page; "still owed" and "overdue" link to /bookings?with_balance=1.
- No endpoint for visa progress across departures (the /visa page asks once per departure).
- No commission totals by beneficiary (the screen groups at most 500 lines in the browser).
- Reviews have no GET /reviews/:id; the supplier ranking has no paging or search.
- Incident time is sent from the device clock, not the agency's time zone.
- Users: changing a user's e-mail is not offered. Journal actions have no readable labels.

## Decisions made during the build

- 2026-12-13: no money on an option. An option holds seats for free and for a short time; an advance means the customer has decided, so the file is confirmed first, which writes the payment plan the money lands on. This also keeps a paid file from lapsing back into a quote when its option runs out. To overrule: allow options in money/payments.ts and decide what an expiring paid option does.
- 2026-12-13: a lead linked at creation is won even if it was marked lost: the customer came back and bought.
- 2026-12-13: the screen modules stay loaded all at once (core/registry.ts), not one by one on demand. A page that fails while drawing shows its own error page and the rest of the app works (the route's error page); a module that fails while loading is caught before release by the typecheck and the tests, which load every module. Loading on demand would make the first visit to each page slower, which matters on agency connections. To overrule: switch registry.ts to lazy imports.
- 2026-12-13: mixed rooms follow the mahram rule read directly from the person records (spouse, parent, child, grandparent, grandchild, sibling, a relation recorded as mahram, and a spouse's parent or a child's spouse). Uncles, aunts, nieces and nephews have no relation type of their own: record them as `mahram`.

- 2026-12-13: every back-office administrator works with an authenticator app; an account without one can only link one. A stolen password alone never opens the back office.
- 2026-12-13: the demo seed lifts the "change your password" hold while it fills the agency through the API as each person, then puts it back on every demo account, so the printed one-time passwords still have to be replaced at first sign-in.

- The design and scope decisions taken before the build are in docs/build/SCHEMA-AND-DECISIONS.md, "Decisions I made for you".
- Screens are tested with jsdom and Testing Library, and end-to-end tests run the real server through Fastify's inject, because a real browser (Playwright) could not be installed on the build machine.
- An `error.<code>` wording lives in one place only: the module that owns the code, or the shared kit when several modules' rules use it. A module that needs a more precise sentence uses its own key (e.g. `visa.rule.*`, `commissions.rule_text.*`, `catalogue.rule.bad_dates`). apps/web/test/dictionaries.test.ts enforces it.
- A new agency has no exchange rate: GET /fx-rates/latest answers 404 by contract and the screen says "no rate"; the navigation e2e test allows that one answer.
- Commissions screen includes partner management (create, edit, archive), since partner rules need partners and no other page made them.
