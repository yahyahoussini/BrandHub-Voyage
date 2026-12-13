# Rooming

Who sleeps with whom. One plan per hotel stay of a departure, in versions. A plan is a `draft` until it is published; only a draft can be changed. Publishing a version supersedes the one in force. Statuses: `draft` → `published` → `sent_to_hotel`, either of the last two ⇄ `locked`; `superseded` once replaced.

Who is roomed on a stay: travellers with status `active` of files that are `confirmed` (or `completed`: a confirmed file whose trip has ended), on the stay's tier when the stay has a `tier_id`. Everyone else is "gone" for that stay.

All addresses are under `/api`. Errors are `{ error: { code, message, details } }`: 400 `validation`, 403 `forbidden`, 404 `not_found`, 422 with one of the codes listed below. A user limited to branches gets 404 for a departure of another branch. Nothing can be written once the departure is `completed` or `cancelled` (422 `departure_locked`).

## Endpoints

### Plans

| Method | Address | Permission | Body | Answers |
|---|---|---|---|---|
| GET | `/departures/:id/rooming` | rooming.read | — | `{ departure: { id, code, title, status, departs_on, returns_on }, stays: [StaySummary] }`, one per stay in `seq` order |
| POST | `/departures/:id/rooming/plans` | rooming.write | `stay_id`, `copy_from_plan_id?` (a plan of the same departure, any stay, any status) | the Board of the new draft (next version of the stay). 422 `draft_exists` (details `plan_id`, `version`), `plan_locked` |
| GET | `/rooming-plans/:id` | rooming.read | — | Board |
| DELETE | `/rooming-plans/:id` | rooming.write | — | `{ ok: true }`. Drafts only (422 `plan_not_editable`) |
| POST | `/rooming-plans/:id/validate` | rooming.read | — | `{ ready, blocking: [Violation], warnings: [Violation], unplaced: [{ traveller_id, name, booking_ref }], counts: Counts }`. Changes nothing |
| POST | `/rooming-plans/:id/publish` | rooming.publish | — | Board (status `published`, `published_at`, `published_by`). 422 `bad_status` (not a draft), `plan_not_ready` (details `{ violations: [Violation], unplaced: [{ traveller_id, name, booking_ref }] }`), `plan_locked` (the list in force is locked). The list in force becomes `superseded` |
| POST | `/rooming-plans/:id/send-to-hotel` | rooming.publish | — | Board (status `sent_to_hotel`, `sent_at`, `sent_by`). 422 `bad_status` unless `published` |
| POST | `/rooming-plans/:id/lock` | rooming.publish | — | Board (status `locked`). 422 `bad_status` unless `published` or `sent_to_hotel`. While locked, the stay takes no new draft and no publication (`plan_locked`) |
| POST | `/rooming-plans/:id/unlock` | rooming.publish | — | Board (status `sent_to_hotel` if it had been sent, else `published`). 422 `bad_status` unless `locked` |
| POST | `/rooming-plans/:id/inventory-override` | rooming.override | `reason` (3–500 characters, or `null` to withdraw) | Board. Accepts using more rooms than the rooms held (rule 6). Draft only. 422 `nothing_to_override` when no size is exceeded |
| POST | `/departures/:id/rooming/sync` | rooming.write | — | `{ removed, stale_plans: [{ plan_id, stay_id, city, version }], work_item_id }`. What the bookings hook does, for the whole departure; safe to repeat |

Copying (`copy_from_plan_id`): rooms keep label, size, order and a tag chosen by a person; placements are copied for the travellers who are roomed on the new plan's stay, with their overrides (reason, author, date, codes). From another stay, rooms nobody of the new stay sleeps in are not copied, and hotel room number, floor, notes and frozen state are not carried over.

`StaySummary`: `{ stay: Stay, current_plan: PlanSummary|null, published_plan: PlanSummary|null, versions: [PlanSummary], counts: Counts, inventory: [InventoryLine], can_publish, changed_since_published, changes: { gone: [traveller_id], missing: [traveller_id], bed_changed: [traveller_id] } | null }`.
- `current_plan`: the latest version that is not superseded (a draft if there is one). `published_plan`: the list in force (`published`, `sent_to_hotel` or `locked`). `versions`: newest first.
- `counts` and `inventory` describe `current_plan`; without a plan, `counts.travellers` and `counts.unplaced` give the travellers to room and `inventory` the rooms held.
- `changed_since_published`: the list in force no longer matches the travellers (`changes`: placed but no longer travelling, travelling but in no room, placed with a bed need that changed). `changes` is null when no list is in force.

