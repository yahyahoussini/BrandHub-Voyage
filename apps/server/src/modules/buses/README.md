# Buses (coaches and seats)

The coaches that carry a departure's travellers: in Saudi Arabia the transport company sends one or more buses for the airport transfers, the trip between Makkah and Madinah and the visits; a group tour has its coach for the whole trip. The agency records each bus, who rides it, and prints **bus lists** for the drivers, the guides and the transport company.

A bus serves either **the whole trip** (`stay_id` null) or **one stay** of the departure (the Makkah stay, the Madinah stay…). These are the **legs** of the trip. A traveller rides **one bus per leg**: a whole-trip bus counts for every leg, so a traveller on it cannot also ride a stay bus, and the other way round. A stay bus takes only the travellers who sleep in that stay: a stay for one package tier (the comfort hotel in Makkah) takes only that tier's travellers.

Seat numbers are optional. A traveller put on a bus gets the lowest free seat; the agency may change, swap or clear numbers. The `capacity` is the number of passenger seats (the driver and the guide are not counted).

Printing works from a **bus list**: a numbered, frozen copy of every bus with its passengers, made when the agency issues it. A later change to the buses never changes a list already printed; the agency issues a new one. Lists are never deleted.

Only travellers who really travel count: an active traveller of a confirmed or completed booking. A traveller who cancels leaves their bus: their seat is freed at the next change of the departure's buses, and they are never shown or printed.

All addresses are under `/api`. Errors are `{ error: { code, message, details } }`: 400 `validation`, 403 `forbidden`, 404 `not_found`, 422 with one of the codes below. A user limited to branches gets 404 for a departure of another branch. Nothing can be written once the departure is `completed` or `cancelled` (422 `departure_locked`).

## Endpoints

| Method | Address | Permission | Body | Answers |
|---|---|---|---|---|
| GET | `/departures/:id/buses` | departures.read | — | `{ departure, stays, buses: [Bus], travellers, staff, lists }` (see below) |
| POST | `/departures/:id/buses` | departures.write | `label` (1–40), `label_ar?` (≤ 40), `stay_id?` (a stay of this departure, null = whole trip), `capacity` (1–90), `company?` (≤ 120), `plate?` (≤ 20), `driver_name?` (≤ 120), `driver_phone?` (3–30, digits, spaces, `+ ( ) . -`), `guide_staff_id?` (a staff assignment of this departure), `notes?` (≤ 1000), `sort_order?` | Bus (201). 422 `bus_label_taken`, `stay_not_on_departure`, `guide_not_on_departure`, `too_many_buses` (30 at most) |
| PATCH | `/departures/:id/buses/:busId` | departures.write | any field of POST | Bus. Same codes, and `capacity_below_passengers` (details `passenger_count`), `capacity_below_seats` (details `highest_seat`), `bus_not_empty` when the leg changes while travellers ride it |
| DELETE | `/departures/:id/buses/:busId` | departures.write | — | `{ ok: true }`. 422 `bus_not_empty` |
| POST | `/departures/:id/buses/:busId/passengers` | departures.write | `traveller_ids` (1–1000 booking travellers), `move?` | Bus. Seats given lowest free first, in the order sent; travellers already on this bus are left as they are. 422 `traveller_not_on_departure`, `not_on_this_leg`, `already_on_a_bus` (details `traveller_ids`; with `move: true` they are taken off that other bus instead), `bus_full` (details `capacity`, `free`, `asked`) |
| POST | `/departures/:id/buses/:busId/remove` | departures.write | `traveller_ids` | Bus and `removed` (how many were on it) |
| PUT | `/departures/:id/buses/:busId/seats` | departures.write | `seats`: 1–90 of `{ traveller_id, seat_no }` (`seat_no` 1–90 or null) | Bus. Two travellers may swap in one request. 422 `traveller_not_on_bus`, `seat_out_of_range` (details `capacity`), `seat_twice`, `seat_taken` (by a passenger not in the request) |
| POST | `/departures/:id/buses/fill` | departures.write | `stay_id` (null = the whole-trip buses) | `{ ok, boarded, already_placed, left_out: [{ booking_id, booking_ref, travellers, names }] }`. 422 `no_buses_on_leg`, `stay_not_on_departure` |
| GET | `/departures/:id/bus-lists` | departures.read | — | `{ items: [IssuedList] }`, newest first |
| POST | `/departures/:id/bus-lists` | departures.write | `{}` | BusList (201): number `BL-…` from the agency's sequence, frozen snapshot. 422 `no_buses` |
| GET | `/bus-lists/:id` | departures.read | — | BusList |

**Filling** places the travellers of one leg who ride no bus on it yet, one booking file at a time (a family is never split), in the order of the lists (group, booking file, the lead traveller and adults first), each file in the first bus, in bus order, with room for all of it. Files that fit nowhere whole are left out and named in the answer; the agency places them by hand.

`Bus`: `{ id, departure_id, stay_id, stay_city, stay_check_in, stay_check_out, label, label_ar, company, plate, capacity, driver_name, driver_phone, guide_staff_id, guide_name, guide_role, guide_phone, notes, sort_order, passenger_count, passengers: [{ traveller_id, seat_no }] }`, passengers by seat number (no number last).

On the page: `stays`: `{ id, seq, city, check_in, check_out, tier_id, tier_name, hotel_name }`. `travellers`: `{ id, booking_id, booking_ref, pax_type, first_name, last_name, first_name_ar, last_name_ar, tier_id, tier_name, group_id, group_name, stay_ids (the stays they sleep in), rides: [{ bus_id, stay_id, seat_no }] }`, never a document number or a phone. `staff`: `{ id, role, phone, name }`. `lists`: IssuedList.

`IssuedList`: `{ id, number, issued_at, bus_count, traveller_count, issued_by_name }`. `BusList`: IssuedList, `departure_id` and `snapshot`: `{ number, issued_at, issued_by_name, agency (identity and letterhead), departure (code, kind, titles, dates, meeting point), buses: [{ label, label_ar, stay_city, stay_check_in, stay_check_out, company, plate, capacity, driver_name, driver_phone, guide: { name, role, phone } | null, notes, passengers: [{ seat_no, names in both letters, booking_ref, group_name(_ar), pax_type }] }], unplaced: [{ stay_id, city, travellers }] }`. `unplaced` names, for each leg that has buses, the travellers who ride none of them, so nobody is forgotten at the hotel door.

## Journal

`departure.bus_created|bus_updated|bus_deleted`, `departure.bus_boarded|bus_unboarded|bus_seats_changed`, `departure.buses_filled` on the departure; `bus_list.issued` on the list.

## Tables

`departure_bus`, `bus_seat`, `bus_list_document` (migration `0260_buses.sql`). A list row cannot be deleted, even by the agency's own database role. Deleting a stay that has buses is refused (`stay_has_buses`, departures module); deleting a package tier deletes its stays, their buses and their seats with it. Duplicating a departure for next season does not copy its buses: the transport company sends new ones.
