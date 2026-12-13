# Module `catalogue`

What the agency buys and resells: suppliers, their contracts, hotels, and the price list of single services.
All addresses are under `/api`. Reading needs `catalogue.read`, every change needs `catalogue.write`.
Field names are the table columns (`db/migrations/0003_catalogue.sql`). Every change writes the journal.

Conventions shared by the four resources:

- Lists answer `{ items, total }` and take `q`, `limit` (≤ 500, default 50), `offset`.
- An optional text field sent as `""` is stored as `null`. In a `PATCH`, a field that is not sent is left as it is.
- `is_active` is never in a body: use `/archive` and `/restore`.
- `DELETE` removes the record when nothing points at it and archives it otherwise. It always answers
  `{ ok: true, deleted, archived }` (one of the two is `true`). Contracts are the exception: see below.
- An id of another agency, or one that does not exist, answers 404 `not_found`.

## Suppliers

`kind` is one of `SUPPLIER_KINDS`: `airline`, `hotel`, `saudi_umrah_company`, `dmc`, `transport`, `consolidator`, `wholesaler`,
`visa_service`, `insurance`, `guide`, `restaurant`, `other`.

Body fields: `kind`*, `name`* (≤ 200), `legal_name`, `country` (2 letters, stored in capitals), `city`, `contact_name`, `phone`,
`email` (stored in lower case), `iata_code` (2–8 letters or digits, stored in capitals), `licence_no`,
`default_currency` (3 capitals; default: the agency's currency), `payment_terms`, `bank_details`, `notes`. (* required on create)

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/suppliers` | catalogue.read | query `q` (name, legal name, city, contact, IATA code), `kind`, `active` (`true`/`false`) | `{ items: supplier[], total }`, by name |
| GET | `/suppliers/:id` | catalogue.read | — | the supplier + `contracts: supplier_contract[]` (newest first) |
| POST | `/suppliers` | catalogue.write | the fields above | the created supplier |
| PATCH | `/suppliers/:id` | catalogue.write | any of the fields above | the updated supplier |
| POST | `/suppliers/:id/archive` | catalogue.write | — | the supplier with `is_active: false` |
| POST | `/suppliers/:id/restore` | catalogue.write | — | the supplier with `is_active: true` |
| DELETE | `/suppliers/:id` | catalogue.write | — | `{ ok, deleted, archived }`; archived when any other record refers to it (contract, hotel, service, departure, booking line, supplier invoice or payment, quality review…) |

## Supplier contracts

`kind` is one of `SUPPLIER_CONTRACT_KINDS`: `nusuk_agent` (the season contract with a Saudi Umrah company, needed to request
Umrah visas), `hotel_allotment`, `flight_block`, `transport`, `ground_services`, `general`.
`status`: `draft` → `active` → `expired` → `active` (extended); `draft`/`active` → `terminated` (final).

Body fields: `supplier_id`* (create only; a contract never changes supplier), `kind`*, `reference`, `season_label`,
`starts_on`, `ends_on` (`YYYY-MM-DD`), `currency` (default: the supplier's `default_currency`), `total_minor`, `deposit_minor`,
`release_date`, `status` (default `draft`), `terms` (≤ 10 000), `attachment_id` (an id from `/attachments`), `notes`.

Every contract is answered with three computed fields beside its columns: `supplier_name`, `supplier_kind`, and
`is_valid_today` (active and today inside its dates, on the agency's calendar; a missing date is open-ended).

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/supplier-contracts` | catalogue.read | query `q` (reference, season, supplier name), `supplier_id`, `kind`, `status`, `valid_on` (`YYYY-MM-DD`: only contracts that are `active` and cover that day) | `{ items: contract[], total }`, newest start first. Picker for a departure: `?kind=nusuk_agent&valid_on=<departs_on>` |
| GET | `/supplier-contracts/:id` | catalogue.read | — | the contract |
| POST | `/supplier-contracts` | catalogue.write | the fields above | the created contract |
| PATCH | `/supplier-contracts/:id` | catalogue.write | any field above except `supplier_id` | the updated contract |
| DELETE | `/supplier-contracts/:id` | catalogue.write | — | `{ ok: true }`; refused with `contract_in_use` when a departure or a room allotment uses it |

## Hotels

Body fields: `name`* (≤ 200), `city`* (≤ 100), `country` (2 letters; default `SA`), `stars` (1–5), `distance_m` (metres to the Haram for
Makkah and Madinah, 0–100 000), `distance_label` (free text, e.g. "2 min à pied"), `address`, `map_url` (http/https link), `notes`,
`supplier_id` (the supplier that sells it, when known; must be active).

Every hotel is answered with `supplier_name` (or `null`) beside its columns.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/hotels` | catalogue.read | query `q` (name, city, address), `city` (exact, any case), `country`, `supplier_id`, `max_distance_m`, `active` | `{ items: hotel[], total }`, by city then name |
| GET | `/hotels/cities` | catalogue.read | — | `{ items: [{ city, country, hotels }] }`: the cities that have active hotels, for the filter |
| GET | `/hotels/:id` | catalogue.read | — | the hotel |
| POST | `/hotels` | catalogue.write | the fields above | the created hotel |
| PATCH | `/hotels/:id` | catalogue.write | any of the fields above | the updated hotel |
| POST | `/hotels/:id/archive` | catalogue.write | — | the hotel with `is_active: false` |
| POST | `/hotels/:id/restore` | catalogue.write | — | the hotel with `is_active: true` |
| DELETE | `/hotels/:id` | catalogue.write | — | `{ ok, deleted, archived }`; archived when a departure stay sleeps there |

## Services (the price list of single services)

`kind` is one of `SERVICE_KINDS`: `flight`, `hotel`, `visa`, `transfer`, `insurance`, `ziyara`, `guide`, `meal`, `train`, `excursion`,
`ferry`, `car_rental`, `package`, `fee`, `other`.
`vat_regime` is one of `VAT_REGIMES`: `margin` (default), `standard`, `exempt`, `out_of_scope`.

Body fields: `kind`*, `name`* (≤ 200), `code` (letters, digits, `. - _ /`, ≤ 40, stored in capitals, unique in the agency),
`default_price_minor`, `default_cost_minor`, `currency` (default: the agency's currency), `vat_regime`, `vat_rate_bp`
(0–10 000; default: the agency's `margin_vat_rate_bp`; always 0 under `exempt` and `out_of_scope`), `supplier_id` (must be active).

Every service is answered with `supplier_name` (or `null`) beside its columns. Changing a default price, cost or VAT never
touches bookings or departure extras already built from the service.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/services` | catalogue.read | query `q` (name, code), `kind`, `supplier_id`, `active` | `{ items: service[], total }`, by kind then name |
| GET | `/services/:id` | catalogue.read | — | the service |
| POST | `/services` | catalogue.write | the fields above | the created service |
| PATCH | `/services/:id` | catalogue.write | any of the fields above; changing `vat_regime` to `exempt`/`out_of_scope` sets `vat_rate_bp` to 0, changing it back restores the agency's rate unless one is sent | the updated service |
| POST | `/services/:id/archive` | catalogue.write | — | the service with `is_active: false` |
| POST | `/services/:id/restore` | catalogue.write | — | the service with `is_active: true` |
| DELETE | `/services/:id` | catalogue.write | — | `{ ok, deleted, archived }`; archived when a booking line or a departure extra was built from it |

## Rule codes (HTTP 422)

| code | meaning |
|---|---|
| `kind_in_use` | The supplier is a Saudi Umrah company with Nusuk contracts or departures: its kind cannot change. |
| `supplier_archived` | A new contract, hotel or service was linked to an archived supplier. Restore it first. |
| `bad_dates` | The contract ends before it starts. |
| `deposit_over_total` | The contract's deposit is larger than its total. |
| `nusuk_needs_saudi_company` | A `nusuk_agent` contract must belong to a supplier of kind `saudi_umrah_company`. |
| `nusuk_needs_dates` | An active `nusuk_agent` contract needs both `starts_on` and `ends_on`. |
| `bad_status` | Contract status change outside the allowed path. `details: { from, to }`. |
| `contract_in_use` | The contract is used by a departure or a room allotment: it cannot be deleted (set it to `terminated`), and a Nusuk contract used by a departure cannot change kind. |
| `vat_rate_not_allowed` | A VAT rate was sent for a service under `exempt` or `out_of_scope`. |

Other answers: 400 `validation` (bad or unknown field, bad date), 403 `forbidden`, 404 `not_found`,
409 `duplicate` (a service `code` already used; `details.field = "code"`).

## Not built

- Contracts are not archived (no `is_active` column): a contract that must stay is set to `expired` or `terminated`.
- A contract does not expire by itself when `ends_on` passes: `status` stays `active`, while `is_valid_today` and `valid_on` already say no.
