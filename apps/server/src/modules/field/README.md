# Field (the departure day and the guide on the phone)

What the agency and its guide do around the departure itself: the **meetings** with the travellers before the trip and who came, the **items handed** to each traveller (badge, luggage tags, booklet, e-visa copy, ticket, insurance certificate, kit), the **roll calls** at the airport, on a bus or at a hotel door, and each pilgrim's **Nusuk permit slots** (Rawdah, Umrah). The page also gives the guide, for each traveller, the phones, the room number of each stay (from the rooming board), the bus and seat, and who holds the passport (from its custody record, which the visa desk keeps).

Reading needs `departures.read`. Writing needs `departures.field`, a right of its own so that a guide can do the departure day without being able to change the departure: the guide, operations, branch manager, director and owner roles have it. Nothing can be written once the departure is `completed` or `cancelled` (422 `departure_locked`). A user limited to branches gets 404 for a departure of another branch, and for its roll calls.

Only travellers who really travel count: an active traveller of a confirmed or completed booking.

**Times sent late.** A phone on a weak connection keeps its marks and sends them when it can, each with `at`, the time it was made. That time is kept when it is within the last 48 hours and not more than 5 minutes ahead of the server (422 `time_out_of_range` otherwise); without `at`, the server's time is used. On a roll call an older mark never overwrites a newer one: it is answered in `kept_newer`.

All addresses are under `/api`. Errors are `{ error: { code, message, details } }`: 400 `validation`, 403 `forbidden`, 404 `not_found`, 422 with one of the codes below.

## Endpoints

| Method | Address | Permission | Body | Answers |
|---|---|---|---|---|
| GET | `/departures/:id/field` | departures.read | — | The page (see below) |
| POST | `/departures/:id/meetings` | departures.field | `meeting_date`, `meeting_time` (HH:MM), `place` (1–200), `notes?` (≤ 1000) | Meeting. 422 `meeting_after_return`, `too_many_meetings` (10 at most) |
| PATCH | `/departures/:id/meetings/:partId` | departures.field | any field of POST | Meeting |
| DELETE | `/departures/:id/meetings/:partId` | departures.field | — | `{ ok: true }`. 422 `meeting_has_attendance` (clear the marks first) |
| PUT | `/departures/:id/meetings/:partId/attendance` | departures.field | `marks`: 1–500 of `{ traveller_id, status: present\|absent\|excused\|null, at? }` (null clears the mark) | Meeting and `changed`. 422 `traveller_not_on_departure` (details `traveller_ids`), `time_out_of_range` |
| POST | `/departures/:id/handovers` | departures.field | `traveller_ids` (1–500), `item` (`badge`, `luggage_tags`, `booklet`, `evisa_copy`, `ticket`, `insurance_certificate`, `kit`, `other`), `label` (1–80, required for `other`), `note?` (≤ 500), `at?` | `{ handed, already_handed: [{ traveller_id, name }], items: [Handover] }`. A traveller who already has the same item (same label for `other`, any case) is skipped and named. 422 `traveller_not_on_departure`, `time_out_of_range` |
| POST | `/departures/:id/handovers/:partId/cancel` | departures.field | `reason?` (≤ 300) | `{ ok: true }`. 422 `handover_cancelled`. A hand-over is never deleted |
| POST | `/departures/:id/roll-calls` | departures.field | `kind` (`airport`, `bus`, `hotel`, `other`), `label` (1–80), `bus_id` (required for `bus`), `stay_id?` (only for `hotel`: those who sleep in that stay), `group_id?` (not for `bus`) | RollCall. The expected list is frozen now. 422 `bus_not_on_departure`, `stay_not_on_departure`, `group_not_on_departure`, `stay_only_for_hotel`, `group_with_bus`, `nobody_expected`, `too_many_roll_calls` (300 at most) |
| GET | `/roll-calls/:id` | departures.read | — | RollCall |
| POST | `/roll-calls/:id/marks` | departures.field | `marks`: 1–500 of `{ traveller_id, status: waiting\|here\|absent, at? }` | RollCall, `changed`, `kept_newer` (traveller ids whose newer mark was kept). 422 `roll_call_closed`, `traveller_not_on_call`, `time_out_of_range` |
| POST | `/roll-calls/:id/close` | departures.field | — | RollCall. 422 `roll_call_already_closed` |
| POST | `/departures/:id/permits` | departures.field | `traveller_ids` (1–500), `kind` (`rawdah`, `umrah`), `slot_date`, `slot_time`, `end_time?` (after `slot_time`), `reference?` (≤ 60), `notes?` (≤ 300) | `{ recorded, items: [Permit] }`. 422 `permit_outside_trip` (details `departs_on`, `returns_on`), `permit_taken` (details `names`, `traveller_ids`) |
| PATCH | `/departures/:id/permits/:partId` | departures.field | any field of POST but `traveller_ids` | Permit. 422 `permit_outside_trip`, `permit_taken`, `end_before_start` |
| DELETE | `/departures/:id/permits/:partId` | departures.field | — | `{ ok: true }` |

