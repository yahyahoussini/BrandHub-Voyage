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
| Online card payment, e-mail, WhatsApp or SMS sending, Nusuk and GDS links are not started. Only what works without an outside account was built: plan limits, review links, public review pages | Each depends on the provider the owner signs with, a sender never tried against the real service is not production standard, and the product works without them (a person does the step by hand) | Name the provider: the build takes it as its next step. E-mail (SMTP) first: it replaces the one-time passwords handed over by hand | 2026-12-14 |

## Selling and seats

| Decision | Why | To overrule | When |
|---|---|---|---|
| No overbooking | Matches the closest rival's default and avoids stranded pilgrims | A per-departure allowance can be added | Before the build |
| An option holds seats 48 hours, then the file returns to quote | Seats are not blocked by silent files | Setting per agency | Before the build |
| Deposit 50%, balance 15 days before departure | The norm seen in Moroccan offers | Setting per agency and per departure | Before the build |
| No money on an option. A file is confirmed before it can receive an advance | An option holds seats for free and for a short time; an advance means the customer has decided. Confirming writes the payment plan the money lands on, and a paid file can never lapse back into a quote when its option runs out | Allow options in `money/payments.ts` and decide what an expiring paid option does | 2026-12-13 |
| A lead linked to a file when the file is created is marked won, even if it had been marked lost | The customer came back and bought | Say so | 2026-12-13 |

## Importing lists from Excel

| Decision | Why | To overrule | When |
|---|---|---|---|
| `.xlsx` and `.csv` are read by a reader written for the purpose; no library was added. The old `.xls` is refused with a sentence that says to save it again as `.xlsx`, and the file picker still offers it | A spreadsheet library is a large dependency that opens files from outside, and an `.xlsx` is a zip of XML that Node already unpacks. A person who picks an old file gets the sentence instead of a file they cannot find | Replace `readSheetFile` in `apps/server/src/modules/crm/import-file.ts` by a library | 2026-12-14 |
| An import is a draft until a person confirms it: nothing is written to customers or files before. A draft can be abandoned; a confirmed import stays as a record with its file and cannot be undone as a whole | The brief asks that nothing be written until a person confirms. Undoing would have to take back people who may have been sold something since | Say so | 2026-12-14 |
| At most 5 MB and 5,000 lines per import | An agency's whole customer book fits; beyond that the preview stops being something a person can check | `MAX_BYTES` and `MAX_IMPORT_LINES` in the crm module | 2026-12-14 |
| A line with an error is left out and reported; a line with a warning is imported with the unreadable value left empty. A CIN or a passport number must contain a digit; a birth date written as a year alone stays unknown | A wrong value in a record is worse than an empty one, and the person sees every case before confirming | Say which case | 2026-12-14 |
| The same CIN or passport number completes the known person's record without asking. A look-alike by name and birth date, or by phone and first name, waits for a person's decision. "Create" is never offered against the same CIN | The first two are identity papers; the others are coincidences often enough (father and son, a shared family phone) | Say so | 2026-12-14 |
| Completing a record fills only what it leaves empty and never overwrites; a differing value is shown before the confirmation. A new passport is added and becomes the main one when it expires later than those on record; a passport without expiry date is not recorded, but its number still recognises the person | The list is somebody's spreadsheet; the record may have been corrected since | Say so | 2026-12-14 |
| Lines with the same "Dossier" or "Famille" value are one family, headed by the line whose relation says so, else the first. A customer list links a member without a relation word as "other family"; a traveller list writes no link without a word | A customer list groups households; a traveller list groups whoever travels together, friends included, and a false family link would let the rooming put them in one room | Say so | 2026-12-14 |
| A traveller list opens one quote file per family, in the name of its head, through the bookings module's own code. Quotes hold no seat. A person already on the departure is not booked again. If one family is refused, nothing of the import is written | Prices and rules cannot differ from a file made by hand; an imported list is what the agency intends to sell, not money received; the same list can be sent twice without harm | Open options or confirmed files in `departureDesk.open` | 2026-12-14 |
| A traveller list needs `bookings.write` as well as `crm.write`, on a departure open for sale. A line that names no room gets the one chosen for the list (double by default) | Importing a traveller list is selling; the room is asked once instead of on every line | Say so | 2026-12-14 |
| The list an import was read from is kept as its attachment, and only the program writes it | It is the evidence of what was imported | Say so | 2026-12-14 |
| Imports live under the customers pages and can be read by anyone who reads customers; the way in from a departure shows only on an open departure, to a user who may write customers and files | A colleague can see what a list created; a button that would be refused is not shown | Say so | 2026-12-14 |

