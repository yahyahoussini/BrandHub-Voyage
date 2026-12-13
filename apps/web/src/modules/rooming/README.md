# rooming

Who sleeps with whom on each hotel stay of a departure, the publication of the list, and the list the hotel receives.
No navigation entry: the departure page links to `/rooming/:id`. Server module: `apps/server/src/modules/rooming`.

## Pages

| Address | Right | What it does |
| --- | --- | --- |
| `/rooming/:departureId` | `rooming.read` | One tab per hotel stay (`?stay=`). Stay facts, where its plan stands (version, status), the list-in-force warning when the files changed since publication, the figures (placed, to place, rooms and beds used, blocking rules, warnings, gone), rooms held against rooms used, the board of the current version, the versions with a print link each, and the travellers' wishes of the departure. |
| `/print/rooming/:planId` | `rooming.read` | The list the hotel receives, landscape A4: rooms in label order with hotel room number, floor, size and tag; each occupant's name in Latin and Arabic letters, sex, birth date, nationality, passport, bed or not, file. A draft or superseded version is marked "not the list in force". Totals by size. CSV download in the toolbar. |

The board (draft only, `rooming.write`):
- People to place, file by file and share group by share group, each with a "Placer … dans…" menu (keyboard and touch) listing the rooms by size (the size bought first) with their free beds; rooms by size with their occupants, tag (from the occupants, or chosen), frozen state and the rules each breaks, worded in the interface's language from the violation codes and details.
- Pointer: drag a person onto a room (assign or move), or back to "À placer" (unassign).
- A placement refused by a rule that may be accepted (`mixed_sex`, `child_without_family`, `apart_request`) opens a reason dialog for a user with `rooming.override` and sends the placement again with `override_reason`; otherwise the refusal is said in words. An open overridable rule on a placement can be accepted afterwards ("Accepter une exception…"), and an exception withdrawn.
- Rooms: add several of one size (label optional, tag optional; `MIXED` only with `rooming.override`), edit (label, size, tag, hotel number, floor, notes), freeze / unfreeze, delete an empty room.
- Automatic proposal: "place the remaining travellers" or "redo everything" (confirmed); the answer's placed count, rooms created and the people left out with their reason are shown.
- Plan-level rules (`together_request`, `inventory_exceeded`) and, with `rooming.override`, accepting more rooms than held with a reason (and withdrawing it).

Plan steps: prepare a draft (empty or copied from any version of the departure), publish (`rooming.publish`, confirmed, only when the server says `can_publish`; otherwise the page says how many people are unplaced and how many blocking rules remain), mark as sent to the hotel, lock, unlock, new version, delete a draft, check the files for changes (sync), CSV.

## Endpoints called

`GET /departures/:id/rooming` · `POST /departures/:id/rooming/plans` · `POST /departures/:id/rooming/sync` · `GET|DELETE /rooming-plans/:id` · `POST /rooming-plans/:id/publish|send-to-hotel|lock|unlock|inventory-override|auto|assign|move|unassign|override|rooms` · `PATCH|DELETE /rooms/:id` · `GET /rooming-plans/:id/list` (JSON and `format=csv`) · `GET|POST /departures/:id/share-requests` · `DELETE /departures/:id/share-requests/:requestId` · `GET /agency` (letterhead of the printed list).

Rule codes worded: every 422 code of the server README under `error.<code>` and its twin `rooming.rule.<code>`; violations under `rooming.violation.<code>`; proposal codes under `rooming.auto.code.<code>`.