`PlanSummary`: `{ id, stay_id, version, status, created_at, published_at, published_by, sent_at, sent_by }`.

`Stay`: `{ id, seq, city, check_in, check_out, nights, meal_plan, tier_id, tier_code, hotel_id, hotel_name }`.

`Counts`: `{ travellers, placed, unplaced, gone, rooms, rooms_used, beds, beds_used, blocking, warnings }` (`gone`: placed but no longer travelling; `blocking`: violations that stop publishing; `rooms_used`: rooms somebody sleeps in).

`InventoryLine`: `{ capacity, rooms, used, held, over }`: rooms of that size on the plan, rooms somebody sleeps in, rooms held for the stay (`rooms_count − rooms_released`; `null` when the stay has no inventory recorded), and `over` when `used > held`.

### Board

`Board`: `{ plan, stay: Stay, departure: { id, code, title, status, departs_on, returns_on }, editable, is_live, rooms: [Room], unplaced: [UnplacedGroup], violations: [Violation], counts: Counts, inventory: [InventoryLine], can_publish }`.
- `plan`: `{ id, departure_id, stay_id, version, status, notes, created_by, created_by_name, created_at, published_at, published_by, published_by_name, sent_at, sent_by, sent_by_name, inventory_override_reason, inventory_override_by, inventory_override_by_name, inventory_override_at }`.
- `violations` at the top are the plan-level ones (`together_request`, `inventory_exceeded`); each room carries its own.
- `rooms` are in `sort_order`, then label order (numbers inside labels sort as numbers).
- `can_publish`: draft, everyone placed, nothing blocking.

`Room`: `{ id, plan_id, label, capacity, gender_tag, gender_tag_auto, hotel_room_no, floor, is_frozen, notes, sort_order, auto_made, auto_reason, beds_used, beds_free, occupants: [Occupant], violations: [Violation] }`.
- `gender_tag`: `M`, `F`, `FAMILY`, `MIXED` or null. `gender_tag_auto: true`: the server keeps the tag in step with the occupants (null for an empty room). `false`: a person chose it and it limits who may enter.
- `auto_made`: created by the automatic proposal. `auto_reason`: why the proposal filled the room that way; null after any change by hand.

`Occupant`: `{ assignment_id, traveller_id, person_id, booking_id, booking_ref, name, name_ar, first_name, last_name, first_name_ar, last_name_ar, sex, birth_date, age, pax_type, occupancy, share_group, is_lead, uses_bed, family: [{ traveller_id, relation }], gone, override: { reason, by, by_name, at, codes } | null }`.
- `age`: whole years on the first night of the stay. `occupancy`: the room size bought (0: no bed). `family`: what the other occupants of the room are to this traveller (`relation` as in the person records: the other one is my `spouse`, `parent`, `child`…). `gone`: no longer travels on this stay.

`UnplacedGroup`: `{ booking_id, booking_ref, share_group, travellers: [Traveller] }`, file by file then share group by share group; `Traveller` is an Occupant without `assignment_id`, `gone` and `override`, and its `family` lists the relatives among all travellers of the stay.

`Violation`: `{ code, level: 'blocking'|'warning', overridable, overridden, blocks_publish, room_id, traveller_ids, message, details? }` (`room_id` null at plan level).

### Rooms (draft only)

