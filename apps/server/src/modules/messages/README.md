# messages — WhatsApp messages prepared by the system, sent by hand

Five messages an agency sends its customers every week: the papers still missing, the balance left to pay, the invitation
to the meeting before departure, the programme of the trip, the visa that is ready. The system writes the text with what
it knows; the agent opens WhatsApp on the customer's number with the text typed in (`https://wa.me/<digits>?text=…`) and
presses send there. **Nothing leaves the server**: no provider account, no message sent by the system. What is kept is
that a message was **opened**, by whom, when and with which text.

All addresses are under `/api`. Errors answer `{ error: { code, message, details? } }`. Dates are `YYYY-MM-DD`, instants ISO 8601.
Tables: `message_log` (`db/migrations/0001…`, status `prepared` from `0180_quality_message_prepared.sql`, and
`person_id`, `booking_id`, `departure_id`, `locale` from `0220_message_context.sql`). The texts and their rules are in
`packages/shared/src/messages.ts`, so the screens fill and check a text exactly as the server does.

## The five messages

| `kind` | who it is for | when it applies | may prepare it |
|---|---|---|---|
| `missing_documents` | each active traveller | a mandatory paper of the visa desk's checklist is `missing` or `rejected` for them (a refused paper must be brought again; one received and waiting to be verified is not asked again) | `visa.read` |
| `balance_due` | the **customer of the file** only (one message per file) | the file's balance is above zero | `bookings.read` |
| `meeting_invitation` | each active traveller | always | `departures.read` or `bookings.read` |
| `programme` | each active traveller | the file is on a departure | `departures.read` or `bookings.read` |
| `visa_ready` | each active traveller | they have a visa case in status `approved` | `visa.read` |

A user needs one of `visa.read`, `bookings.read`, `departures.read` to call the module at all, then the right of the kind
asked: otherwise 403. **Files that count**: status `option`, `confirmed` or `completed`. **Branches**: a file or a
departure of a branch the user does not work in is not there (404 for the departure, no line for the file).

**To which number**: the traveller's own number, in this order: `whatsapp`, `phone`, `phone2`. A number is usable when it
is written with its country code and its `+` (`+212…`), 8 to 15 digits: a local `06…` cannot be reached through the link and is skipped.
A traveller with no usable number (a child, a relative) is reached through the customer of the file, same order; the
message still speaks to the traveller by name, and `recipient.own` is `false`. With no usable number on either side,
`recipient` is `null`.

**Language**: `locale` (`fr`, `ar`, `en`); without it, the agency's default language. In Arabic the person's Arabic name,
the departure's Arabic title and the papers' Arabic labels are used where they exist. Dates are written `dd/mm/yyyy`
with Western digits in the three languages.

## The wording

Each kind has a product text in each language (`WHATSAPP_DEFAULT_TEXTS`). An agency may replace any of them: the agency
setting `whatsapp_templates` is `{ <kind>: { fr?, ar?, en? } }` (see the settings module; saved with `PATCH /agency`).
A language left out keeps the product text.

- A value is written `{name}`. Each kind knows its own values (`WHATSAPP_PLACEHOLDERS`): everywhere `prenom`, `nom`,
  `agence`, `telephone_agence`; then per kind `voyage`, `date_depart`, `date_retour`, `documents`, `date_limite`,
  `dossier`, `solde`, `echeance`, `date_reunion`, `heure_reunion`, `lieu_reunion`, `programme`, `point_rdv`, `numero_visa`.
- A passage between `[` and `]` is optional: it is dropped whole when a value inside it is unknown
  (`[ Merci de nous les remettre avant le {date_limite}.]` disappears when the departure has no deadline).
- A value that is unknown **outside** brackets leaves a hole and is listed in `missing`, so the agent sees what to type.
- Saving a text is refused (400) when it is longer than 1000 characters, names a value its kind does not know, or has
  brackets that do not match.

The meeting's day, time and place are not stored yet (they come with the departure-day feature): the screen sends them
with the request (`meeting_date`, `meeting_time` as `HH:MM`, `meeting_place` of 200 characters at most). The return
flight has no time in the system, so no message states one.

## Endpoints

| method | address | permission | query / body | answers |
|---|---|---|---|---|
| GET | `/whatsapp-messages/prepare` | one of the three, then the kind's | `kind`*, `person_id`*, `locale?`, `booking_id?`, `departure_id?`, `meeting_date?`, `meeting_time?`, `meeting_place?` | `{ kind, locale, person, text, message, choices }`. `text` is the wording in force (the agency's or the product's). `message` is the prepared message below, or `null` when the person is on no file this kind could be about. `choices` lists the person's files (`booking_id`, `booking_ref`, `trip_label`, `departs_on`), the trip still to come first: without `booking_id` the first is taken. Records nothing |
| GET | `/whatsapp-messages/departure/:id` | one of the three, then the kind's | `kind`*, `locale?`, the three meeting values | `{ kind, locale, departure, text, rows, counts }`: one row per active traveller of the departure's files (per file for `balance_due`), each a prepared message. `counts`: `total`, `concerned` (rows that apply), `without_number` and `opened` among those. 404 for an unknown departure or one of another branch |
| GET | `/whatsapp-messages` | `crm.read` | `person_id`*, `limit`, `offset` | `{ rows, total }`: every message opened for the person, newest first (`id`, `kind`, `locale`, `to_address`, `body`, `status`, `created_at`, `created_by`, `user_name`, `booking_id`, `booking_ref`, `departure_id`, `departure_title`, `departure_code`) |
| POST | `/whatsapp-messages` | one of the three, then the kind's | strict body `kind`*, `locale`*, `person_id`*, `booking_id`*, `to`* (8 to 15 digits, as after `wa.me/`), `body`* (1 to 4000 characters, as it left the screen) | the `message_log` row, with `kind` and `user_name`. Status `prepared`. Journal line `whatsapp.opened` on the person (the kind and the file, never the text) |

A prepared message: `person_id`, `name`, `booking_id`, `booking_ref`, `traveller_id` (null for a balance), `departure_id`,
`trip_label`, `departs_on`, `recipient` (`person_id`, `name`, `number`, `digits`, `own`; or null), `body`, `missing`
(names of the values left unknown), `applies`, `reason`, `last_opened` (`at`, `user_name`, `count`; or null: this kind
was never opened for this person on this file).

`reason` when `applies` is false (then `body` is empty): `nothing_missing`, `no_balance`, `no_departure`, `visa_not_ready`.

## Rule codes (422)

| code | when |
|---|---|
| `not_on_file` | the person is not an active traveller of this file (not its customer, for a balance), or the file is not open |
| `unknown_number` | `to` is none of the usable numbers of the person or of the customer of the file: the history must not say a message went to someone on a number that is not theirs |

## What "opened" means

The record says the agent opened WhatsApp with this text. Whether the message was sent, delivered or read is known to
WhatsApp only: the status stays `prepared` and `sent_at` stays empty. Each press of the link is one record, so a message
opened twice shows twice. Sending by the system itself (a provider's API) waits for the owner's account and is not part
of this module.