## Passports and photos

| Decision | Why | To overrule | When |
|---|---|---|---|
| The storage places of passports are a list the agency writes in its settings (at most 60 names). With an empty list the place is written by hand; the server accepts any text either way | Every agency names its safe, cupboards and boxes its own way, and a place missing from the list must not stop a hand-over | Say the list must be closed | 2026-12-14 |
| Moving a held passport to another place inside the agency is a movement of its own (`stored`): the agency must hold it, the place is required, only the visa desk records it, and it has no slip | The history must say when a passport changed shelf and who moved it, but nobody signs for it | Say so | 2026-12-14 |
| Everything recorded in one action is one hand-over (`batch_id`) and one slip, which can be printed again. A whole booking file is ticked in one click. A line recorded from a departure keeps the traveller's booking file; one recorded from the agency's list does not | A family hands five passports over at once and signs once; a person may have several files | Say so | 2026-12-14 |
| The hand-over slip prints French and Arabic together whatever the screen language, and English first on an English screen | The customer who signs may read only Arabic, the partner or the guide only French | Say which languages | 2026-12-14 |
| The passports screens live in the visa module | The server endpoints are there, and whoever follows the visas holds the passports | Say so | 2026-12-14 |
| The passport's strip is read from its two lines typed by the agent, with the five check digits of ICAO 9303. The form is filled only when every check matches; reading never saves, a person confirms. Passports only | A wrong passport number costs more than typing 88 characters, and the check digits catch a mistyped character | Say so | 2026-12-14 |
| New customer: the strip fills identity and passport, and the CIN from the personal number of a Moroccan passport when the CIN is empty. Existing customer: the passport only; birth date, sex and nationality change on a ticked box (ticked by default only for an empty field); the spelling of names on record is never replaced | The strip drops accents and cuts long names; a record corrected by hand is worth more | Say so | 2026-12-14 |
| The strip is also read from a photo, in the browser: the two lines are found and each character is compared with the 37 shapes of the free OCR-B font, drawn once on the build machine (Ubuntu package `fonts-ocr-b`, script `scripts/make-strip-shapes.py`) and kept in the repository. No recognition library, no outside service; the photo is neither uploaded nor kept | The owner allowed the font on 2026-12-14. Its licence lets the shapes be used, changed and distributed without limitation. A passport photo must not leave the agency's computer, and a library would weigh more than the reader | Ask for a recognition library instead | 2026-12-14 |
| The lines read from a photo are copied into the fields only when all five check digits of line 2 match; a look-alike (0/O, 5/S, 8/B…) is corrected only when exactly one correction makes them all match. The characters the reader hesitated on are listed, and the agent is told to read the name on the passport, since line 1 has no check digit. Filling the form still waits for the agent, as for typed lines | A wrong passport number refused at the airport costs more than typing the lines; the check digits catch most misreadings, not those of the name | Say so | 2026-12-14 |
| Only pictures are read (camera or file, at most 30 MB), at 1600 pixels wide at most; a scanned PDF is not | A PDF needs a PDF reader in the browser; agencies photograph or scan the page as a picture | Ask for PDFs | 2026-12-14 |
| The traveller's photo is cropped in the browser and only the crop is kept, as a document of kind `photo` on the person. Formats: 35 × 45 mm, the Saudi e-visa (200 × 200 px, at most 100 KB), 51 × 51 mm. The white-background and too-small tests only warn. No Nusuk format is built in (none is published) | The brief asks for a warning, not a block; a consulate refuses a photo, not the program | Add a format to `PHOTO_FORMATS` in apps/web/src/modules/crm/photo-lib.ts | 2026-12-14 |
| The browser's image and canvas functions are used in one small file (`photo-image.ts`) that the tests replace | The test browser cannot decode a picture; that file is the part to check in a real browser | None needed | 2026-12-14 |

