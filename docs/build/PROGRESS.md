# BrandHub Voyage: build progress

Last updated: 2026-12-14 14:20 UTC. Overall: about 93% (my own estimate: what is left is the parts of step 6 that need no outside account, and what cannot be checked on the build machine: a real server, and the agencies' screens in a real browser). The eight features the owner added on 2026-12-13 (next steps 7 to 14) are not counted in this figure: none of them is started.

## Steps

| # | Step | State |
|---|------|-------|
| 1 | Read the owner's specification, research how Moroccan agencies work, challenge the concept | Done (docs/build/SCHEMA-AND-DECISIONS.md) |
| 2 | Schema: 75 tables in 10 areas, each agency walled off by row-level security | Done (db/migrations) |
| 3 | Server core: agencies, branches, users, roles, sign-in, audit journal | Done, tested |
| 4 | Server modules: settings, files, crm, catalogue, departures, bookings, rooming, money, finance, commissions, visa, quality, dashboard, console API, demo data | Done: 594 tests in 55 files pass together (2026-12-14 14:20 UTC) |
| 5 | Shared UI kit (packages/ui) and web shell | Done, tested |
| 6 | Agencies' screens (apps/web): every module above has its pages | Done: 253 tests in 16 files pass together, typecheck clean, build made (2026-12-14 13:41 UTC). Never yet seen in a real browser. |
| 7 | Back office app (apps/console) for voyage.brandhubos.cloud | Done: 48 tests pass; checked in a real browser against the real server on 2026-12-13 19:50 UTC (first admin set-up, authenticator, every page, plan, agency creation with the owner's one-time password, owner password reset, trial to active, suspend, close, second admin with forced password change, journal, overview): no refused request, no page error. |
| 8 | End-to-end tests (apps/e2e, jsdom against the real server) | Done: 32 pass, none left as to-do (2026-12-14 14:05 UTC). The six journeys: customer, supplier and hotel, departure with its price grid, sale up to the file of the quote, cash payment with the "desk is open" message. |
| 9 | Hosting package (deploy/, scripts/make-release.mjs, docs/HOSTING.md) | Rechecked on 2026-12-14 by a full rehearsal from the release zip on the build machine: database user of step 5.3 made as the postgres superuser, `npm install --omit=dev` (66 packages, lock file unchanged), the program run as the user `voyage`, nginx 1.24 and Caddy 2.6.2 (Ubuntu's packages) with the shipped files and test certificates, every check of step 13, steps 10 to 12, backup, restore drill, real restore, and the update of step 15. All worked; one defect found and fixed (nginx files, see the decisions). Never run: a real server, DNS, firewall, real certificates, systemd starting the units (the files were only read by `systemd-analyze`), `docker build` and `docker compose up` (only `docker compose config`). docs/HOSTING.md says the same in its first two tables. |
| 10 | Final docs: README.md, docs/SCHEMA.md, docs/DECISIONS.md | Done 2026-12-14 14:20 UTC. README.md: what it is, where the build stands, how to run it (every command in it was run on the build machine on 2026-12-14: migrate, dev:server, seed:demo, dev:web, dev:console, create-admin), how to check it, how to host it. docs/SCHEMA.md: the 75 tables and 4 views, written by `npm run schema-doc` from a migrated database; a server test fails while the file and the database disagree. docs/DECISIONS.md: the 18 decisions taken before the build and every decision of the list below, by subject, each with its reason and how to overrule it. |

## Next steps (in order)

1. ~~Check the back office app against the real server.~~ Done 2026-12-13 (step 7 above).
2. ~~Fix the core defects listed below, with tests.~~ Done 2026-12-13 (see the "Fixed on" lists). Sending e-mail needs a mail account the owner sets up, so it moved to step 6.
3. ~~Fill the server gaps the screens reported (below), then let the screens use them.~~ Done 2026-12-14 (see "Server gaps the screens reported").
4. ~~Recheck the hosting package yourself; make the release zip (`npm run release`); keep docs/HOSTING.md exact.~~ Done 2026-12-14 (step 9 above). The zip is made by `npm run release` from the commit that is checked out; it is not kept in the repository (`release/` is ignored).
5. ~~Write README.md (what it is, how to run, how to host), docs/SCHEMA.md and docs/DECISIONS.md (from docs/build/SCHEMA-AND-DECISIONS.md plus the decisions below).~~ Done 2026-12-14 (step 10 above). From now on: after a migration, run `npm run schema-doc` and commit docs/SCHEMA.md with it (a new table needs its one-line purpose in apps/server/src/tools/schema-doc.ts first); when a step is finished, copy its new decisions from the list below into docs/DECISIONS.md.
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

None open.

Fixed on 2026-12-14:
- docs/HOSTING.md, step 12: the sentence about the last line of `seed-demo` was inexact. That line says the four other demonstration accounts also got a one-time password, which is not shown, and that the owner resets them in Paramètres > Utilisateurs.
- This file: two times written at the 14:07 UTC push were ahead of the clock ("14:20" in the first line, "14:15" on the end-to-end row). The run they describe ended at about 14:05 UTC.
- The 3 `it.todo` lines of apps/e2e/test/journey.e2e.test.tsx are now journeys that pass: a supplier and a hotel are created through their screens; the sale lands on the file of its quote and the file is read again after a reload; the cash desk says "… est ouverte : vous pouvez encaisser." when it opens.
- The two nginx files of the hosting package made `nginx -t` fail on a server whose IPv6 is switched off (`listen [::]:80`: "Address family not supported by protocol"). They now listen on IPv4 only.
- docs/HOSTING.md was out of date in four places: 24 migrations instead of 26 and one job instead of two in the log example of step 8; step 10 said the program does not insist that a command-line administrator change the password and link an authenticator (it does, both); step 12 said `tail -n 6` (one request line still showed; `tail -n 5` keeps exactly the end).

The ones found while building were fixed on 2026-12-13, as listed below.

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

None open. The seven reported were filled on 2026-12-14, server and screens, each with server tests, screen tests and, for the first five, a journey against the real server (apps/e2e/test/followup.e2e.test.tsx):
- To-do for a colleague: `GET /users/directory` (any signed-in user: the agency's active people, id, name, branch) feeds "Confier à un collègue…" in an item's actions and the "Assignée à" list of a new task (the author by default, a colleague, or nobody).
- Customer balances: `GET /customer-balances` (`payments.read` or `reports.read`; search, late files only, paging; a line per file with its balance by age; sums per currency) and the page `/balances`, "Soldes clients" in the money navigation. The home figures "Reste dû" and "Échéances en retard" lead to it (`/balances`, `/balances?late_only=1`), each line to its file and to the till.
- Visa progress: `GET /visa-progress` (`visa.read`; one answer for every departure being prepared: requests by stage, confirmed travellers without a request, days to the visa deadline on the agency's day, the Umrah chain; search, kind, paging). The "Par départ" tab of `/visa` reads only that.
- Commission totals: `GET /commission-entries/due` adds up what is to be settled per beneficiary and currency on the server, searched and paged; a statement can be drawn up for a beneficiary and a currency without listing line ids. A branch-limited user settles only the commissions and deductions of files in their branches.
- Reviews and ranking: `GET /reviews/:id` opens one review by link (`/quality/feedback?tab=reviews&review_id=`), which the to-do list uses; the supplier ranking is searched (accents and case do not count), counted and paged by the server, with its summary figures and the watch mark (`watch_below`). An incident line of the to-do list opens that incident (`/quality/incidents?id=`).
- Incident time: day and time are read and written on the agency's clock (the session profile gives `agency.timezone`), whatever the device says.
- Users and journal: `PATCH /users/:id` takes `email` (`users.manage`; refused for somebody who outranks the caller; password and sessions stay). Journal entries carry `action_label` in French, Arabic and English from the server (modules/settings/audit-labels.ts), and the journal filters by one action.

## Decisions made during the build

- 2026-12-14: docs/SCHEMA.md is written by a command (`npm run schema-doc`) from a migrated database, not by hand. Only the one-line purpose of each table is hand-written (in apps/server/src/tools/schema-doc.ts), and the command stops on a table that has none. A hand-written description of 75 tables would be out of date at the first migration; this way the file says what the schema is, and apps/server/test/schema-doc.test.ts fails while the two disagree. To overrule: delete that test and edit the file by hand.
- 2026-12-14: docs/DECISIONS.md repeats the decisions of this list and of docs/build/SCHEMA-AND-DECISIONS.md by subject. This list stays the place where a decision is written first, in the same push as the work (CLAUDE.md asks for that); DECISIONS.md is brought up to date when a step is finished. Where a decision of this list gave no reason, DECISIONS.md gives the one the code and the tests show.
- 2026-12-14: the README gives no percent of its own and sends the reader to this file, so the two cannot disagree.
- 2026-12-14: the nginx files of the hosting package listen on IPv4 only. The hosting steps tell the owner to add no AAAA (IPv6) record, because the rule that keeps the back office private compares IPv4 addresses, so nobody arrives over IPv6; and a `listen [::]` line stops nginx from starting on a server whose IPv6 is switched off. An owner who wants IPv6 later adds the two `listen [::]` lines and an IPv6 entry to the allow rule together.
- 2026-12-14: the hosting rehearsal used Ubuntu's own nginx and Caddy packages on the build machine, with test certificates made on the spot. docs/HOSTING.md keeps installing Caddy from its own repository (a newer version) and says in its "not tried" table that those lines were not run.
- 2026-12-14: the journey "open the file of the quote" is the end of the sale journey, not a journey of its own: the file a person lands on is the one the sale just made, and a second sale only to open it would test the same screens twice.
- 2026-12-14: what customers owe has its own endpoint and page (`/customer-balances`, `/balances`), read with `payments.read` or `reports.read`. It is the same reading as the balances report (total less collected plus refunded, on confirmed, completed and cancelled files that still owe), so the page, the report and the home figures cannot disagree. Sums are per currency and never added across currencies.
- 2026-12-14: any signed-in user may read the names of the agency's active people (`/users/directory`: id, name, branch, nothing else), because handing a task to a colleague needs them. E-mail, role and phone stay behind `users.read`.
- 2026-12-14: a to-do item is handed to one person at a time; handing it over replaces the person who had it and writes `work_item.assigned` in the journal. A person who no longer has access is refused by the server (`assignee_inactive`).
- 2026-12-14: visa progress belongs to the visa module and asks for `visa.read` only, so a person who follows visas needs no right on departures to see the "Par départ" tab.
- 2026-12-14: the days left before a visa deadline and the day and time of an incident are counted on the agency's clock (its time zone), never on the device's.
- 2026-12-14: changing a user's e-mail keeps their password and their open sessions: it is a correction of the sign-in name, not a reset. To force a new sign-in, reset the password.
- 2026-12-14: the journal's action names are written by the server in the three languages; the screens no longer guess a name from the action code. An action with no label yet shows its area's name.
- 2026-12-14: `package-lock.json` now lists the end-to-end workspace (apps/e2e), so `npm ci` installs from the lock file. It did not before: the workspace had been added without refreshing the lock.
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
