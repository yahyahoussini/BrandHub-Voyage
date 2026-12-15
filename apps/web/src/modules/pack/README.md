# pack

The pilgrim's pack: groups and their guides, the day-by-day programme, numbered packs printed as badges, luggage tags and a booklet, and the public contact page the badges' QR code opens.
No navigation entry: the departure page links to `/pack/:id` ("Pack du pèlerin"). Server module: `apps/server/src/modules/pack`.

## Pages

| Address | Right | What it does |
| --- | --- | --- |
| `/pack/:departureId` | `departures.read` | What to check before printing (the server's warnings, in words), the issued packs with a print link per part, the groups (name in both languages, guide and phone, travellers), the travellers (names in both letters, file, package, group, photo or not) with a selection to move them into a group or out of it, the programme day by day, and the contact page's address and QR code. Changes need `departures.write` and a departure that is neither completed nor cancelled. Issuing a pack asks first. |
| `/print/packs/:packId/:part` | `departures.read` | One part of an issued pack, A4, from its frozen copy: `badges` (two per row, dashed cut lines; photo, both names, file, guide and phone, hotels of the traveller's package, agency and emergency phones, QR code, each following the agency's choices), `tags` (as many per traveller as set; bag n / total, group, phones to call if found), `booklet` (meeting point, flights, hotels with addresses, programme, team, useful numbers, advice, QR code). French and Arabic are printed whatever the screen's language; English is added when the screen is in English. |
| `/contact/:key` | public | The page the QR code opens, on a phone: emergency number, guides, hotels (map link only to an `https://` address), agency, useful numbers; only the agency once the trip is over. Nothing about any traveller. |

The pilgrim's pack section of `/settings` (settings module) sets the emergency number, the tags per traveller, what the badge shows, the advice in French and Arabic and the useful numbers.

## Endpoints called

`GET /departures/:id/pack` · `POST /departures/:id/groups` · `PATCH|DELETE /departures/:id/groups/:groupId` · `POST /departures/:id/groups/assign` · `POST /departures/:id/days` · `PATCH|DELETE /departures/:id/days/:dayId` · `POST /departures/:id/packs` · `GET /packs/:id` · `GET /packs/:id/photos/:attachmentId` (images of the badges) · `GET /attachments/:id/download` (logo) · `GET /public/departures/:key/contact`.

Rule codes worded: every 422 code of the server README under `error.<code>` and its twin `pack.rule.<code>` (`no_travellers` only as `pack.rule.no_travellers`).

The QR code is drawn as an SVG path from the `qrcode` package (the same one the back office uses), so nothing leaves the browser and it prints sharp.