## WhatsApp messages

| Decision | Why | To overrule | When |
|---|---|---|---|
| The system prepares WhatsApp messages and never sends them: the agent opens WhatsApp through a `wa.me` link with the text typed in and presses send there | Sending by the system needs a provider account, which is the owner's to open; a link needs none and works on a phone and on a computer | Name a provider: sending then becomes its own step (docs/HOSTING.md, step 17) | 2026-12-14 |
| What is recorded is that a message was opened (status `prepared`, never `sent`), one line per press, with the text as it left the screen; the journal line names the kind and the file, not the text | Only WhatsApp knows whether a message was sent or read, and a record that said "sent" would be believed; the text is already on the person's history, the journal need not repeat it | Say so | 2026-12-14 |
| A balance reminder goes to the customer of the file only, one per file; every other message goes to each active traveller. Files count from `option` to `completed` | The customer signed and pays; the papers, the meeting and the visa are each traveller's own | Say who else should get a reminder | 2026-12-14 |
| The number is the person's WhatsApp number, else phone, else second phone, and only one written with its country code and `+`; a traveller with none is reached through the customer of the file, and the message still speaks to the traveller. The record refuses a number that is neither the person's nor the customer's | A local `06…` number does not open in WhatsApp; a child or a parent is reached through whoever booked; the history must never say a message went to someone on a number that is not theirs | Say so | 2026-12-14 |
| Who may prepare which message: missing papers and visa ready with `visa.read`, balance with `bookings.read`, meeting and programme with `departures.read` or `bookings.read`. The history of a person needs `crm.read` | A message shows what its page already shows, so the right is the one that page asks | Name the rights | 2026-12-14 |
| The agency may replace the wording of any message in any language (Paramètres, Messages WhatsApp). A text names values as `{prenom}`; a passage in square brackets is dropped when a value inside it is unknown; a text with an unknown value name or open brackets is refused when saved | Every agency has its own tone, and a typing mistake in a value name would otherwise reach the customer between its braces | Say so | 2026-12-14 |
| The wording page is a settings page; the names of the five messages and of their values are closed lists of the screen kit | The texts are an agency setting saved with the others, and screen modules never import each other | None needed | 2026-12-14 |
| A text corrected on the message page is for that one message; the default message language is the agency's (a person has no language of their own on record) | A correction for one customer must not change what the next one receives | Ask for a preferred language per customer | 2026-12-14 |
| Dates in messages are written dd/mm/yyyy with Western digits in the three languages; no message states the time of the return flight, which the system does not hold | That is how Moroccan documents write a date, in Arabic too; a time the system does not have must not be invented | Say so | 2026-12-14 |
| The missing papers of a message are the mandatory papers of the visa desk's checklist that are missing or refused; a paper received and waiting to be verified is not asked again | The message and the visa desk must say the same thing | Say so | 2026-12-14 |
| The meeting's day, time and place are typed on the message page and not stored | They belong to the departure-day feature (next step 13), which gives them a place on the departure | None needed: step 13 stores them | 2026-12-14 |
| The opening control is a link the person presses, and the opening is recorded beside it; when the record fails the page says WhatsApp opened but the opening could not be noted | A browser blocks a window opened by the program after an answer from the server, and never a link pressed by the person | None needed | 2026-12-14 |

## The pilgrim's pack

