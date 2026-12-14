# BrandHub Voyage: the decisions

The owner left design and scope decisions to Claude ("allow you decide all"), on one condition: each decision is written down with its reason, so the owner can overrule it.
This file is that list, grouped by subject. Nothing here is final: to overrule a decision, say which one.

Where each decision comes from:

- **Before the build**: taken while the schema was designed. The research behind them (Saudi rules, Moroccan law and tax, how agencies sell) is in [build/SCHEMA-AND-DECISIONS.md](build/SCHEMA-AND-DECISIONS.md), which also says which sources were read first-hand and which were not.
- **A date**: taken during the build, on that day.

New decisions are written first in [build/PROGRESS.md](build/PROGRESS.md), under "Decisions made during the build", in the same push as the work they belong to. They are copied here when a step is finished. If the two files disagree, PROGRESS.md is the newer one.

Many of these are settings, not code: where "To overrule" says "setting", an agency changes it in Paramètres without a new release.

## What the product is

| Decision | Why | To overrule | When |
|---|---|---|---|
| One database for all agencies, walled off by the database itself | One system to host and update, and keeping agencies apart does not depend on application code | A database per agency is possible later | Before the build |
| One booking file for the five kinds of sale (Umrah, Umrah services, organised trip, à la carte, single service) | One customer account, one money model, one commission model | Say which kind needs its own shape | Before the build |
| Hajj is left out | A separate regime | Say if you want it planned | Before the build |
| Nothing is sent automatically (WhatsApp, SMS, e-mail) | It needs the owner's accounts, and it reaches people in the agency's name | Connect a provider later | Before the build |
| Files (scans, photos, PDFs) are stored on the server's disk, outside the database | Simple to back up | Object storage later | Before the build |

## Selling and seats

| Decision | Why | To overrule | When |
|---|---|---|---|
| No overbooking | Matches the closest rival's default and avoids stranded pilgrims | A per-departure allowance can be added | Before the build |
| An option holds seats 48 hours, then the file returns to quote | Seats are not blocked by silent files | Setting per agency | Before the build |
| Deposit 50%, balance 15 days before departure | The norm seen in Moroccan offers | Setting per agency and per departure | Before the build |
| No money on an option. A file is confirmed before it can receive an advance | An option holds seats for free and for a short time; an advance means the customer has decided. Confirming writes the payment plan the money lands on, and a paid file can never lapse back into a quote when its option runs out | Allow options in `money/payments.ts` and decide what an expiring paid option does | 2026-12-13 |
| A lead linked to a file when the file is created is marked won, even if it had been marked lost | The customer came back and bought | Say so | 2026-12-13 |

## Rooming

| Decision | Why | To overrule | When |
|---|---|---|---|
| A mixed room needs a recorded exception | Matches practice and protects the agency | The rule can be loosened per agency | Before the build |
| The mahram rule is off by default | The Saudi side dropped it | Set an age in the agency's settings | Before the build |
| Who may share a mixed room is read from the person records: spouse, parent, child, grandparent, grandchild, sibling, a relation recorded as mahram, a spouse's parent or a child's spouse | The family links are already recorded once per person, so the room plan needs no second list | Uncles, aunts, nieces and nephews have no relation type of their own: record them as `mahram` | 2026-12-13 |

## Money and tax

| Decision | Why | To overrule | When |
|---|---|---|---|
| Stamp duty on cash receipts is on, at 0.25% | The rule as reported | Setting per agency | Before the build |
| Cash of 20,000 DH or more raises an alert and does not block | The agency decides, the system warns | Setting per agency | Before the build |
| Margin VAT is shown as an estimate, at 20% | Sources disagree on the rate applied to the margin | Setting per agency, to settle with your accountant | Before the build |
| A commission is earned when the file is paid in full | The agency never pays on money it has not received | Say if you pay at confirmation | Before the build |
| A refund needs two people: one asks, another approves | Protects the drawer | Say if one person is enough for small agencies | Before the build |
| What customers owe has its own page (`/balances`) and endpoint (`/customer-balances`), read with `payments.read` or `reports.read`. Sums are per currency and never added across currencies | It is the same reading as the balances report (total less collected plus refunded, on confirmed, completed and cancelled files that still owe), so the page, the report and the home figures cannot disagree | Say so | 2026-12-14 |
| The commissions screen also manages partners (create, edit, archive) | Partner rules need partners, and no other page made them | Say where partners should live instead | During the build |
| A new agency has no exchange rate: the server answers "none" (404) and the screen says "no rate" | The agency enters its own rates; the system does not supply one | Say so | During the build |

