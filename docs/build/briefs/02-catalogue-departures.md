# Brief 02 — server modules: catalogue, departures

Own: apps/server/src/modules/catalogue/**, apps/server/src/modules/departures/**, tests test/catalogue*.test.ts, test/departures*.test.ts.
Read first: db/migrations/0003_catalogue.sql, 0004_departures.sql, 0011_views.sql (v_departure_summary), 0006 (document_requirement, to copy on duplicate),
packages/shared/src/enums.ts, core/{http,db,errors}.ts, test/helpers.ts (makeDeparture shows the shape of a complete Umrah departure).

## catalogue (catalogue.read / catalogue.write)
- /suppliers: CRUD + archive (is_active). Kinds from SUPPLIER_KINDS (airline, hotel, ground agent, saudi_umrah_company, visa agent, transport, insurer, guide…).
  List filter by kind, q, active. A supplier that is referenced is archived, not deleted.
- /supplier-contracts: CRUD under a supplier (kind incl. `nusuk_agent`: the agency's contract with a Saudi Umrah company for a season; reference, season_label,
  valid_from/to, status). GET /supplier-contracts?kind=nusuk_agent&valid_on=date for pickers.
- /hotels: CRUD + archive; filter by city; distance to the Haram in metres for Makkah/Madinah; link to the supplier that sells it when known.
- /services: the agency's price list of single services (visa, transfer, insurance, ticketing fee…) with default price, default cost, VAT regime. CRUD + archive.

## departures (departures.read / departures.write; costs are another module's — do not build /departures/:id/costs or /pnl or rooming)
- GET /departures: list with filters kind, status, from/to (departs_on), q (code, name), with numbers from v_departure_summary and seats left
  (capacity − confirmed beds − beds held by unexpired options; compute options from booking/booking_traveller directly).
- POST /departures, GET /departures/:id (departure + tiers + stays + flights + prices + extras + inventory + staff + summary + `readiness`), PATCH.
- Tiers: add/patch/delete (delete refused when bookings use it). Stays: add/patch/delete/reorder; check_in/check_out inside the trip, no overlapping stays for
  the same tier scope, nights computed. Flights: add/patch/delete (direction outbound/inbound/internal, airline, number, airports, times, baggage, PNR group ref).
- Prices: PUT /departures/:id/prices replaces the grid in one go: cells { tier_id, pax_type, occupancy, price_minor }; occupancy 0 only for child_no_bed and
  infant; a cell that is absent is "not sold". Also PATCH for one cell. GET gives the grid shaped for a screen: tiers × occupancies 1–6 for adults, plus the
  child and infant rows. Changing a price never touches existing bookings (they keep the price they were sold at).
- Extras (optional paid items: wheelchair, extra night, excursion, Kaaba-view supplement…): CRUD.
- Room inventory per stay and room size: PUT /departures/:id/inventory (rooms_count, rooms_released), with release date notes.
- Staff: assign users or named guides (role guide/leader/religious_guide…).
- Status: POST /departures/:id/status { to }. draft → open → closed → departed → completed; cancelled from draft/open/closed with a reason, refused while
  confirmed bookings exist (`has_confirmed_bookings`) unless they are all cancelled first. Opening needs: dates, at least one tier, at least one adult price,
  capacity > 0 (`not_ready`, with the list). `readiness` (never blocking a draft) reports as items { code, ok, message }: tiers, prices, stays cover the trip,
  flights both ways, room inventory, and for Umrah: Saudi company chosen, Nusuk contract valid on the travel dates, visa deadline set.
- POST /departures/:id/duplicate { code, departs_on } → copies everything except bookings, shifting stay/flight dates and deadlines by the same number of
  days, status draft, and copies the departure's document requirements.
- Deleting a departure: only a draft without bookings.

Tests: grid replace and screen shape, every refusal, status machine incl. readiness, duplicate (dates shifted correctly), seats-left arithmetic with a
confirmed booking and an unexpired option (use makeBooking and direct SQL to set an option), permissions (sales_agent may read but not write), isolation.
