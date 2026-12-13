# BrandHub Voyage: build progress

Last updated: 2026-12-13 20:10 UTC. Overall: about 86% (my own estimate: what is left is checking, fixing and hosting, not new modules).

## Steps

| # | Step | State |
|---|------|-------|
| 1 | Read the owner's specification, research how Moroccan agencies work, challenge the concept | Done (docs/build/SCHEMA-AND-DECISIONS.md) |
| 2 | Schema: 75 tables in 10 areas, each agency walled off by row-level security | Done (db/migrations) |
| 3 | Server core: agencies, branches, users, roles, sign-in, audit journal | Done, tested |
| 4 | Server modules: settings, files, crm, catalogue, departures, bookings, rooming, money, finance, commissions, visa, quality, dashboard, console API, demo data | Done: 572 tests in 51 files pass together (2026-12-13 20:05 UTC) |
| 5 | Shared UI kit (packages/ui) and web shell | Done, tested |
| 6 | Agencies' screens (apps/web): every module above has its pages | Done: 230 tests in 15 files pass together, typecheck clean, build passes (2026-12-13 16:40 UTC). Never yet seen in a real browser. |
| 7 | Back office app (apps/console) for voyage.brandhubos.cloud | Done: 48 tests pass; checked in a real browser against the real server on 2026-12-13 19:50 UTC (first admin set-up, authenticator, every page, plan, agency creation with the owner's one-time password, owner password reset, trial to active, suspend, close, second admin with forced password change, journal, overview): no refused request, no page error. |
| 8 | End-to-end tests (apps/e2e, jsdom against the real server) | Done: 26 pass, 3 todo (2026-12-13 17:00 UTC) |
| 9 | Hosting package (deploy/, scripts/make-release.mjs, docs/HOSTING.md) | Written and tried on the build machine by its author; not rechecked. npm install --omit=dev, nginx, caddy, docker build and systemd never actually run. |
| 10 | Final docs: README.md, docs/SCHEMA.md, docs/DECISIONS.md | Not written yet (ENGINEERING.md mentions them) |

## Next steps (in order)

1. ~~Check the back office app against the real server.~~ Done 2026-12-13 (step 7 above).
2. Fix the core defects listed below, with tests. The security, rooming and booking ones are done (2026-12-13); the web, test-setup, e-mail and error-text ones are next.
3. Fill the server gaps the screens reported (below), then let the screens use them.
4. Recheck the hosting package yourself; make the release zip (`npm run release`); keep docs/HOSTING.md exact.
5. Write README.md (what it is, how to run, how to host), docs/SCHEMA.md and docs/DECISIONS.md (from docs/build/SCHEMA-AND-DECISIONS.md plus the decisions below).
6. Not yet built at all: plan and seat limits per agency subscription, online card payment, WhatsApp/SMS sending, Nusuk and GDS links, the public review page `/avis/<token>`. Each needs an outside account the owner must set up; build the parts that do not need one.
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

- Web: the cash desk "opened" message never shows; core/registry.ts loads every module eagerly, so one broken module breaks the whole app.
- test/global-setup.ts: DROP DATABASE … WITH (FORCE) can fail when autovacuum is inside.
- AGENCY_HOST is read but unused; there is no e-mail setting.
- Shared `error.<code>` sentences merge across screen modules, so two modules wording the same code differently overwrite each other. Modules work around it with their own keys (e.g. `departures.rule.*`).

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
- 2026-12-13: mixed rooms follow the mahram rule read directly from the person records (spouse, parent, child, grandparent, grandchild, sibling, a relation recorded as mahram, and a spouse's parent or a child's spouse). Uncles, aunts, nieces and nephews have no relation type of their own: record them as `mahram`.

- 2026-12-13: every back-office administrator works with an authenticator app; an account without one can only link one. A stolen password alone never opens the back office.
- 2026-12-13: the demo seed lifts the "change your password" hold while it fills the agency through the API as each person, then puts it back on every demo account, so the printed one-time passwords still have to be replaced at first sign-in.

- The design and scope decisions taken before the build are in docs/build/SCHEMA-AND-DECISIONS.md, "Decisions I made for you".
- Screens are tested with jsdom and Testing Library, and end-to-end tests run the real server through Fastify's inject, because a real browser (Playwright) could not be installed on the build machine.
- Each screen module keeps its own copy of rule sentences (e.g. `visa.rule.*`, `commissions.rule_text.*`, `catalogue.rule.bad_dates`) instead of overriding the shared `error.*` ones.
- A new agency has no exchange rate: GET /fx-rates/latest answers 404 by contract and the screen says "no rate"; the navigation e2e test allows that one answer.
- Commissions screen includes partner management (create, edit, archive), since partner rules need partners and no other page made them.
