# Pack (the pilgrim's pack)

What an agency hands each traveller before an Umrah or a group trip: a badge to wear (photo, names in Latin and Arabic letters, group, guide and their phone, hotels, agency and emergency phones, a QR code), luggage tags, and a booklet with the day-by-day programme, flights, hotels, the team, useful numbers and the agency's advice.

Preparation lives on the departure: **groups** (each with its guide, chosen among the departure's staff), the traveller's group, and the **days** of the programme. Printing works from a **pack**: a numbered, frozen copy of everything the three printed parts need, made when the agency issues it. A later change to the departure never changes a pack already handed out; the agency issues a new one. Packs are never deleted.

The badges' QR code opens a **public contact page** (no sign-in) by a random key of the departure, made with its first pack. It gives the emergency number, the agency, the guides and hotels of the trip, and the useful numbers; never a traveller's name, booking or document. Once the trip is over (30 days after the return) or cancelled, it only gives the agency.

All addresses are under `/api`. Errors are `{ error: { code, message, details } }`: 400 `validation`, 403 `forbidden`, 404 `not_found`, 422 with one of the codes below. A user limited to branches gets 404 for a departure of another branch. Nothing can be written once the departure is `completed` or `cancelled` (422 `departure_locked`).

## Endpoints

| Method | Address | Permission | Body | Answers |
|---|---|---|---|---|
| GET | `/departures/:id/pack` | departures.read | — | `{ departure, travellers, groups, days, staff, packs, contact_path, warnings }`: everything the preparation screen shows (see below) |
| GET | `/departures/:id/groups` | departures.read | — | `{ items: [Group] }` in `sort_order`, then name |
| POST | `/departures/:id/groups` | departures.write | `name` (1–60), `name_ar?` (≤ 60), `guide_staff_id?` (a staff assignment of this departure), `sort_order?` | Group (201). 422 `group_name_taken`, `guide_not_on_departure`, `too_many_groups` (50 at most) |
| PATCH | `/departures/:id/groups/:partId` | departures.write | any field of POST | Group. Same codes |
| DELETE | `/departures/:id/groups/:partId` | departures.write | — | `{ ok: true, travellers_released }`: its travellers stay on the departure without a group |
| POST | `/departures/:id/groups/assign` | departures.write | `group_id` (or `null` to take out of any group), `traveller_ids` (1–1000 booking travellers) | `{ ok: true, changed, groups: [Group] }`. 422 `traveller_not_on_departure` (details `traveller_ids`) |
| GET | `/departures/:id/days` | departures.read | — | `{ items: [Day] }` by `day_no` |
| POST | `/departures/:id/days` | departures.write | `day_no` (1 = departure day), `title` (1–200), `city?`, `title_ar?`, `body?`, `body_ar?` (≤ 4000) | Day (201), with its `date`. 422 `day_outside_trip` (details `day_no`, `last_day` = nights + 1), `day_taken` |
| PATCH | `/departures/:id/days/:partId` | departures.write | any field of POST | Day. Same codes |
| DELETE | `/departures/:id/days/:partId` | departures.write | — | `{ ok: true }` |
| GET | `/departures/:id/packs` | departures.read | — | `{ items: [IssuedPack] }`, newest first |
| POST | `/departures/:id/packs` | departures.write | `{}` | PackDocument (201): number `PK-…` from the agency's sequence, frozen snapshot. 422 `no_travellers` |
| GET | `/packs/:id` | departures.read | — | PackDocument |
| GET | `/packs/:id/photos/:attachmentId` | departures.read | — | the photo file. Only a photo the pack's snapshot carries; anything else is 404 |
| GET | `/public/departures/:key/contact` | public | — | PublicContact. 404 for an unknown key |

`travellers` on the overview: the departure's active travellers of confirmed or completed files, with `booking_ref`, names in both letters, `tier_name`, `group_id` and `has_photo` (never a document number). `staff`: `{ id, role, phone, name }` of the departure's staff. `contact_path`: `/contact/<key>` once a first pack was issued, else `null`.

`warnings`: what to check before printing, `{ code, count? }` with code `no_travellers`, `missing_photos`, `travellers_without_group` (only when the departure has groups), `no_guide`, `guide_without_phone`, `no_hotels`, `hotel_without_address`, `no_programme`, `days_outside_trip`, `no_agency_phone`, `no_emergency_phone`. Warnings never stop issuing a pack.

`Group`: `{ id, name, name_ar, guide_staff_id, sort_order, guide_name, guide_role, guide_phone, traveller_count }`.

`Day`: `{ id, day_no, date, city, title, title_ar, body, body_ar }`.

`IssuedPack`: `{ id, number, issued_at, traveller_count, departure_id, issued_by_name }`. `PackDocument`: IssuedPack and `snapshot`: `{ number, issued_at, issued_by_name, contact_path, agency (identity and letterhead), settings (the agency's pilgrim_pack settings), departure (code, kind, titles, dates, nights, meeting point), staff, groups, stays (with hotel name, address, map address), flights, days, travellers }`. Each snapshot traveller carries `group_name(_ar)`, `photo_attachment_id`, the `stay_ids` of their tier and the `guide` printed on their badge: the group's guide, else the departure's first leader (group leader, mourchid, then guide).

`PublicContact`: `{ agency: { trade_name, phone, email, website, city, default_locale }, emergency_phone, useful_phones, departure: { title, title_ar, departs_on, returns_on, guides: [{ role, name, phone }], hotels: [{ city, name, address, map_url }] } | null }`.

## Settings

`agency.settings.pilgrim_pack` (PATCH `/agency`, sent whole): `emergency_phone`, `advice`, `advice_ar` (≤ 3000 each), `useful_phones` (≤ 12 of `{ label, label_ar, phone }`), `badge_shows` (`photo`, `name_ar`, `hotels`, `guide`, `agency_phone`, `emergency_phone`, `qr`), `tags_per_traveller` (1–6).

## Journal

`departure.group_created|group_updated|group_deleted|group_assigned`, `departure.day_created|day_updated|day_deleted` on the departure; `pack.issued` on the pack.

## Tables

`departure_group`, `booking_traveller.departure_group_id`, `departure_day`, `departure.contact_key`, `pack_document` (migration `0240_pilgrim_pack.sql`). A pack row cannot be deleted, even by the agency's own database role.