## Who may see and do what

| Decision | Why | To overrule | When |
|---|---|---|---|
| The back office never shows an agency's customer data | Under Loi 09-08 a subcontractor sees only what it needs | Say if you want a support view with the agency's consent | Before the build |
| The back office is protected by its host name, the owner's IP addresses, a password and an authenticator code | Enough for launch and far simpler than client certificates | Certificates can be added in front | Before the build |
| Every back-office administrator works with an authenticator app; an account without one can only link one | A stolen password alone never opens the back office | Not advised | 2026-12-13 |
| Agency users sign in by e-mail and password, with the session in a cookie | No outside service needed | Say if you want sign-in by phone code | Before the build |
| Any signed-in user may read the names of the agency's active people (id, name, branch, nothing else). E-mail, role and phone stay behind `users.read` | Handing a task to a colleague needs their names | Say so | 2026-12-14 |
| A to-do item is handed to one person at a time. Handing it over replaces the person who had it and is written in the journal. A person who no longer has access is refused | A task has one owner at a time, and the journal shows each hand-over | Say so | 2026-12-14 |
| Visa progress belongs to the visa module and asks for `visa.read` only | A person who follows visas needs no right on departures to see the "Par départ" tab | Say so | 2026-12-14 |
| Changing a user's e-mail keeps their password and their open sessions | It is a correction of the sign-in name, not a reset. To force a new sign-in, reset the password | Say so | 2026-12-14 |
| The demonstration data is filled through the API as each demo person, and every demo account still has to replace its one-time password at first sign-in | The printed one-time passwords still have to be replaced at first sign-in, as for any real account | Say so | 2026-12-13 |

## Clock and languages

| Decision | Why | To overrule | When |
|---|---|---|---|
| Days left before a visa deadline, and the day and time of an incident, are counted on the agency's clock (its time zone), never on the device's | The deadline is the agency's, wherever the device is and whatever its clock says | Say so | 2026-12-14 |
| The journal's action names are written by the server in the three languages. An action with no label yet shows its area's name | The screens no longer guess a name from an action code | Say so | 2026-12-14 |
| The wording of an error code lives in one place only: the module that owns the code, or the shared kit when several modules use it. A test enforces it | One sentence per code, so two modules cannot word the same refusal differently | Say so | During the build |

## Screens and tests

| Decision | Why | To overrule | When |
|---|---|---|---|
| The screen modules are loaded all at once, not one by one on demand | Loading on demand makes the first visit to each page slower, which matters on agency connections. A page that fails while drawing shows its own error page and the rest of the app works | Switch `core/registry.ts` to lazy imports | 2026-12-13 |
| Screens are tested with jsdom and Testing Library; end-to-end tests run the real server through Fastify's inject | A real browser (Playwright) could not be installed on the build machine. So the agencies' app has never been opened in a real browser, which [build/PROGRESS.md](build/PROGRESS.md) says | Run the app in a real browser before launch | During the build |
| "Open the file of the quote" is the end of the sale journey, not a journey of its own | The file a person lands on is the one the sale just made; a second sale only to open it would test the same screens twice | Say so | 2026-12-14 |
| `package-lock.json` lists the end-to-end workspace, so `npm ci` installs from the lock file | It did not before: the workspace had been added without refreshing the lock | None needed | 2026-12-14 |

## Hosting

| Decision | Why | To overrule | When |
|---|---|---|---|
| The nginx files of the hosting package listen on IPv4 only | The hosting steps add no AAAA (IPv6) record, because the rule that keeps the back office private compares IPv4 addresses; and a `listen [::]` line stops nginx from starting on a server whose IPv6 is switched off | Add the two `listen [::]` lines and an IPv6 entry to the allow rule together | 2026-12-14 |
| The hosting rehearsal used Ubuntu's own nginx and Caddy packages, with test certificates made on the spot | The build machine has no public name. [HOSTING.md](HOSTING.md) keeps installing Caddy from its own repository and says in its "not tried" table that those lines were not run | Nothing to overrule: it is a limit of the rehearsal | 2026-12-14 |

## Documentation

| Decision | Why | To overrule | When |
|---|---|---|---|
| [SCHEMA.md](SCHEMA.md) is written by a command (`npm run schema-doc`) from a migrated database. Only the one-line purpose of each table is written by hand. A test fails while the file and the database disagree | A hand-written description of 75 tables goes stale at the first migration. This way the file says what the schema is, and a new table cannot be added without saying what it is for | Delete the test and edit the file by hand | 2026-12-14 |