| Decision | Why | To overrule | When |
|---|---|---|---|
| Groups are their own table on the departure, each with a guide chosen among the people assigned to that departure; a traveller is in one group at most | Agencies split an Umrah departure into groups with their own mourchid; the phone printed on a badge must be the guide's own, so it comes only from the staff assignment | Say so | 2026-12-15 |
| A badge names the traveller's group guide, or without one the departure's first leader (group leader, then mourchid, then guide) | Every badge must carry someone to call | Say so | 2026-12-15 |
| A pack is a numbered, frozen copy (PK-…) of everything its badges, tags and booklet print; it is never deleted, even by the agency's own database role, and a change to the departure needs a new pack | What was handed to travellers must stay readable as printed, and two printings of the same pack must match | Say so | 2026-12-15 |
| No pack, group or day can be changed once the departure is completed or cancelled | The same rule as the rest of the departure | Say so | 2026-12-15 |
| The QR code opens a public page by a random key of the departure: emergency number, agency, guides, hotels, useful numbers; never a traveller's name, file or document; only the agency 30 days after the return or once cancelled | A lost badge is read by strangers: the page must help whoever finds a lost pilgrim without saying who the pilgrim is | Say so | 2026-12-15 |
| Badge photos are served only through the pack, and only the photos its copy names | The print page must not open the general file download | None needed | 2026-12-15 |
| One booklet per departure lists every hotel stay; each badge lists only the stays of the traveller's package | The booklet is read by the family too; a badge must be right for its wearer | Ask for one booklet per package | 2026-12-15 |
| The pack has its own page reached from the departure, not a tab of the departure page | A screen module edits only its own folder (docs/ENGINEERING.md) | Say so | 2026-12-15 |
| Printed parts carry French and Arabic whatever the screen's language; English is added when the screen is in English | Pilgrims read one or the other, and Saudi hotel staff read Arabic | Say so | 2026-12-15 |
| The QR code is drawn by the `qrcode` package the back office already used; nothing was downloaded | No new library, and nothing leaves the browser | None needed | 2026-12-15 |
| The pack module repeats the few departure helpers it needs instead of importing the departures module | docs/ENGINEERING.md forbids a module to import another module's files | None needed | 2026-12-15 |
| The pack settings (emergency number, tags per traveller, what a badge shows, advice, up to 12 useful numbers) are sent whole when one changes | They are one group; sending a piece of a list would let two people's changes mix | Setting; none needed for the sending | 2026-12-15 |

## Buses and seats

| Decision | Why | To overrule | When |
|---|---|---|---|
| A bus serves the whole trip or one stay; a traveller rides one bus per part of the trip, and a whole-trip bus counts for every stay | Coaches are hired for the whole stay or city by city, and a traveller sits in one coach at a time | Say so | 2026-12-15 |
| A stay's bus takes only the travellers who sleep in that stay | Packages often stay in different hotels; one coach serves one hotel door | Say so | 2026-12-15 |
| Capacity counts passenger seats (1 to 90); seat numbers are optional, lowest free first, changed by hand; no coach plan is drawn | Companies quote passenger seats, many agencies do not number seats, layouts differ | Send a coach company's seat plan | 2026-12-15 |
| Automatic filling places whole files in the first bus with room, lists those that fit nowhere, and never moves anyone already placed | A family is never split; the agent decides about the rest | Say so | 2026-12-15 |
| A cancelled traveller's seat is freed at the next change on the departure's buses | The bookings module does not write into another module's tables; meanwhile the traveller is neither counted nor printed | Say so | 2026-12-15 |
| Bus lists are numbered frozen copies (BL-…), never deleted, with the travellers without a bus at the end | A list handed to a driver must stay as it was; the missing names are what the guide checks | Say so | 2026-12-15 |
| Printed lists carry names, file, group and seat, never a phone or document number | The list stays with an outside company's drivers | Say which field to add | 2026-12-15 |
| A stay with buses cannot be deleted; duplicating a departure does not copy its buses; 30 buses at most per departure | Buses would lose their part of the trip; coaches are hired again each time; the limit guards against mistakes | Say so | 2026-12-15 |
| Buses have their own page reached from the departure ("Bus et places") | The departure page is already long | Say so | 2026-12-15 |

## Departure day

