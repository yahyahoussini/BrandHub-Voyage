# Commissions (web)

One page, `/commissions` (permission `commissions.read` or `commissions.manage`), in five tabs chosen by `?tab=`.
Every button that changes something needs `commissions.manage` and is hidden without it.
Server module: `apps/server/src/modules/commissions`.

## Tabs

- **À régler** (default): earned commissions not on any statement yet, less the deductions still to take back,
  grouped by beneficiary (partner, seller, supplier), direction and currency, with the total to pay and to receive.
  "Établir le relevé et payer / encaisser" draws up the statement of that line (the beneficiary's commissions in that
  currency; the server adds the open deductions), then opens the payment form. The server adds everything up: the list
  (searched by beneficiary, by pages of 50) and its totals are whole however many commissions wait. A line with more to
  take back than earned, or with deductions only, waits and has no button.
- **Lignes de commission**: every commission and deduction, file by file, filtered by text, direction, status, kind of
  line and earned dates, with page sizes and the totals the server sums over the whole filter.
- **Relevés**: the statements, filtered by text, direction and status. A draft can be paid (or received from a
  supplier: never in cash); a draft or paid statement can be voided with a reason (a cash payout goes back to the drawer).
  A row opens the statement with its lines.
- **Règles**: who earns what on which sales — a partner, a seller, any partner sale, or a supplier who pays the agency —
  as a percentage of the sale or margin, or a fixed amount per traveller or per file, limited to a kind of file, a
  departure or a kind of line, with dates and a priority. Deleting a rule that already produced commissions switches it off.
- **Partenaires**: mandoubs, reseller agencies, referrers, companies and staff who bring customers, with their default
  commission (a rate or an amount per traveller); archive and restore.

Payments carry one idempotency key per form; drawing up carries one per beneficiary line until it succeeds.

## Endpoints called

- `GET /commission-entries/due` (the "À régler" tab: `q`, `limit`, `offset`)
- `GET /commission-entries` (the lines tab)
- `GET /commission-settlements`, `GET /commission-settlements/:id`
- `POST /commission-settlements`, `POST /commission-settlements/:id/pay`, `POST /commission-settlements/:id/void`
- `GET /commission-rules`, `POST /commission-rules`, `PATCH /commission-rules/:id`, `DELETE /commission-rules/:id`
- `GET /partners`, `POST /partners`, `PATCH /partners/:id`, `POST /partners/:id/archive`, `POST /partners/:id/restore`
- Pickers from other modules: `GET /users/directory`, `GET /suppliers`, `GET /departures`

## Not built here

- A partner's statement (`GET /partners/:id/statement`), linking a partner to a person, organisation or user, and
  deleting a partner (archiving is offered).
- Choosing a cash session other than the payer's own open one for a cash payment, and period or notes on a statement.
