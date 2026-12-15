# offline

Working without the connection: the agency keeps selling and taking money at the counter when the internet goes, and nothing is counted twice when it returns. Server module: `apps/server/src/modules/offline`. The engine that does the work is in `src/core/offline/` (it sits in the API client, so every page uses it without knowing); this module holds the pages.

## What works offline

- **Reading.** Every page read while connected is kept on the device, sealed (AES-GCM, with the key the server gives the device's user): departures and everything under one, sale files and their account, customers, rooming, visas, cash desks, the current cash session, bank accounts and the lists the forms pick from, and the price of a file asked before it is made. Never kept: costs, margins, commissions, totals and summaries (they must be the agency's figures of the moment). Without the connection a kept page is shown with a banner that gives the time of the copy. At most 1,500 copies; the oldest go first.
- **Changes that wait.** A new customer, a new sale file, an edit of either, and a payment. Each is kept on the device with the `Idempotency-Key` it got before its first try, and sent in the order it was made as soon as the connection returns (at the `online` event, every 30 seconds, on "Send now", or before any new change). An edit is kept only when the record was read on this device: the version it was made on goes with it.
- **Receipts.** A payment taken offline gets the next number of the device's own series (`ABCDE-1`, `ABCDE-2`…); the page opens its provisional receipt to print at once. On sending, the server gives it the agency's legal number and keeps both; the receipt then shows the legal number too.
- **Everything else** (confirming a seat or a room, publishing rooming, voiding, refunds, totals…) answers "needs the connection" in words: done offline, the same seat, bed or amount could be counted twice.

## Pages

| Address | Right | What it does |
| --- | --- | --- |
| `/offline` | signed in | State of the device (connected or not, its receipt series, last sending), "Send now" and "Get ready for offline" (reads the counter's pages: the agency, cash desks, the current session, bank accounts, branches, users, visa progress, the last 100 departures and files with each file's account; with a count). **To decide**: changes the server refused (its reason in words, "Send again", or "Give up" after a question) and clashes (the field, this device's value and the server's value now; "Keep my version" sends it again on the new version, "Keep the server's" gives mine up). **Waiting** and **Sent recently** (14 days, 100 at most), each payment with its provisional number, its legal one once sent, and its receipt to print. A list of what always waits for the connection. |
| `/offline/devices` | signed in | The user's devices, or every user's for `users.manage`: series, label, user, created, last seen, last offline, receipts taken; "Revoke" asks first. |
| `/print/offline-receipts/:id` | `payments.collect` | The provisional receipt from the device: agency, provisional number, date, cashier, payer, amount, method, file, what happens next, signatures; the legal number once sent. |

Giving a change up needs the connection: the server's journal gets a line first (which change, its provisional number, why), so a receipt handed to a customer never disappears without a trace.

## The session on the device

- One store per user of one agency. A sign-in registers the device (or asks the key of the one it has); the key lives in the window's session storage only, so a page reloaded offline in the same window comes back (with the copy and what waits), and another window, tab or a closed browser cannot read anything until the user signs in with the connection.
- The quick lock and a session that ends close the store and forget the key in the window.
- Signing out revokes the device on the server and deletes everything the device kept. When changes still wait, the sign-out asks first and says they will be lost.
- Another user's store on the same browser is deleted at sign-in, unless changes of theirs still wait.
- A page loaded for the first time without the connection gets nothing (the browser keeps the application's own files, but the data needs one sign-in).

## Installing

`public/manifest.webmanifest` and `public/sw.js` make the application installable (home screen, own window): PNG icons 192 and 512 (normal and maskable), an Apple touch icon, the application's files kept by the service worker, and the last application page served when a navigation fails.

## Endpoints called

`POST /offline/devices` · `GET /offline/devices/:id/key` · `GET /offline/devices` · `POST /offline/devices/:id/revoke` · `POST /offline/discarded`, and the ordinary endpoints above with the `X-Offline-*` and `X-Base-Version` headers described in the server README.

Rule codes worded: `error.<code>` for every offline code of the server README.