| Decision | Why | To overrule | When |
|---|---|---|---|
| Departure day has its own right, `departures.field`, given to the owner, director, branch manager, operations and guide roles; reading the page needs only `departures.read` | A guide marks roll calls, hand-overs and permits without the right to change the departure, its prices or its files | Change the roles in Paramètres | 2026-12-15 |
| Passports are not a hand-over item; who holds each passport is shown read-only from the visa desk | Passport custody already has its own movements and slips; two records could disagree | Say so | 2026-12-15 |
| A hand-over is cancelled, never deleted, with its own journal line | What a traveller received may be needed after a complaint | Say so | 2026-12-15 |
| The list of who is expected at a roll call is fixed when it starts; a bus call is in seat order | A guide counting heads needs a list that does not move; a later traveller belongs to the next call | Say so | 2026-12-15 |
| A mark keeps the time it was made on the phone (at most 5 minutes ahead, 48 hours behind), and an older mark never replaces a newer one | A mark sent late after a weak connection must not read as late, nor undo a colleague's later correction | Say so | 2026-12-15 |
| Marks waiting for the connection stay in the page's memory only, never in the phone's storage; leaving asks first | The quick lock must leave no names behind; working with no connection at all is the offline app | Say so | 2026-12-15 |
| Nusuk permit times are typed by hand in Saudi time, as Nusuk shows them; no link to Nusuk | Nusuk access needs the agency's own account; copying the slot as shown avoids a time-zone error | Give a Nusuk access to connect | 2026-12-15 |
| The room shown is from the newest rooming plan of the stay that is not superseded, marked "provisoire" while it is a draft | The guide needs the room before the plan is final, and must know it can change | Say so | 2026-12-15 |
| Nothing is recorded once the departure is completed or cancelled; everything stays readable | Same lock as rooming, buses and the pack | Say so | 2026-12-15 |
| At most 10 meetings and 300 roll calls per departure | Room for a long trip; a mistake cannot fill the database | Say so | 2026-12-15 |
| The page has its own address reached from the departure ("Jour du départ"), made for a phone, with the open tab and roll call in the address | The departure page is already long; a reload or a shared link lands on the same place | Say so | 2026-12-15 |

## Working offline

| Decision | Why | To overrule | When |
|---|---|---|---|
| A payment taken offline gets a provisional number from the device's own series (`ABCDE-1`…) and the agency's legal, gapless number when it reaches the server; both are kept and printed | The legal series cannot have gaps or duplicates; the customer still leaves with a numbered receipt | Say so | 2026-12-15 |
| The provisional number travels as a header, not in the payment's body | The money rules are checked once, the same way online and offline | Say so | 2026-12-15 |
| A device is one sign-in on one browser, revoked at sign-out; at most 10 live per user; unseen for 45 days, revoked | A lost or shared computer stops working by itself | Say so | 2026-12-15 |
| What the device keeps is sealed with a key held only by the open window (since 2026-12-23 its session-storage copy is itself sealed with a secret kept in memory); reopening another window or a restarted browser needs one sign-in with the connection | Someone who takes the laptop reads nothing; the cost is that a browser closed during a cut waits for the internet | Say so | 2026-12-15 |
| An edit made offline is kept only for a record read on the device, with its version; a clash shows both values and the user chooses | Two people editing the same customer during a cut must not overwrite each other in silence | Say so | 2026-12-15 |
| Another user's store on the same browser is deleted at sign-in unless their changes still wait | No colleague's data kept longer than needed, no money taken lost | Say so | 2026-12-15 |
| Work done offline more than 30 days ago or more than 5 minutes in the future is refused | A payment that late belongs to a closed cash session; a clock ahead dates work wrongly | Say so | 2026-12-15 |
| A file's price asked while connected is shown offline only for the same choice | A price shown offline must be one the server gave for exactly that choice | Say so | 2026-12-15 |
| Giving up a waiting change needs the connection and writes a journal line first | A provisional receipt must never disappear without a trace | Say so | 2026-12-15 |
| Costs, margins, commissions, totals and summaries are never kept on the device | They are the most sensitive figures and must be the figures of the moment | Say so | 2026-12-15 |
| Confirming seats or rooms, rooming, voiding, refunds and the rest wait for the connection and say so | Done on two devices offline, the same seat, bed or amount could be counted twice | Say so | 2026-12-15 |
| Icons are PNG files drawn once and committed, with no new library | Phones need PNG icons to install the application; no new dependency | Say so | 2026-12-15 |
| The device's storage in a real browser (IndexedDB) is not tested; the tests use the same engine on an in-memory store | Testing it needs a new library or a real browser, neither on the build machine | Allow a test library or a real browser | 2026-12-15 |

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

## Visa papers

