# BrandHub Voyage: full build schema

Written Dec 12, 2026, before the build. Kept here so the build can be carried on from the repository alone.

## The short version

Your concept holds. The multi-agency shape, branches, roles, the audit journal and the money rules in your specification are right, and I kept them. What the specification lacks is the travel core itself, plus four things specific to Morocco:

1. **The Saudi side of an Umrah.** A visa depends on a chain the agency must be able to prove: its contract with a Saudi Umrah company on Nusuk, licensed housing, then the visa of each pilgrim. The schema records each link per departure and per pilgrim.
2. **Who may share a room.** A person record needs sex, family links and passport identity, or rooming cannot be checked. Rooms go from 1 to 6 beds.
3. **How Moroccans pay.** Deposit then balance, in cash, cheque, LCN, transfer or card, with a cash desk, cheques that bounce, stamp duty on cash and a numbered receipt every time.
4. **One file for every kind of sale.** Umrah, organised trip, à la carte, Umrah services and a flight-only sale are the same record with different lines, so the customer, the money and the commission work the same way everywhere.

You left the decisions to me. Each one is listed under Decisions I made for you, with its reason, so you can overrule it.

## What I read

- Your specification v2.0 in full: all nine parts, the 90-table reference and both source lists. Also the 44-page PDF and the architecture map.
- How Umrah, organised trips and à la carte sales run in Morocco: Saudi rules, Moroccan law and tax, the public offers of about 20 Moroccan agencies and 10 rival products.

I read three of the claims the schema leans on most at their source myself:

- The minister's answer reported by Hespress on 16 September 2025: the contract between the Moroccan agency and a Saudi Umrah company, recorded on Nusuk, is a condition for the Umrah visa.
- The help pages of MANASSIK, the closest Moroccan rival: no mixed room without a recorded exception, a child without a bed joins their family's room, overbooking blocked by default.
- A real price grid, Wiki Tours for February 2027: three hotel tiers by room size from double to quintuple, 50% deposit, no online payment.

The rest comes from press, official pages and secondary guides gathered during the research. I did not check each of those at its source. Where sources disagreed, I made the value a setting instead of a rule, and I say so below.

## How it works in Morocco

### The Umrah chain

| Link | What the system records | Where it comes from |
| --- | --- | --- |
| Agency contract with a Saudi Umrah company | A supplier of kind Saudi Umrah company, a contract per season, chosen on each departure | Read at source (Hespress, 16 Sep 2025) |
| Licensed housing | Hotels per stay, rooms held per size | Press reports since June 2025 (Nusuk Masar) |
| Visa per pilgrim | Application reference, visa number, issue date, enter-by date, allowed stay, entry and exit | The entry window is reported cut to 30 days (press, no official text found), so the date is stored per visa and never computed |
| Season calendar | A visa deadline per departure | Reported for 1448 AH: last visa 9 March 2027, last entry 23 March, last departure 7 April (Okaz, Saudi Gazette) |
| Health | Vaccination proof as a document to check | Meningococcal ACYW at least 10 days before arrival (Saudi health rules, as reported) |
| Mahram | A setting per agency, off by default | Dropped on the Saudi side in 2022, still asked by some Moroccan agencies |

Not verified: the exact formats of Nusuk references. They are stored as free text until you show me real ones.

### Law and tax

- **Loi 11-16.** Two licences, organisateur-distributeur and distributeur. Each agency carries its licence type and legal numbers (ICE, RC, IF, patente, CNSS) for its documents.
- **Loi 31-08.** A receipt is mandatory and the customer gets a copy of the contract. Every payment produces a numbered receipt, and contracts are frozen copies.
- **VAT.** Packages fall under the margin regime. Sources disagree on the rate applied to the margin, so the rate is a setting and the system shows margin VAT as an estimate for the accountant.
- **Stamp duty.** 0.25% on cash receipts, computed on each cash receipt on top of the amount, with a monthly total to declare.
- **Cash limit.** Cash sales of 20,000 DH or more are reported as fined on the seller, so the system alerts and does not block.
- **Loi 09-08.** Passport and CIN data need a CNDP filing, and BrandHub is each agency's subcontractor. The system walls off each agency's data inside the database and keeps a journal. The CNDP filing itself is yours and each agency's to make.
- **E-invoicing.** Reported as not mandatory as of October 2026. Invoices are numbered and frozen, ready for a format later.

### How agencies sell

