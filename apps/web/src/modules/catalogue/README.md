# Screen module `catalogue`

What the agency buys and resells. Reading needs `catalogue.read`; every form, menu and button that changes something is shown only with `catalogue.write`.
Server: `apps/server/src/modules/catalogue` (and `files` for contract scans and supplier files). Filters of every list live in the address (`?q=&kind=&state=&limit=&offset=`…), so a list can be shared and "back" returns to it.

| Address | Page | Endpoints |
|---|---|---|
| `/suppliers` | List: search, kind, in use / archived / all, pagination; "Nouveau fournisseur" opens the form and then the new record | `GET /suppliers`, `POST /suppliers` |
| `/suppliers/:id` | One supplier: identity, contact, payment terms and bank details, its contracts (opened in the contract form), its files (upload, download, delete), links to its hotels, services and contracts; edit, archive / restore, delete (archived by the server instead when still used) | `GET /suppliers/:id`, `PATCH /suppliers/:id`, `POST /suppliers/:id/archive`, `/restore`, `DELETE /suppliers/:id`, `GET/POST /attachments?entity_type=supplier`, `GET /attachments/:id/download`, `DELETE /attachments/:id`, contract endpoints below |
| `/hotels` | List: search, city (from `GET /hotels/cities`), distance to the Haram, supplier, state; form in a dialog; archive / restore / delete from each row | `GET /hotels`, `GET /hotels/cities`, `POST /hotels`, `PATCH /hotels/:id`, `POST /hotels/:id/archive`, `/restore`, `DELETE /hotels/:id` |
| `/services` | The price list of single services: search, kind, supplier, state; price, cost, margin, VAT regime and rate (default: the agency's `margin_vat_rate_bp`; no rate under exempt / out of scope); form in a dialog | `GET /services`, `POST /services`, `PATCH /services/:id`, `POST /services/:id/archive`, `/restore`, `DELETE /services/:id` |
| `/contracts` | Every contract: search, supplier, kind, status, "in force on" a day (`valid_on`); a writer opens the contract form (with its scan and delete), a reader is taken to the supplier | `GET /supplier-contracts`, `POST /supplier-contracts`, `PATCH /supplier-contracts/:id`, `DELETE /supplier-contracts/:id`, `GET /suppliers` (picker) |

The contract form offers only the status moves the server allows (draft → active / terminated, active → expired / terminated, expired → active). A contract's scan is uploaded on its supplier (`kind=contract`) before the contract names it; it is deleted again when the contract is refused.

Rule codes worded in the dictionary (`error.<code>`): `kind_in_use`, `supplier_archived`, `deposit_over_total`, `nusuk_needs_saudi_company`, `nusuk_needs_dates`, `contract_in_use`, `vat_rate_not_allowed`, `unsupported_file`, `empty_file`, `file_too_large`. Worded by the module itself because the general sentence would mislead: `bad_dates` (`catalogue.rule.bad_dates`), `bad_status` (the two statuses), `duplicate` (a service code), `still_referenced` (a file that is a contract's scan).
