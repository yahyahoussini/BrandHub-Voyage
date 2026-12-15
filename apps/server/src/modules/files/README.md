# files

Scans and documents attached to a record: a passport scan on a person, a signed contract on a booking, a receipt on an expense, the agency's logo.
The bytes are stored on disk at `<dataDir>/<agency_id>/<attachment_id>` (the key is built from the two ids only); the `attachment` table keeps the description.
All addresses are under `/api`. Errors answer `{ error: { code, message, details? } }`.

## Endpoints

The permission depends on the record the file hangs on (table below), so it is checked inside the request, not on the address.

| method | address | permission | query / body | answers |
|---|---|---|---|---|
| POST | `/attachments` | the record's **write** right | query `entity_type` (required), `entity_id` (uuid; required except for `agency`), `kind?` (lower-case word `a–z 0–9 _`, ≤40, default `file`), `file_name?` (≤200). Body: the raw file, `Content-Type` one of `application/pdf`, `image/jpeg`, `image/png`, `image/webp`, `application/octet-stream`; at most 10 MB | the attachment |
| GET | `/attachments` | the record's **read** right | query `entity_type` (required), `entity_id` (required except for `agency`), `kind?` | `{ items, total }`, newest first |
| GET | `/attachments/:id/download` | the record's **read** right | – | the file itself: `Content-Type` = the stored type, `Content-Disposition: attachment` with the file name |
| DELETE | `/attachments/:id` | the record's **write** right | – | `{ ok: true }`; the row and the file are removed |

Attachment as answered: `id, agency_id, entity_type, entity_id, kind, file_name, mime_type, size_bytes, sha256, uploaded_by, uploaded_by_name, created_at`.
`storage_key` is never answered.

What the upload does with the file:
- The type is read from the file's first bytes (PDF, JPEG, PNG or WebP), never from the header or the name. `mime_type` is that real type.
- `file_name` keeps only the last part of what was sent (no folders) and always ends with an extension of the real type:
  `photo.png` holding a PDF is stored as `photo.png.pdf`. Without `file_name` it is `<kind>.<ext>`.
- For `entity_type=agency` the record is the caller's own agency; `entity_id` may be left out.
- The download's `Content-Disposition` replaces every character outside `A–Z a–z 0–9 _ . -` by `_` (done by the server's core); show `file_name` from the row.

## Records and rights

| `entity_type` | record | read | write | follows the record's branch |
|---|---|---|---|---|
| `person` | `person` | `crm.read` | `crm.write` | no |
| `person_document` | `person_document` | `crm.read` | `crm.write` | no |
| `booking` | `booking` | `bookings.read` | `bookings.write` | yes |
| `departure` | `departure` | `departures.read` | `departures.write` | yes |
| `supplier` | `supplier` | `catalogue.read` | `catalogue.write` | no |
| `supplier_invoice` | `supplier_invoice` | `finance.read` | `finance.write` | no |
| `expense` | `expense` | `finance.read` | `finance.write` | yes |
| `payment` | `payment` | `payments.read` | `payments.collect` | yes |
| `incident` | `incident` | `quality.read` | `quality.write` | no |
| `agency` | the caller's agency | `settings.manage` | `settings.manage` | no |
| `person_import` | `person_import` | `crm.read` | written by the program only | no |

- Two record types are not served here: `visa_case` (the e-visa) and `travel_insurance` (the certificate). The visa module writes those rows itself, through `domain/file-store`, and serves them under its own rights (see apps/server/src/modules/visa/README.md, "Visa papers"). Through this module they answer `validation` (unknown `entity_type`) or 404.
- The record must exist in the caller's agency, otherwise 404. "Follows the branch": a user limited to some branches gets 404 for a record of another branch (records without a branch are open to all).
- The logo: the attachment currently set as `agency.logo_attachment_id` (through `PATCH /agency`) can be listed and downloaded by every signed-in user.
  For a user without `settings.manage`, `GET /attachments?entity_type=agency` answers that one row (or none).
- Deleting the logo's attachment also sets `agency.logo_attachment_id` to null.
- An attachment still named by another record (`person_document.attachment_id`, an expense's receipt, a supplier invoice…) cannot be deleted: 409 `still_referenced`. Clear the reference first, in the module that owns it.
- `person_import` holds the list a customer or traveller import was read from (kind `import_list`, a spreadsheet, so outside the PDF and image rule). The crm module writes it when the list is sent
  and removes it when a draft is discarded. It can be listed and downloaded; adding to it or deleting it through these addresses answers 422 `not_attachable`.
- An attachment whose record no longer exists cannot be listed or downloaded, but can still be deleted (write right of its type).

## Codes

| status | code | meaning |
|---|---|---|
| 422 | `unsupported_file` | the content is not a PDF, JPEG, PNG or WebP (whatever its name and header say), or the request was sent with another `Content-Type` |
| 422 | `empty_file` | the body is empty |
| 422 | `not_attachable` | the files of this record are written by the program itself (`person_import`) |
| 413 | `file_too_large` | more than 10 MB (`details.max_bytes`) |
| 409 | `still_referenced` | another record still names this attachment |
| 400 | `validation` | unknown `entity_type`, missing or malformed `entity_id`, malformed `kind` |
| 403 | `forbidden` | the caller lacks the record's read or write right |
| 404 | `not_found` | no such record or attachment in this agency (or in the caller's branches); the row exists but its file is missing on disk |

## Shared with other modules

The reading and writing of the bytes themselves is in `src/domain/file-store.ts` (`storageKey`, `writeStoredFile`, `readStoredFile`, `removeStoredFile`), so a module that keeps a file of its own
(the crm import) stores it the same way, under the same key, without importing this module.

## Journal actions written

`attachment.uploaded` (`detail = { entity_type, entity_id, kind, size_bytes }`), `attachment.deleted` (`detail = { entity_type, entity_id, kind, sha256 }`); the summary is the file name.

## Not built

- No virus scan and no image re-encoding: files are stored as received and always served as a download (`Content-Disposition: attachment`), never inline.
- When another module deletes a record, its attachments are not removed with it; they stay until deleted by id.
- No listing across records (all files of the agency) and no storage quota.
