# Module quality

What travellers say after the trip (feedback by one-time link, reviews shown publicly), what went wrong during it (incidents) and
how suppliers performed (the agency's own ratings).
All addresses are under `/api`. Reading needs `quality.read`, every change needs `quality.write`; the three `/public/…` addresses need no sign-in.
Rows are returned as stored (snake_case); computed fields are named below. Lists answer `{ items, total }` and take `q`, `limit` (≤ 500, default 50), `offset`.
Tables: `db/migrations/0010_quality.sql`. A "day" in a `from` / `to` filter is a day in the agency's time zone.

## Conventions

- **The token of a feedback link exists in clear once**: in the answer of the request that creates the invitation. The database keeps
  its SHA-256 only (`feedback_invitation.token_hash`, never in an answer). The journal, the message log and the stored answer of an
  `Idempotency-Key` never hold it: repeating a creation with the same key answers `{ "ok": true }` and creates nothing. A lost link is
  replaced by inviting the same person again.
- **Nothing is sent by the system.** Creating an invitation writes one `message_log` line with `status` `prepared`
  (value added by `0180_quality_message_prepared.sql`), `template` `feedback_invitation`, `entity_type` `feedback_invitation`,
  the channel (`printed` is logged as `other`), the address taken from the person's record (may be empty) and the text with the
  placeholder `{link}`. The screen puts the address `<site>/avis/<token>` in place of `{link}` and the agent sends it by hand.
- **State of an invitation**: `sent` (not used, not expired), `used`, `expired`. A link stops working 60 days after it was issued,
  or as soon as a newer link is issued for the same person on the same file.
- **Branch scope**: invitations, feedback and reviews follow the branch of their booking file: a user limited to some branches sees
  and acts on those files only (and on files without a branch); anything else is 404. A departure is reached by the users who may
  see it (`departure.branch_id`); its feedback summary counts every answer of the departure. Incidents and supplier reviews have no
  branch: every holder of the permission sees them.
- **Ratings** are whole numbers 1–5. Averages are rounded to two decimals, `null` when there is nothing to average. Rates are basis
  points (`*_rate_bp`, 6667 = 66.67 %), `null` when the denominator is 0.

## Feedback invitations

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/feedback-invitations` | `quality.read` | `booking_id`, `departure_id`, `state` (`sent`, `used`, `expired`), `q` (file ref, person name) | invitation rows without `token_hash` (`id`, `booking_id`, `booking_traveller_id`, `person_id`, `sent_via`, `sent_at`, `expires_at`, `used_at`, `created_by`, `created_at`) plus `state`, `booking_ref`, `departure_id`, `departure_code`, `trip_label`, `first_name`, `last_name`; most recent first |
| POST | `/feedback-invitations` | `quality.write` | `booking_id`, `booking_traveller_id?` (default: the file's lead traveller, else its first active traveller, else the customer of the file), `sent_via?` (`whatsapp`, `sms`, `email`, `printed`, `other`) | the invitation (same fields as the list, `agency_id` included, `state: sent`) plus `token`, `link_path` (`/avis/<token>`) and `message` `{ channel, to_address, body }`. The file must be `confirmed` or `completed`. An unused link of the same person on the same file stops working |
| POST | `/departures/:id/feedback-invitations` | `quality.write` | `sent_via?`, `force?` (default false) | `{ departure_id, items, total, skipped }`: one invitation (as above, with its `token`) per `confirmed` / `completed` file of the departure, for its lead traveller; `skipped: [{ booking_id, booking_ref, reason }]` with `reason` `no_traveller`, `already_answered` or `already_invited` (a link that still works is not replaced here). Refused until the day after `returns_on` unless `force: true`. Safe to repeat |

## Public pages (no sign-in)

At most 60 requests a minute per address (429 `too_many_requests`). A closed or suspended agency answers 404.

| method | address | body / query | answers |
|---|---|---|---|
| GET | `/public/feedback/:token` | — | `{ state, expires_at, agency: { trade_name, default_locale }, trip_label, first_name }`; `state` is `open`, `used` or `expired`. An unknown token is 404 |
| POST | `/public/feedback/:token` | `rating_overall` (required), `rating_hotel?`, `rating_transport?`, `rating_guide?`, `rating_organisation?`, `comment?` (≤ 2000), `would_recommend?` (boolean), `consent_publish?` (default false), `display_name?` (≤ 80; required with `consent_publish: true`) | `{ ok: true, state: "used", review_status }`; `review_status` is `pending` when the traveller agreed to publication (a `public_review` now waits for the agency), else `null`. One answer per link |
| GET | `/public/agencies/:slug/reviews` | `limit` (≤ 50, default 20), `offset` | `{ agency: { slug, trade_name }, average, count, items, total }`; items are published reviews, newest publication first: `id`, `display_name`, `rating`, `body`, `trip_label`, `agency_reply`, `month` (`YYYY-MM` of the answer). Nothing else about the traveller or the file is ever in this answer |

`trip_label` is the departure's title, else the destination written on the file.

## Feedback and reviews (staff)

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/feedback` | `quality.read` | `departure_id`, `booking_id`, `rating_max` (overall ≤), `from`, `to` (day answered), `would_recommend` (`true` / `false`), `q` (comment, file ref, person name) | `feedback` rows plus `booking_ref`, `departure_code`, `departure_title`, `first_name`, `last_name`, `review_id`, `review_status` (null when no review was made of it); most recent first |
| GET | `/departures/:id/feedback-summary` | `quality.read` | — | `{ departure_id, departure_code, departure_title, count, averages: { overall, hotel, transport, guide, organisation }, rating_distribution: { "1"…"5": count of overall ratings }, recommend_answers, recommend_yes, recommend_rate_bp, invitations, responses, response_rate_bp }`. `invitations` counts people invited (a link sent again is the same person), `responses` those of them who answered |
| GET | `/reviews` | `quality.read` | `status` (`pending`, `published`, `hidden`), `q` (display name, text) | `public_review` rows plus `rating_overall`, `comment`, `would_recommend`, `consent_publish`, `submitted_at`, `booking_id`, `departure_id`, `booking_ref`, `departure_code`, `moderated_by_name`; most recent first |
| GET | `/reviews/:id` | `quality.read` | — | one review as listed, inside the caller's branches (404 otherwise): what a link to one review opens, whatever page of the list it is on |
| POST | `/reviews/:id/publish` | `quality.write` | — | the review as listed, `status: published`, `published_at`, `moderated_by`. From `pending` or `hidden` |
| POST | `/reviews/:id/hide` | `quality.write` | — | the review, `status: hidden`. From `pending` or `published` |
| POST | `/reviews/:id/reply` | `quality.write` | `agency_reply` (≤ 2000; empty or null removes the reply) | the review. In any status; the reply is shown under a published review |

A review is created by the traveller's consent only, `pending`, with the name they chose (`display_name`), their overall rating
and their comment (`body`, empty when they wrote none). It is public only while `published`.
An answer with `rating_overall` ≤ 2 raises the work item `low_rating` (priority `high`, on the booking, in the booking's branch).

## Incidents

`category`: `flight`, `hotel`, `visa`, `health`, `lost_document`, `lost_luggage`, `transport`, `payment`, `complaint`, `other`.
`severity`: `low`, `medium` (default), `high`, `critical`. `status`: `open` → `in_progress` → `resolved` → `closed`; a `resolved`
incident may go back to `in_progress` or `open`; `closed` is final. `ref` comes from the gapless sequence `incident` (`INC-2026-00001`).

Body fields: `category`*, `title`* (≤ 200), `severity`, `description`, `departure_id`, `booking_id`, `booking_traveller_id`,
`supplier_id`, when it happened (below; default now), `assigned_to` (an active user), `cost_minor`. (* required on create)
When it happened is one instant, `occurred_at`, written one of two ways, never both in one body (400 `validation`):
`occurred_on` (`YYYY-MM-DD`) and `occurred_time` (`HH:MM`) are the day and the time on the agency's clock, placed in the agency's time
zone by the server, so a phone set to another zone cannot shift the record; `occurred_at` is an ISO instant with offset.
A new incident with a day and no time is filed at 00:00, with a time and no day today; on an existing incident the half that is not
sent is kept. Every incident is answered with `occurred_at` and with `occurred_on` / `occurred_time` read on the agency's clock.
Links are completed and checked: a traveller gives the booking, a booking gives its departure; a traveller that is not on the
booking named, or a booking that is not on the departure named, is refused.

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| GET | `/incidents` | `quality.read` | `status`, `active` (`true` = open or in progress, `false` = resolved or closed), `severity`, `category`, `departure_id`, `booking_id`, `supplier_id`, `assigned_to`, `q` (ref, title) | `incident` rows plus `departure_code`, `departure_title`, `booking_ref`, `supplier_name`, `traveller_name`, `assigned_to_name`, `reported_by_name`; most recent `occurred_at` first |
| GET | `/incidents/:id` | `quality.read` | — | one incident as listed |
| POST | `/incidents` | `quality.write` | the fields above | the incident as listed, `status: open`, `reported_by` the caller |
| PATCH | `/incidents/:id` | `quality.write` | any of the fields above, and `resolution` (only while `resolved`, and never emptied) | the incident. Refused once `closed` |
| POST | `/incidents/:id/status` | `quality.write` | `to` (`open`, `in_progress`, `resolved`, `closed`), `resolution` (required when `to` is `resolved`) | the incident. `resolved` sets `resolution` and `resolved_at`; reopening clears both (the journal keeps the old resolution) |

A `critical` incident that is `open` or `in_progress` keeps one open work item `incident_critical` (priority `urgent`, on the
incident, assigned to the incident's `assigned_to`). It is closed when the incident is resolved or made less severe, and raised
again when it is reopened or becomes critical again.
Files on an incident (photos, reports) go through the files module: `/attachments?entity_type=incident&entity_id=…`.

## Supplier reviews

| method | address | permission | body / query | answers |
|---|---|---|---|---|
| POST | `/supplier-reviews` | `quality.write` | `supplier_id`, `rating` (1–5), `departure_id?`, `comment?` (≤ 2000) | the `supplier_review` row (`user_id` the caller, `at` now) |
| GET | `/suppliers/:id/reviews` | `quality.read` | `limit`, `offset` | `{ supplier: { id, name, kind }, average, count, items, total }`; items are `supplier_review` rows plus `user_name`, `departure_code`, `departure_title`; most recent first |
| GET | `/supplier-reviews/ranking` | `quality.read` | `kind` (a supplier kind: `hotel`, `airline`, `transport`…), `q` (name, city; case and accents do not count), `limit`, `offset` | `{ items, total, summary }`: one line per supplier rated at least once: `supplier_id`, `name`, `kind`, `city`, `country`, `is_active`, `average`, `count`, `last_review_at`; best average first, then most reviews. `summary` = `{ suppliers, reviews, average (of all the notes, 2 decimals, null without any), to_watch (suppliers whose average is below `watch_below`), watch_below (3) }` over every supplier the filters keep, not the page |

## Rule codes (HTTP 422)

| code | meaning |
|---|---|
| `booking_not_confirmed` | invitation: the file is not `confirmed` or `completed` (`status`) |
| `traveller_not_in_booking` | invitation: the traveller named is on another file |
| `traveller_cancelled` | invitation: the traveller named was cancelled |
| `no_recipient` | invitation: the file has neither a traveller nor a customer |
| `already_answered` | invitation: this person already gave feedback on this file |
| `departure_cancelled` | departure invitations: the departure was cancelled |
| `trip_not_finished` | departure invitations: the group is not back yet and `force` was not sent (`returns_on`, `today`) |
| `already_used` | public form: the link was already used |
| `invitation_expired` | public form: the link is past its date or was replaced by a newer one |
| `display_name_required` | public form: publication agreed without a name to show |
| `no_consent` | publishing a review whose traveller did not agree |
| `bad_status` | a review or an incident cannot make this move (`from`, `to`, and `allowed` for an incident); also: `resolution` sent to PATCH while the incident is not resolved |
| `resolution_required` | resolving an incident without saying how; emptying the resolution of a resolved incident |
| `incident_closed` | a closed incident can no longer be changed |
| `link_mismatch` | incident: the traveller is not on the booking named, or the booking is not on the departure named |

Other answers: 400 `validation` (bad body or query; unknown fields are refused), 403 `forbidden`, 404 `not_found` (unknown id or
token, another agency's record, another branch's file, a public page of an agency that is not in service), 429 `too_many_requests`.

## Journal actions

`feedback_invitation.created` · `feedback.submitted` (no user: the traveller) · `review.published`, `review.hidden`,
`review.replied`, `review.reply_removed` (entity `public_review`) · `incident.created`, `incident.updated`,
`incident.status_changed` · `supplier_review.created`.

## Not built

- Sending the link by itself (WhatsApp, SMS, e-mail): the agent sends the prepared text.
- Changing or deleting an answer, a review's text or a supplier review once recorded.
- Reminders for invitations that stay unanswered.