The page: `{ departure: { id, code, title, title_ar, kind, status, departs_on, returns_on, meeting_point }, stays: [{ id, seq, city, check_in, check_out, hotel_name }], groups: [{ id, name, name_ar }], buses: [{ id, label, label_ar, stay_id, capacity }], travellers, meetings: [Meeting], attendance: [{ meeting_id, traveller_id, status, marked_at, marked_by_name }], handovers: [Handover] (standing ones), roll_calls: [RollCallSummary] (newest first), permits: [Permit], can_write }`.

A traveller: `{ id, person_id, booking_id, booking_ref, pax_type, is_lead, sex, first_name, last_name, first_name_ar, last_name_ar, group_id, group_name, group_name_ar, phone, file_phone, file_contact (the booking's customer when it is someone else, for a child without a phone), stay_ids, rooms: [{ stay_id, room, floor, plan_status }], rides: [{ bus_id, seat_no, stay_id }], passport: { holder, last_action, last_at } | null }`. `room` is the hotel's room number when the rooming board has it, otherwise the board's room name, from the latest plan of each stay that is not superseded; `plan_status` says whether it may still change. No document number is given.

`Meeting`: `{ id, departure_id, meeting_date, meeting_time, place, notes, created_at, updated_at, present, absent, excused }`. `Handover`: `{ id, traveller_id, item, label, note, handed_at, handed_by_name }`. `Permit`: `{ id, traveller_id, kind, slot_date, slot_time, end_time, reference, notes }`, times in Saudi local time as Nusuk shows them. `RollCallSummary`: `{ id, kind, label, bus_id, started_at, closed_at, started_by_name, expected, here, absent }`. `RollCall`: the summary and `departure_id`, `closed_by_name`, `entries: [{ traveller_id, status, marked_at, marked_by_name, sort_order, booking_ref, pax_type, is_lead, names in both letters, phone, file_phone, file_contact, group_name, group_name_ar, seat_no }]`. A bus roll call lists the travellers by seat, those without a number last.

## Journal

| Action | When |
|---|---|
| `departure.meeting_created` / `meeting_updated` / `meeting_deleted` | A meeting is planned, changed (from and to) or removed |
| `departure.attendance_marked` | Attendance marks of one request, with each change |
| `departure.items_handed` | Items handed in one request, with the travellers |
| `departure.handover_cancelled` | A hand-over is cancelled, with the reason |
| `departure.roll_call_started` / `roll_call_marked` / `roll_call_closed` | A roll call starts (how many expected), marks of one request, the close (who was not there) |
| `departure.permits_recorded` / `permit_updated` / `permit_deleted` | Nusuk permit slots recorded for several pilgrims, one changed, one removed |

## Tables

`departure_meeting`, `meeting_attendance`, `field_handover` (never deleted), `roll_call`, `roll_call_entry`, `nusuk_permit` (migration `0270_departure_day.sql`). Room numbers, bus seats and passport custody are read from their own tables, never copied.
