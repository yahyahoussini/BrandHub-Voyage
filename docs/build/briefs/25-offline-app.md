# Brief 25: offline installable app

The owner asked (2026-12-13): agencies install BrandHub Voyage as an app, keep working when the internet drops, and everything shows up in the system when the connection comes back. Follow WORKER-RULES.md and docs/ENGINEERING.md as for every part.

## Scope

- Installable web app (PWA) for voyage.brandhub.ma: manifest, icons, service worker, works on computer and phone. The back office (voyage.brandhubos.cloud) stays online only.
- Offline cash desk: take payments and print receipts while offline. Receipt numbers must never clash between branches or devices (for example a per-device series reserved in advance, mapped to the legal gapless number on sync; decide and record why).
- Offline create and edit of customers and sale files, kept in a local queue (IndexedDB) and sent on reconnect, each with its Idempotency-Key so a retry never makes a double.
- Offline reading of departures, sale files, rooming and visas from the last copy saved on the device, with the time of that copy shown.
- Online only, shown as "waiting for connection" while offline: confirming a seat or a room, publishing rooming, finance totals and anything else that can sell the same seat or bed twice.
- Sync conflicts shown plainly to the user (what clashed, both versions, who decides), never silently overwritten. Audit lines record the device and the time the action was taken offline.
- Local data is per signed-in user and agency, wiped on sign-out; nothing of one agency stays readable by another user of the same device.
- Three languages, tests (unit plus e2e for queue, replay, conflict and receipt numbering), README in the module.