| Decision | Why | To overrule | When |
|---|---|---|---|
| The group's e-visas are printed from one page (the list, then each picture e-visa on its own page) and downloaded as one zip in list order, not merged into one PDF | Merging PDFs needs a PDF library, a new dependency that needs the owner's yes; a browser cannot print PDFs inside a page | Say yes to a PDF library | 2026-12-15 |
| A dropped e-visa is filed only by a passport number of the group, found in its file name, then in the PDF's text; none or several, and it comes back with the reason; a bulk drop never replaces a file a case already has | A visa filed on the wrong pilgrim is worse than one filed by hand | Say so | 2026-12-15 |
| An e-visa is kept only on a submitted or approved case | Before the request there is no visa; on a refused or cancelled case a file would mislead | Say so | 2026-12-15 |
| The board warns of a granted visa without its file for Umrah only, until the pilgrim entered or the departure left | Saudi e-visas always come as a file; other visas are often in the passport | Say which kinds | 2026-12-15 |
| For Saudi Arabia any vaccination document is read as the meningitis certificate: at least 10 days before the arrival day (the departure day) and valid that day; without its own end date it lasts 3 years by default | The rule in the brief; the length depends on the vaccine, which the certificate rarely names, so the default is the shorter one | Setting (1 to 10 years), or say so | 2026-12-15 |
| One travel insurance per traveller, kept by the visa desk (`visa.write`), with its certificate; the 30 000 euro Schengen minimum is checked only for an amount in euros | No exchange rate is kept; a wrong conversion would pass or refuse the wrong policy | Say so | 2026-12-15 |
| One booked visa centre appointment per case at a time, for every visa but Umrah; attended or missed only once the day has come; the history stays | Centres book one appointment at a time; Umrah has no visa centre | Say so | 2026-12-15 |
| The Nusuk file is one line per traveller who travels, in our column order, as CSV (semicolon, UTF-8) | Nusuk's import format is not public | Send a real Nusuk export or template | 2026-12-15 |

## The quick lock

| Decision | Why | To overrule | When |
|---|---|---|---|
| The quick lock was built as soon as the owner asked for it (2026-12-14 19:09 UTC), before reading a passport from a photo and before next steps 10 to 14 | It is the owner's newest request, it protects customers' data and it is small; the order of steps 7 to 14 is otherwise unchanged | Say so | 2026-12-14 |
| The lock covers both the agencies' application and the back office | The owner works in both, and the back office shows every agency | Say so | 2026-12-14 |
| The lock is held by the server, for one session: while it is locked every request of that session is refused (423 `session_locked`) except lock, unlock and sign-out; the user's other devices keep working | The owner's words were that someone who searches the laptop must find nothing; a cover drawn by the page alone is lifted with a reload or the browser's tools | None needed | 2026-12-14 |
| On lock the pages are removed from the browser's memory and the data already loaded is thrown away, not hidden; what was being typed on the open page and not saved is lost | Hidden data is still readable with the browser's tools; losing an unsaved form is the price of nothing being left | Ask for drafts to be kept: they would then stay in the browser while it is locked | 2026-12-14 |
| The lock screen is an empty white page: no product name, no logo, no user name, a neutral tab title, a blank tab icon and the site's bare address; the password box is invisible until a key or a click and fades again after 30 seconds | The owner asked that the screen should not even say which software is in use | Say what the screen should show | 2026-12-14 |
| Only the account's password opens the lock, in the back office too (no authenticator code); five wrong passwords end the session and the sign-in page comes back; wrong passwords count with the sign-in attempts and are written in the journal | The lock must be quick to open for its owner many times a day; the authenticator already guards the sign-in, and five tries stop guessing | Ask for the authenticator code at the back office lock, or another number of tries | 2026-12-14 |
| Three ways to lock: Ctrl + Shift + L (Cmd + Shift + L on a Mac), a padlock in the top bar, "Verrouiller" in the account menu; no key alone, such as Escape, locks | A key alone would lock in the middle of typing; the same shortcut in both applications is one thing to remember | Name another shortcut | 2026-12-14 |
| The automatic lock is an agency setting, `idle_lock_minutes`: 10 by default, 0 for never, 240 at most; the back office is fixed at 10 minutes; the server locks by itself 2 minutes after that time if the browser did not | The day somebody forgets to lock is the day it matters; an agency with a counter open all day may want longer, the back office has no reason to | Setting (agencies); say so for the back office | 2026-12-14 |
| Every tab of the same browser locks and unlocks together, and a page opened while the session is locked starts on the lock screen | One forgotten tab would show what the lock hides | None needed | 2026-12-14 |
| After the password the user is back on the same page; after a reload while locked, on the home page | The address of the page is hidden while locked, so a reload no longer knows it | None needed | 2026-12-14 |
| The lock does not close the tab or send it to an empty page, and it does not clear the browser's history or downloaded files | A page cannot do the second, and the first could not be tested on the build machine; the limits are written in docs/build/PROGRESS.md (step 15) and the laptop's own lock covers them | None: use the laptop's lock as well (Windows key + L) | 2026-12-14 |

