# Offline (devices that work without the connection)

A **device** is one browser on one computer or phone, for one user. It is registered when the user signs in, and gives the browser two things: a five-letter **code** (no 0/O, 1/I/L) that starts every provisional receipt number printed on it (`ABCDE-1`, `ABCDE-2`…), and a random 256-bit **data key** the browser needs to read what it keeps on the disk. The key is only given to the device's own user, and never once the device is revoked. Signing out revokes the device; so does registering a new one when the user already has 10 active devices (the oldest goes) or a device has not been seen for 45 days.

Changes made offline reach the ordinary endpoints (`POST /persons`, `POST /bookings`, `POST /payments`, `PATCH /persons/:id`, `PATCH /bookings/:id`) with their `Idempotency-Key` and these headers, read by `core/offline.ts` for every route:

| Header | Meaning | Refused with |
|---|---|---|
| `X-Offline-Device` | the device's id | 403 `device_unknown` (not this user's), 403 `device_revoked` |
| `X-Offline-At` | when the person made the change (the device's best guess of the server's clock) | 422 `offline_too_old` (more than 30 days ago, details `max_days`), 400 `validation` (more than 5 minutes ahead) |
| `X-Offline-Receipt` | `POST /payments` only: the provisional number printed on the receipt | 422 `offline_receipt_without_device`, `offline_receipt_other_device`, and in money `offline_receipt_taken` |
| `X-Base-Version` | `PATCH /persons/:id`: the `updated_at` of the copy the edit was made on | 409 `conflict` with details `current_version` when the record changed since |

Every journal line written under these headers carries `detail.offline = { device, device_id, at }`. The device's `last_seen_at` and `last_offline_at` follow.

All addresses are under `/api`. Errors are `{ error: { code, message, details } }`.

## Endpoints

| Method | Address | Permission | Body | Answers |
|---|---|---|---|---|
| POST | `/offline/devices` | signed in | `label` (1–120, e.g. "Chrome · Windows") | the device and `data_key` (base64). 503 `no_device_code` when no free code was found |
| GET | `/offline/devices/:id/key` | own device | — | `{ id, code, data_key }`. 403 `device_revoked`, 404 another user's |
| GET | `/offline/devices` | signed in | query `all?` (every user's with `users.manage`; otherwise the caller's own), `active?` | `{ items, total }`, at most 500: `id`, `user_id`, `user_name`, `code`, `label`, `created_at`, `last_seen_at`, `last_offline_at`, `revoked_at`, `revoked_by_name`, `revoke_reason`, `offline_receipts` |
| POST | `/offline/devices/:id/revoke` | own device, or `users.manage` | `reason?` (≤ 300) | the device. 422 `device_already_revoked` |
| POST | `/offline/discarded` | signed in, from a device (headers) | `kind`, `label` (1–300), `offline_receipt_no?` (required for `payment`), `reason` (1–500), `refusal_code?`, `taken_at` | `{ ok: true }`. 422 `offline_device_required`, `offline_receipt_required`, `offline_receipt_other_device`. A change given up on the device is never lost without a trace: the journal gets this line |

## Journal actions

`offline_device.registered`, `offline_device.revoked`, `offline.discarded`.

## Tables

`offline_device` (migration `0280_offline.sql`): code unique per agency, data key, last seen, last offline, revocation. `payment.offline_device_id`, `offline_receipt_no` (unique per agency), `offline_at`: all three set together or none.