- An Umrah price is departure × hotel tier × room size, from single to sextuple. Not every cell is sold: a missing cell means not sold.
- Children: an infant at a fixed price, a child without a bed at a fixed price, a child with a bed at the adult price.
- 15 days and 14 nights is the standard, with stays split between Makkah and Madinah.
- A 50% deposit is the norm, the balance 15 to 30 days before departure, and cancellation fees rise as departure nears.
- Sub-agents, called mandoub, bring customers for a commission.

## Where I challenge your concept

**What holds.** Multi-agency with a founder console, branches, roles, integer money, state machines, an audit journal, repeat-safe commands. All kept.

**What was missing and is now in the schema.**

- On a person: sex, nationality, Arabic name, passport and CIN with expiry dates, and family links.
- Rooming rules that know sex and family.
- The Saudi chain: Saudi company, season contract, visa case, passport custody.
- Payment paper: cheques and LCN with their life from the drawer to the bank, cash sessions, stamp duty.
- Resale through partners, with commission rules.

**What I changed.**

1. Your specification is strongest on the SaaS shell and thinnest on travel operations. An agency buys the travel operations. I built the travel core first and kept the console simple: its own host name, your IP addresses, a password and an authenticator code. Client certificates can come later without changing the data.
2. 90 tables for one agency became 75 for all agencies, because the five kinds of sale share one booking file.
3. Online card payment, WhatsApp sending, passport scanning and any link to Nusuk or a flight reservation system need accounts and contracts that are yours to open. The schema has a place for each. The build does not pretend to have them.
4. Hajj is a separate regime, with a lottery and state-run payment. It is out on purpose.

## One file for five kinds of sale

| Kind | What it is | Departure | Typical lines |
| --- | --- | --- | --- |
| Umrah | Group departure sold per pilgrim | Yes | Package per traveller, extras |
| Organised trip | Group departure abroad | Yes | Package per traveller, excursions |
| À la carte | Tailor-made for one customer | No | Flight, hotel, transfers, visa, insurance |
| Umrah service | Part of an Umrah for someone travelling on their own | No | Visa, hotel, transport |
| Single service | One thing, like a flight | No | One line |

A file goes from quote to option (seats held 48 hours), to confirmed, to completed, or is cancelled with a fee taken from the departure's scale. Every line carries its sale price and its cost, so margin and commission are known per file.

## The schema: 10 areas, 75 tables

| Area | Tables | What it settles |
| --- | --- | --- |
| Platform and identity (19) | plan, agency, agency\_subscription, platform\_admin, platform\_session, platform\_audit\_log, login\_attempt, branch, app\_user, role, user\_role, user\_session, audit\_log, idempotency\_key, outbox\_event, sequence\_counter, attachment, message\_log, work\_item | Who is who, who may do what, what happened, numbering without gaps |
| Customers (6) | person, person\_document, person\_relation, organisation, lead, lead\_activity | One record per person, with documents and family |
| Catalogue (4) | supplier, supplier\_contract, hotel, service\_catalog | Who the agency buys from, including the Saudi company |
| Departures (9) | departure, departure\_tier, departure\_stay, departure\_flight, departure\_price, departure\_extra, departure\_room\_inventory, departure\_cost, departure\_staff | The product: dates, hotels, flights, price grid, rooms held, costs |
| Bookings (6) | partner, booking, booking\_traveller, booking\_line, ticket, contract\_document | The file, its travellers, its lines, its frozen contract |
| Documents and visa (4) | document\_requirement, document\_check, visa\_case, passport\_custody | What each traveller must hand over, the visa, where the passport is |
| Rooming (4) | rooming\_plan, room, room\_assignment, room\_share\_request | Who sleeps with whom, per hotel stay, in versions |
| Money (15) | payment\_schedule, cash\_desk, cash\_session, bank\_account, payment, payment\_allocation, refund, invoice, bank\_deposit, bank\_deposit\_item, expense, cash\_movement, fx\_rate, supplier\_invoice, supplier\_payment | Customer money in, supplier money out, the drawer and the bank |
| Commissions (3) | commission\_rule, commission\_entry, commission\_settlement | What partners and sales staff earn, and when |
| Quality (5) | feedback\_invitation, feedback, public\_review, incident, supplier\_review | Customer reviews, incidents, supplier ratings |

Rules that hold everywhere: money is whole centimes with a currency, never a decimal. Every table of an agency carries the agency's id, and the database itself refuses to show a row to another agency. Nothing that matters is deleted: a receipt is voided, a file is cancelled, with who, when and why.

## Rooming: who with whom

One plan per hotel stay of a departure, in versions. A plan holds rooms of 1 to 6 beds and the travellers placed in them.