| Method | Address | Permission | Body | Answers |
|---|---|---|---|---|
| POST | `/rooming-plans/:id/rooms` | rooming.write (`gender_tag: 'MIXED'` also needs rooming.override) | `capacity` (1–6), `count?` (1–60, default 1), `label?` (1–40), `gender_tag?` (`M`,`F`,`FAMILY`,`MIXED`), `hotel_room_no?`, `floor?` (40 max), `notes?` | `{ rooms: [Room], violations, counts }` with the rooms created. Without `label`: `SGL-01`, `DBL-01`, `TPL-01`, `QUAD-01`, `QUINT-01`, `SEXT-01`… With `label` and `count > 1`: `<label>-01`… 422 `label_taken` |
| PATCH | `/rooms/:id` | rooming.write (setting `MIXED` also needs rooming.override) | any of `label`, `capacity`, `gender_tag` (`null` gives the tag back to the server), `hotel_room_no`, `floor`, `is_frozen`, `notes`, `sort_order` (0–10000) | `{ rooms: [Room], violations, counts }`. 422 `label_taken`, `room_frozen` (size or tag of a frozen room), `over_capacity` (fewer beds than bed-users), `gender_tag` (the occupants do not fit the tag) |
| DELETE | `/rooms/:id` | rooming.write | — | `{ ok: true }`. 422 `room_frozen`, `room_not_empty` |

### Placements (draft only)

Each answers `{ rooms: [Room], violations: [plan-level Violation], counts }` with the rooms touched, refreshed.

| Method | Address | Permission | Body | Notes |
|---|---|---|---|---|
| POST | `/rooming-plans/:id/assign` | rooming.write | `traveller_id`, `room_id`, `override_reason?` (3–500) | 422 `already_placed` (details `room_id`), `room_frozen`, `traveller_not_eligible`, or a rule code (below) |
| POST | `/rooming-plans/:id/move` | rooming.write | `traveller_id`, `room_id`, `override_reason?` | 422 `not_placed`, `already_placed` (already in that room), `room_frozen` (either room), or a rule code. The override of the old room does not follow |
| POST | `/rooming-plans/:id/unassign` | rooming.write | `traveller_id` | 422 `not_placed`, `room_frozen` |
| POST | `/rooming-plans/:id/swap` | rooming.write | `traveller_a`, `traveller_b`, `override_reason?` | 422 `not_placed`, `same_room`, `room_frozen`, or a rule code. Both placements are judged in their new rooms |
| POST | `/rooming-plans/:id/override` | rooming.override | `traveller_id`, `reason` (3–500, or `null` to withdraw) | Records an override on an existing placement for everything overridable that concerns the traveller now (its codes are added to those already accepted). 422 `not_placed`, `nothing_to_override`, `room_frozen` |

A placement a rule refuses answers 422 with the rule's code and `details: { room_id, traveller_id, overridable, violations: [Violation] }`.
- `overridable: false` (`over_capacity`, `sex_unknown`, `gender_tag`): never accepted.
- `overridable: true` (`mixed_sex`, `child_without_family`, `apart_request`): send the same request with `override_reason`. Giving a reason that is used needs rooming.override (403 otherwise). The reason, its author, the time and the codes it covers are stored on the placement and shown as `override`. A reason sent when nothing needs one is ignored.
- A placement never leans on the override of someone already in the room, and an override only covers the rules it was given for: a rule broken later shows as open again.

### Automatic proposal

| Method | Address | Permission | Body | Answers |
|---|---|---|---|---|
| POST | `/rooming-plans/:id/auto` | rooming.write | `mode`: `all` or `unplaced` | the Board, plus `proposal: { mode, placed, rooms_created, cleared: { placements, rooms }, rooms: [{ room_id, label, capacity, created, traveller_ids, reason, flags }], unplaced: [{ traveller_id, name, booking_ref, code, reason }] }` |

- `unplaced`: keeps every placement and rooms only the travellers who have none (completing part-filled rooms first). `all`: first removes every placement of the rooms that are not frozen (with their overrides: freeze a room to keep it as it is) and deletes the rooms a former proposal created; frozen rooms are never touched; empty rooms added by a person are kept and used before new ones are created.
- The proposal never needs an override. What it cannot room without breaking a rule is left unplaced with a `code`: `sex_unknown`, `child_without_family` (no adult of the family in the group), `mixed_group` (a share group of men and women who are neither spouses nor mahram of each other), `no_room_fits`.
- `flags` of a room: `underfilled`, `family_split` (a family larger than the size bought, over several rooms), `group_split` (same for a group of one sex), `size_substituted` (the size bought is not held any more: another held size is used), `inventory_exceeded` (no fitting size is held any more).
- Order: share groups written on the file; families inside a file (children with their adults); groups joined by a `together` wish; then everyone else. Families of men and women that fill the size they bought get that room. A family found from the person records that does not fill it is roomed like the others (men with the men; women and children under 12 with the women), while a share group or a wish stays in one room. Then men, then women, size by size, files and former room-mates (lists already published) kept together where it does not cost a room. Same input, same proposal.

