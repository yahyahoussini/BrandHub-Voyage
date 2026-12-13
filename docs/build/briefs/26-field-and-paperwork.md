# Brief 26: the field side and the paperwork

The owner asked (2026-12-13) that the app cover everything an agency prints and handles for a pilgrim or traveller, from the papers to the badges. A map of the whole process, step by step, showed the office side built and the field side missing. Follow WORKER-RULES.md and docs/ENGINEERING.md. Every printout: A4 sheets for a whole departure at once, one per traveller where it applies, Arabic (right to left) and French at least, the agency's letterhead from settings, printed from a frozen copy like the other documents. Check the exact content of badges and tags with a real agency before calling them final; until then make the fields settings.

## A. Pilgrim pack printing
- Badge / ID card per traveller: photo, name in Latin and Arabic, departure code, group, hotel per city with address, guide name and phone, agency phone, emergency phone. A QR code that opens a public contact page of the agency for that departure (no passport, visa or personal data in the code or on that page).
- Luggage tags: name, group, hotel, agency phone. Several per traveller.
- Day-by-day programme booklet per departure: days, flights, hotels with addresses, visits (ziyarat), useful phones, advice set by the agency.

## B. Passports and photos
- Read the passport's machine-readable strip from a photo or scan, in the browser, with no outside service; fill the person and the passport, show what was read for a person to confirm.
- Take or upload the traveller's photo and crop it to the visa format (white background check as a warning, not a block).
- Storage place of each held passport (box, shelf) as a field with a list; one hand-over slip for a family or a group in one action.

## C. Visa papers
- Attach the e-visa PDF to each visa case; bulk upload matched by passport number; print all visas of a departure.
- A file of a departure's pilgrims ready to load into Nusuk: copy the exact columns from a real agency's export before building; until then, CSV with the fields the visa module holds.
- Vaccination: meningitis ACWY certificate date at least 10 days before arrival in Saudi Arabia, and still valid (agency settings for validity years); warnings on the checklist.
- Insurance certificate per traveller (insurer, policy number, dates, attachment) for trips abroad.
- Visa centre appointment for Schengen and other visas: centre, date, time, documents brought, outcome.

## D. Buses and seats
- Buses per departure and per stay leg: company, plate or number, capacity, driver and phone, guide.
- Seat or bus assignment per traveller, families together; printed bus lists.

## E. Departure day and the guide on the phone
- Meeting before departure: invitation, attendance, documents and badges handed over (per traveller, with time and who handed them).
- Airport roll call and bus roll call on a phone screen made for one hand: who is here, who is missing, call buttons.
- Room numbers per traveller from the rooming board; Nusuk permit slots (Rawdah, Umrah) per pilgrim as recorded times.
- Uses the guide role; works with a weak connection (reads from the offline copy if step 7 is built).

## F. WhatsApp buttons
- Buttons that open WhatsApp with a message ready (wa.me link): missing papers, balance due, meeting invitation, programme, visa ready. Text per language set by the agency. No provider account; each message sent is recorded on the person's history as "opened by <user>".

## G. Excel import
- Import customers (persons, families, phones, passports) and a departure's traveller list from an Excel or CSV file, as agencies keep them today.
- Column mapping screen with a saved mapping per agency, a preview with each row's problems (missing sex, bad date, duplicate person found by passport, CIN or phone), and nothing written until a person confirms.
- Duplicates are offered for merging, never created twice. One audit line per import with the file name and counts; the file kept as an attachment.
- Three languages, tests with real-looking (fictional) files, including Arabic names and dates written in several ways.