## Encryption, sign-in at every launch, and the shared back office

Taken on 2026-12-23, after the owner asked for the whole build to be finished without questions.

| Decision | Why | To overrule | When |
|---|---|---|---|
| Nothing hides the application from an expert who examines the device; the data is encrypted and the password is asked at every launch | Hiding does not stop an expert; encryption leaves nothing to read | Not offered | 2026-12-23 |
| Uploaded files, stored secrets and backups are encrypted by the program with one `DATA_KEY`; a server does not start in production without it | A copied folder or backup must be useless alone | None: only the owner holds the key | 2026-12-23 |
| The database's rows are protected by an encrypted volume the owner creates (`voyage-volume`), not column by column | Encrypted columns could no longer be searched, sorted or added up | Say which fields; searching on them is lost | 2026-12-23 |
| The passphrase of the volume is typed after each restart and stored nowhere | Stored on the server, it would be taken with the disk | Say so; the site then starts alone and a stolen disk opens | 2026-12-23 |
| Closing the application ends its access: the cookie alone opens nothing, a second key lives in the page's memory only | A browser may bring a cookie back after a restart | Say so | 2026-12-23 |
| Reloading keeps the agencies' application open; reloading the back office asks for the password | The back office has no service worker to hand the key over, and it sees every agency | Say so | 2026-12-23 |
| `voyage` opens the installed browser with a profile of its own, and is not a separate program | No installer to sign, nothing else to update, same code everywhere | Say so for a packaged desktop program | 2026-12-23 |
| Alt + Space and Cmd + Space also lock, beside Ctrl + Shift + L | The owner asked for them; Windows and macOS usually keep them for themselves, so the first shortcut stays | Say so | 2026-12-23 |
| The shared back office's door is off until its key is set, answers on the back office name only, and cannot close an agency or reset a password | A stolen key must do as little harm as possible | Say so | 2026-12-23 |
| What the shared back office does follows the same rules as Voyage's own and is journalled as "BrandHub OS" | One set of rules, one history | None needed | 2026-12-23 |
| A receipt's amount is checked by the database as well as by the program | A mistake in a later version must not write a wrong receipt | None needed | 2026-12-23 |
| Pages load when opened, and all of them are stored in the background for offline use | The first opening is lighter and offline work still reaches every page | Say so | 2026-12-23 |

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
| A plan's active users and active branches are real limits: adding one beyond the plan, or switching one back on, is refused. What already exists is never switched off | Seats are what a plan sells, and a refusal at the moment of adding is the only one that costs the agency no work | Remove the two `assertPlanSeat` calls in the settings module | 2026-12-14 |
| Files per month are counted and shown to the agency and to BrandHub, never refused | Refusing a sale in the middle of the month would cost the agency a customer because of a billing matter | Add the refusal in bookings creation using `planUsage` from `src/domain/plan-limits.ts` | 2026-12-14 |
| The limits are those of the period the back office shows. An ended period keeps its limits until the next one is written; no plan at all means no limit. Simultaneous additions are put in line by a database lock | A late renewal entry must never lock an agency out or free it of every limit | Say so | 2026-12-14 |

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
| Pages without sign-in are declared by a screen module (`publicRoutes`). The first word of their address must be their own and none of the application's; anything else is left out | The review form belongs to the quality module, and the rule keeps a mistake in one module from opening the application to people who are not signed in | Say so | 2026-12-14 |
| The review form is `/avis/<token>` and an agency's published reviews are `/agences/<slug>/avis`, on the agencies' host name. The form speaks the language of the visitor's browser | The traveller reads it on their own phone | Say so | 2026-12-14 |
| The public reviews page is reached by its link only: the whole application tells search engines not to list it | The application is a work tool; listing it would put sign-in pages in search results | Serve the reviews page with its own `index` line, or show the reviews on the agency's own website from `GET /api/public/agencies/<slug>/reviews` | 2026-12-14 |
| The system sends no review link itself: the screen shows each link once with a prepared message and the agent sends it by hand. A link not copied is replaced by inviting the traveller again. A repeated request never makes a second link | Sending needs a WhatsApp, SMS or mail account the owner has not opened; the server keeps only the link's fingerprint, so a stolen database gives no working link | Open a sending account and ask for the sending to be built | 2026-12-14 |
| A public page still lets the application ask "who is signed in" and does not wait for the answer | Skipping it would mean a second start-up path for two pages; the request costs nothing and shows nothing | Say so | 2026-12-14 |