### Wishes of travellers

They belong to the departure and hold for every stay.

| Method | Address | Permission | Body | Answers |
|---|---|---|---|---|
| GET | `/departures/:id/share-requests` | rooming.read | — | `{ items: [ShareRequest], total }`, oldest first |
| POST | `/departures/:id/share-requests` | rooming.write | `traveller_a`, `traveller_b`, `kind` (`together` or `apart`), `note?` | ShareRequest. 422 `same_traveller`, `duplicate_request` (the pair already has a wish, in either order; details `request_id`, `kind`), `traveller_not_eligible` (cancelled traveller or file); 404 for a traveller of another departure |
| DELETE | `/departures/:id/share-requests/:requestId` | rooming.write | — | `{ ok: true }` |

`ShareRequest`: `{ id, departure_id, traveller_a, traveller_b, traveller_a_name, traveller_b_name, booking_a_ref, booking_b_ref, kind, note, created_by, created_by_name, created_at }`.

### Rooming list

| Method | Address | Permission | Query | Answers |
|---|---|---|---|---|
| GET | `/rooming-plans/:id/list` | rooming.read | `format`: `json` (default) or `csv` | JSON: `{ plan: { id, version, status, published_at, sent_at, notes }, departure: { id, code, title, departs_on, returns_on }, stay: { id, seq, city, hotel_id, hotel_name, check_in, check_out, nights, meal_plan }, rooms: [ListRoom], totals: { rooms, travellers, beds_used, men, women, by_size: [{ capacity, rooms }] } }` |

- `ListRoom`: `{ room_id, label, hotel_room_no, floor, capacity, gender_tag, notes, occupants: [{ traveller_id, person_id, booking_ref, name, name_ar, first_name, last_name, first_name_ar, last_name_ar, sex, birth_date, nationality, passport_number, passport_expires_on, pax_type, uses_bed, is_lead }] }`. Rooms in label order; rooms nobody sleeps in are left out; bed-users first in each room. Passport: the person's primary passport, otherwise the one that expires last. Works for any status (a draft prints as a draft: show `plan.status`).
- `format=csv`: a file `rooming-<departure code>-<city>-v<version>.csv`, semicolon-separated, UTF-8 with byte-order mark, CRLF, one line per occupant. Columns: `Chambre; N° chambre hôtel; Étage; Lits; Type; Nom; Prénom; Nom (arabe); Prénom (arabe); Sexe; Date de naissance; Nationalité; N° passeport; Lit; Dossier; Pension; Arrivée; Départ; Hôtel` (`Type`: Hommes, Femmes, Famille, Mixte; `Lit`: oui/non).

## Rule violations on the board

| Code | Level | Meaning | Override |
|---|---|---|---|
| `over_capacity` | blocking | more bed-users than beds (children without bed and infants take none) | never |
| `sex_unknown` | blocking | the person record has no sex | never: complete the record |
| `gender_tag` | blocking | a room tagged `M` or `F` by a person holds someone of 12 or more of the other sex, or a room tagged `FAMILY` holds someone outside its family | never: change the tag or the occupants |
| `traveller_gone` | blocking | an occupant no longer travels on the stay (only on lists already published: drafts drop them) | never: new version |
| `mixed_sex` | blocking | a man and a woman of 12 or more who are neither spouses nor mahram of each other share the room (see "Who may share a room across sexes" below). The same file is not family. Without a birth date, fare type `adult` counts as 12 or more | on the placement |
| `child_without_family` | blocking | a traveller sold as child or infant has no adult (fare `adult`, 18 or more or age unknown) of their family in the room | on the child's placement |
| `apart_request` | blocking | two occupants asked not to share | on either placement |
| `occupancy_mismatch` | warning, blocks publishing | a bed-user is in a room of another size than the one bought (`details: { bought, capacity }`) | on the placement |
| `underfilled` | warning | free beds in an occupied room (`details.free_beds`) | — |
| `together_request` | warning, plan level | two travellers who asked to share are not in the same room | — |
| `inventory_exceeded` | warning, plan level, blocks publishing | more rooms of a size used than held (`details: { capacity, used, held }`). Not checked when the stay has no inventory recorded | on the plan (`inventory-override`) |

