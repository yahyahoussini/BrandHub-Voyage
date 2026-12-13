# Screen module: quality

What travellers say after the trip, what went wrong during it, how suppliers performed. Server: `apps/server/src/modules/quality` (its README lists every endpoint).
Texts in `texts/` (fr source, ar, en), requests in `data/`, pickers, pills and ratings in `parts/`. Tests: `apps/web/test/quality.test.tsx`.
Every page needs `quality.read`; every change needs `quality.write`. Pickers of other modules' records show only to those who may read them (`departures.read`, `bookings.read`, `catalogue.read`).

| Page | What it does | Endpoints |
|---|---|---|
| `/quality/feedback` | Two tabs kept in the address (`?tab=answers\|reviews`). **Réponses des voyageurs**: every answer (search, departure, overall rating at most 2/3/4, recommends yes/no, period), its ratings by subject, comment, recommendation and publication consent in a drawer. With a departure (`?departure_id=`), its summary: overall and per-subject averages, spread of overall ratings, recommendation and response rates. **Avis à publier**: reviews travellers agreed to publish (search, status, default "to read"); in a drawer, the agency's reply (saved, or removed when emptied), Publish (confirmed: it goes on the agency's public page) and Hide | `GET /feedback`, `GET /departures/:id/feedback-summary`, `GET /reviews`, `POST /reviews/:id/publish`, `POST /reviews/:id/hide`, `POST /reviews/:id/reply`; picker: `GET /departures`, `GET /departures/:id` |
| `/quality/incidents` | Incidents to handle (default), handled or all, with search, status, severity, category, person handling it and departure filters; severity and status in words. The incident opened is kept in the address (`?id=`): details, links to its departure and file, and the moves its status allows (take on, mark resolved with how — required, close — confirmed and final, reopen, resume). Report an incident (one idempotency key per form; title, category, severity, day and time, description, departure, file and traveller, supplier, person handling it, cost in dirhams) and correct one that is not closed (only the fields changed are sent; the resolution while resolved) | `GET /incidents`, `GET /incidents/:id`, `POST /incidents`, `PATCH /incidents/:id`, `POST /incidents/:id/status`; pickers: `GET /departures`, `GET /bookings`, `GET /bookings/:id` (travellers), `GET /suppliers`, `GET /users/directory` |
| `/quality/supplier-reviews` | Ranking of the suppliers rated (best average first) by kind, searched by name or city, paginated, with the number rated, the overall average and how many are under 3 out of 5 ("to watch" in words). A supplier opened (`?supplier_id=`) shows its average and its ratings (who, which departure, comment). Rate a supplier (picked by name, or from its own drawer): 1–5, departure, comment; one idempotency key per form | `GET /supplier-reviews/ranking`, `GET /suppliers/:id/reviews`, `POST /supplier-reviews`; pickers: `GET /suppliers`, `GET /departures` |

Rule codes said in words (`error.<code>` in `texts/common.ts`): `booking_not_confirmed`, `traveller_not_in_booking`, `traveller_cancelled`,
`no_recipient`, `already_answered`, `departure_cancelled`, `trip_not_finished`, `already_used`, `invitation_expired`, `display_name_required`,
`no_consent`, `resolution_required`, `incident_closed`, `link_mismatch`. `bad_status` uses the kit's sentence.

The moment an incident happened is typed as a day and a time on the device's clock and sent as an instant.

Not on these screens: feedback invitations (`/feedback-invitations`, `/departures/:id/feedback-invitations`). An invitation produces a link
`/avis/<token>` that the agent sends by hand, and no screen of the application answers that address yet, so the link would lead nowhere.