## Hosting

| Decision | Why | To overrule | When |
|---|---|---|---|
| The nginx files of the hosting package listen on IPv4 only | The hosting steps add no AAAA (IPv6) record, because the rule that keeps the back office private compares IPv4 addresses; and a `listen [::]` line stops nginx from starting on a server whose IPv6 is switched off | Add the two `listen [::]` lines and an IPv6 entry to the allow rule together | 2026-12-14 |
| The hosting rehearsal used Ubuntu's own nginx and Caddy packages, with test certificates made on the spot | The build machine has no public name. [HOSTING.md](HOSTING.md) keeps installing Caddy from its own repository and says in its "not tried" table that those lines were not run | Nothing to overrule: it is a limit of the rehearsal | 2026-12-14 |
| At every start the program checks that the database still has the role `voyage_tenant`, the right to switch to it and one protection rule per agency table, and stops with a sentence that says what to run if not | A backup restored into a new PostgreSQL without that role comes back with every row and no rule between agencies. Found in the Docker test: the program started, said "healthy" and failed on every agency request without saying why | Remove the call to `assertTenantSecurity` in `apps/server/src/main.ts` | 2026-12-14 |
| The Docker path has its own backup script (`deploy/docker/backup.sh`) and its own restore, update and change-of-address steps in [HOSTING.md](HOSTING.md) | The Docker section had one `pg_dump` line and nothing for the uploaded files; its restore, tried on the build machine, failed without the role | Nothing to overrule: it adds what was missing | 2026-12-14 |
| The Dockerfile has no `# syntax=` line | That line downloads a fourth image at every build and the file needs nothing from it | Put the line back as the first line of `deploy/docker/Dockerfile` | 2026-12-14 |

## Documentation

| Decision | Why | To overrule | When |
|---|---|---|---|
| [SCHEMA.md](SCHEMA.md) is written by a command (`npm run schema-doc`) from a migrated database. Only the one-line purpose of each table is written by hand. A test fails while the file and the database disagree | A hand-written description of 75 tables goes stale at the first migration. This way the file says what the schema is, and a new table cannot be added without saying what it is for | Delete the test and edit the file by hand | 2026-12-14 |
| The overall percent in [build/PROGRESS.md](build/PROGRESS.md) leaves out the eight features added on 2026-12-13 and says beside it how many of the eight are done | The owner has been given the figure on that basis since 87%; changing the base in the middle would make two figures that cannot be compared | Say so, and the figure is counted over everything | 2026-12-14 |

## Checks on real machines

| Decision | Why | To overrule | When |
|---|---|---|---|
| The checks in a real browser, on Windows, on macOS and on a real encrypted volume run on GitHub's free machines, started by hand, never at each change | The build machine can do none of the four. The repository is public, so the log and the pictures can be read by others: they hold only the invented demonstration agency, and the run has no secret and may only read | Add a `push:` trigger to `.github/workflows/real-checks.yml` | 2026-12-24 |
| Playwright drives the Google Chrome that is already on GitHub's machine, from `checks/` with its own lock file, outside the workspaces | No browser is downloaded, and nothing of it reaches the program or its release | Install another browser in the workflow and add it to `checks/playwright.config.mjs` | 2026-12-24 |
| On a phone, a printed document keeps its paper width and slides sideways inside the page | Squeezing a rooming list or a badge into 390 points makes it unreadable, and the paper must not change | The `overflow-x` rule in `packages/ui/src/styles/print.css` | 2026-12-24 |