`blocks_publish` is true for every blocking violation and for the two warnings above until overridden; `overridden: true` means it still describes the room but was accepted with a reason.

## 422 codes

| Code | Meaning |
|---|---|
| `departure_locked` | the departure is completed or cancelled |
| `plan_not_editable` | the plan is not a draft (details `status`) |
| `draft_exists` | the stay already has a draft |
| `plan_locked` | the list in force for the stay is locked |
| `plan_not_ready` | publishing: blocking violations, unplaced travellers, or nobody placed |
| `bad_status` | the plan is not in a status that allows the action (details `status`, `allowed`) |
| `nothing_to_override` | no open overridable violation for this traveller / no size exceeded |
| `label_taken` | another room of the plan has this label (case ignored) |
| `room_frozen` | the room (or one of the two rooms) is frozen |
| `room_not_empty` | deleting a room somebody is placed in |
| `already_placed` | the traveller already has a room on this plan (rule 8), or is already in that room |
| `not_placed` | the traveller is in no room of this plan |
| `same_room` | swapping two travellers of one room |
| `traveller_not_eligible` | the traveller is not roomed on this stay (cancelled, file not confirmed, other tier) |
| `same_traveller`, `duplicate_request` | wishes: one traveller named twice; the pair already has a wish |
| `over_capacity`, `sex_unknown`, `gender_tag`, `mixed_sex`, `child_without_family`, `apart_request` | a placement or a room change refused by that rule (see above) |

## When the files change

The module listens to the bookings events `traveller_cancelled`, `cancelled`, `updated` and `confirmed`. For the departure of the file:
- drafts lose the placements of that file's travellers who no longer travel on the stay, and follow the fare type for beds;
- lists in force are left as issued; when one no longer matches the travellers, a work item `rooming_changed` (priority high, on the departure) asks for a new version. It is marked done when a publication or a sync finds every list in force up to date.

The same is computed on every read (`changed_since_published`, `gone`, `traveller_gone`), and `POST /departures/:id/rooming/sync` does the hook's work for the whole departure.

## Journal

Every change writes one line. On `rooming_plan`: `rooming.plan_created`, `plan_deleted`, `plan_published`, `plan_sent`, `plan_locked`, `plan_unlocked`, `inventory_overridden`, `inventory_override_withdrawn`, `rooms_added`, `room_updated`, `room_deleted`, `assigned`, `moved`, `unassigned`, `swapped`, `override_recorded`, `override_withdrawn`, `auto_proposed`, `travellers_removed`. On `departure`: `rooming.share_request_added`, `rooming.share_request_removed`.

## Files

`rules.ts` the rules as pure functions (`checkRoom`, `checkPlan`, `placementProblems`, `evaluatePlan`) · `engine.ts` the automatic proposal, pure · `store.ts` reading a plan · `board.ts` the answers · `plans.ts`, `rooms.ts`, `assignments.ts`, `auto.ts`, `requests.ts`, `list.ts` the endpoints · `sync.ts` the bookings hook · `csv.ts`.

Migrations of this module: `0107_rooming_plan_overrides.sql`, `0107b_rooming_override_codes.sql`, `0107c_rooming_auto_made.sql`.

## Who may share a room across sexes (2026-12-13)

A man and a woman of 12 or more may share a room only when they are spouses or mahram of each other, read directly
from the person records: spouse, parent, child, grandparent, grandchild, sibling (also brothers and sisters known
only through a common parent or a common sibling), a relation recorded as `mahram`, and the mahram in-laws (a
spouse's parent or grandparent, a child's or grandchild's spouse). Being of one family by a chain of links is not
enough: a brother-in-law and a sister-in-law, cousins (`other_family`) and a guardian and ward of age do not share.
Those links still keep a family together for the proposal and for the FAMILY tag.

The proposal's sentences (`auto_reason`, unplaced reasons) are written in the language of the person who asks for
it (engine-texts.ts: French, Arabic, English).