1. A room never holds more bed users than its capacity. A child without a bed and an infant do not use a bed.
2. Men and women do not share a room unless they are family, or someone with the right records an exception with its reason.
3. A child sleeps in a room with an adult of their family.
4. People who asked to be together stay together. People who asked to be apart stay apart.
5. A traveller gets the room size they paid for, or the difference is flagged.
6. Rooms used never exceed the rooms the agency holds for that stay.

The system proposes a full plan: families first in the room size they bought, then men and women separately by the size they bought, keeping each file's travellers together. People then move travellers by hand, and the plan is published, sent to the hotel and locked. A change after publication means a new version, never a silent edit.

## Money

- **Plan.** Deposit then balance by default (50%, balance 15 days before departure), editable per departure and per file.
- **Receipt.** Every payment gets a number without gaps, and one payment can pay several files.
- **Methods.** Cash, cheque, LCN, transfer, card terminal, deposit at the bank. Online payment has its place but is not connected.
- **Paper.** A cheque or LCN is in the drawer, at the bank, cleared, bounced or returned. A bounced cheque reopens the balance by itself.
- **Cash desk.** A session is opened with a float and closed with a count. Every movement of cash is recorded, and a difference must be explained.
- **Refunds.** Asked by one person, approved by another, then paid.
- **Suppliers.** Invoices and payments in their currency with the rate used, and the reference of the exchange file for payments abroad.
- **Profit.** Per departure and per file: sales, costs, commissions, margin, and the margin VAT estimate.

## Commissions

A rule says who earns (a partner, a sales agent, or the agency itself from a supplier), on what (a kind of sale, a departure, a kind of line) and how (percent of the sale, percent of the margin, fixed per traveller, fixed per file). A commission is pending when the file is confirmed, earned when the file is paid in full, and settled when the agency pays it. A cancelled file earns nothing.

## Two addresses, one system

- **voyage.brandhub.ma** is the agencies' application.
- **voyage.brandhubos.cloud** is your back office: agencies, plans, subscriptions, suspension. It answers only on its own host name and, once you set them, only from your addresses. It manages agencies as accounts and sees counts, never an agency's customers or money.
- One program and one PostgreSQL database serve both. The server is Node 22 with TypeScript, the screens are React, in French, Arabic (right to left) and English.

## Visual direction

BrandHub's identity from brandhub.ma: white ground, near-black ink, BrandHub blue, lavender tints, rounded buttons. On top of it, the working system we used for HRI: the Alexandria typeface for Arabic and Latin, and colours that carry meaning. Green is paid or confirmed, saffron is due or on option, red is late or blocked, plum is cheques and LCN, terracotta is suppliers. A colour never speaks alone: every status carries its word.

## Decisions I made for you

| Decision | Why | To overrule |
| --- | --- | --- |
| One database for all agencies, walled off by the database itself | One system to host and update, and isolation does not depend on application code | A database per agency is possible later |
| One booking file for five kinds of sale | One customer account, one money model, one commission model | Tell me which kind needs its own shape |
| No overbooking | Matches the rival's default and avoids stranded pilgrims | A per-departure allowance can be added |
| Mixed rooms need a recorded exception | Matches practice and protects the agency | The rule can be loosened per agency |
| Mahram rule off by default | The Saudi side dropped it | Set an age in the agency's settings |
| An option holds seats 48 hours, then returns to quote | Seats are not blocked by silent files | Setting per agency |
| Deposit 50%, balance 15 days before departure | The norm seen in Moroccan offers | Setting per agency and per departure |
| Stamp duty on cash is on, at 0.25% | The rule as reported | Setting per agency |
| Cash of 20,000 DH or more alerts and does not block | The agency decides, the system warns | Setting per agency |
| Margin VAT shown as an estimate, at 20% | Sources disagree on the rate | Setting per agency, to settle with your accountant |
| Commission earned when the file is paid in full | The agency never pays on money it has not received | Tell me if you pay at confirmation |
| A refund needs two people | Protects the drawer | Tell me if one person is enough for small agencies |
| The console never shows an agency's customer data | Under Loi 09-08 a subcontractor sees only what it needs | Tell me if you want a support view with the agency's consent |
| Console protected by host name, your IP addresses, password and authenticator code | Enough for launch and far simpler than client certificates | Certificates can be added in front |
| Sign-in by email and password, session in a cookie | No outside service needed | Tell me if you want sign-in by phone code |
| Files stored on the server's disk, outside the database | Simple to back up | Object storage later |
| Hajj left out | A separate regime | Tell me if you want it planned |
| Nothing is sent automatically (WhatsApp, SMS, email) | It needs your accounts, and it reaches people in the agency's name | Connect a provider later |

## Where the build stands

See docs/build/PROGRESS.md, which is updated with every push.
