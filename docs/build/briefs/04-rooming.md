# Brief 04 — server module: rooming ("who sleeps with whom")

Own: apps/server/src/modules/rooming/**, tests test/rooming*.test.ts.
Read first: db/migrations/0007_rooming.sql (its header lists the six rules), 0004 (departure_stay, departure_room_inventory, departure_tier),
0005 (booking, booking_traveller: occupancy, share_group, pax_type, status), 0002 (person.sex, person_relation), packages/shared/src/enums.ts
(FAMILY_RELATIONS, ROOM_GENDER_TAGS, ROOMING_PLAN_STATUSES), core/{http,db,errors}.ts, domain/{hooks,work-items}.ts, test/helpers.ts.

Moroccan Umrah and group trips sell beds in shared rooms of 1 to 6. One rooming plan per hotel stay of a departure, in versions. Only travellers of
`confirmed` bookings with status active are roomed. A stay with tier_id applies to that tier's travellers only; a stay without tier applies to all.

Permissions: rooming.read, rooming.write, rooming.override, rooming.publish.

Endpoints:
- GET /departures/:id/rooming → per stay: current plan (latest non-superseded), its status, counts (travellers to room, placed, unplaced, rooms by size
  vs inventory), and whether travellers changed since it was published.
- POST /departures/:id/rooming/plans { stay_id, copy_from_plan_id? } → a new draft version (copy of the given plan, or empty). Copying from another stay's
  plan (Makkah → Madinah) keeps the same room groups where the travellers exist in both.
- GET /rooming-plans/:id → the board: rooms (label, capacity, gender tag, frozen, occupants with name, sex, age, pax type, occupancy bought, booking ref,
  share group, family links inside the room, uses_bed), unplaced travellers grouped by booking/share group, every violation (per room and plan level),
  inventory comparison.
- Rooms: POST /rooming-plans/:id/rooms { capacity, label?, gender_tag?, count? (create several) }, PATCH /rooms/:id, DELETE /rooms/:id (empty only).
- Assign: POST /rooming-plans/:id/assign { traveller_id, room_id, override_reason? }, POST /rooming-plans/:id/move (same, from another room),
  POST /rooming-plans/:id/unassign { traveller_id }, POST /rooming-plans/:id/swap { traveller_a, traveller_b }. Each answers the refreshed rooms touched
  and their violations.
- POST /rooming-plans/:id/auto { mode: 'all' | 'unplaced' } → the suggestion engine fills the draft (see below) and answers the board.
- POST /rooming-plans/:id/validate, /publish (rooming.publish; refused while blocking violations or unplaced travellers remain: `plan_not_ready` with
  the list; the previous published version of the stay becomes superseded), /send-to-hotel (marks sent, keeps who/when), /lock, /unlock (publish right).
  Draft is the only editable status (`plan_not_editable`); to change a published plan, create a new version from it.
- Share requests: GET/POST/DELETE /departures/:id/share-requests { traveller_a, traveller_b, kind: together|apart, note }.
- GET /rooming-plans/:id/list → the rooming list for the hotel as JSON (rooms in label order, names in Latin and Arabic, sex, passport number,
  nationality, birth date, meal plan, stay dates) and ?format=csv as a RawResponse.

Rules — implement as one pure function `checkRoom(room, occupants, context)` + plan-level checks, unit-tested without HTTP, used by every endpoint:
1. `over_capacity` (blocking, never overridable): bed-users > room.capacity. Children without bed and infants do not use a bed.
2. `mixed_sex` (blocking unless overridden with a reason by a holder of rooming.override; the override is stored on the assignment): men and women
   aged 12 or more in the same room when they are not one family. Family = connected through person_relation with a relation in FAMILY_RELATIONS
   (follow links transitively inside the room). Travellers of the same booking are NOT family by that fact alone. Unknown sex is treated as a blocking
   `sex_unknown` until the person record is completed.
3. `child_without_family` (blocking unless overridden): a child_no_bed, child or infant in a room with no adult of their family.
4. `apart_request` (blocking unless overridden) and `together_request` (plan-level warning while the two are in different rooms or one is unplaced).
5. `occupancy_mismatch` (warning; blocking at publish unless each case is overridden): room.capacity differs from the occupancy the traveller bought
   (someone who paid for a double placed in a quad, or the reverse).
6. `inventory_exceeded` (plan-level warning; blocking at publish unless overridden on the plan with a reason): rooms of a size used > rooms held
   (rooms_count − rooms_released) for that stay.
7. `gender_tag` consistency: a room tagged M or F only takes that sex (blocking); FAMILY takes one family; MIXED needs the override. When the tag is
   empty, set it automatically from the first occupants (M, F or FAMILY).
8. A traveller is in at most one room per plan (the database enforces it; turn the conflict into `already_placed`).
9. Frozen rooms are not changed by the auto engine or by moves until unfrozen.

Auto engine (deterministic, explainable; return for each room a short `reason`):
- Build groups in this order: explicit share_group inside a booking; then family clusters inside a booking (FAMILY_RELATIONS, children attached to their
  adults); `together` requests merge groups; everyone else is a single. A group's wanted room size is the occupancy its members bought.
- Place whole family groups first in rooms of their bought size (a couple who bought double → a double tagged FAMILY; a family of four in a quad).
  A family larger than 6, or larger than the size bought, is split keeping children with a parent and spouses together where possible, and flagged.
- Then fill same-sex rooms by bought occupancy: all men who bought "quad" together four by four, likewise women, keeping members of the same booking
  together, then same share history. Never mix sexes, never break an `apart` request. Leftovers that do not fill a room stay together in a part-filled
  room of the bought size (flagged `underfilled`, a warning) rather than being upgraded or mixed.
- Respect inventory when possible (prefer sizes still held); never create an over-capacity room.

Hook (onBookingEvent 'rooming'): on traveller_cancelled / cancelled / updated, remove the traveller's assignments from draft plans; for published or
sent plans keep them but raise a work item `rooming_changed` on the departure (raiseWorkItem) so someone issues a new version. The same check is computed
on read (the "changed since published" flag), so it never depends on the hook.

Tests: the pure rule function case by case; the engine on a realistic departure (two couples in doubles, a family of five with a child without bed in a
quad, seven single men and five single women who bought quads, one man who bought a single, an apart request, a together request across bookings) with
exact expected rooms; every endpoint and refusal; override stored with reason and author; publish/supersede/version flow; copy Makkah → Madinah;
CSV export; permissions; isolation. Create travellers with helpers (makeDeparture, makeBooking, makePerson) and family links with direct SQL.
