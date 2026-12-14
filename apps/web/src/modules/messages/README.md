# Screen module `messages`

The WhatsApp messages the system prepares and the agent sends by hand. No navigation entry: the pages are reached from
the record they are about. Server module: `apps/server/src/modules/messages`.

## Pages

| Address | Right | What it does |
| --- | --- | --- |
| `/messages/whatsapp/person/:personId` | `visa.read`, `bookings.read` or `departures.read` | One person's message. The message is chosen among those the user may prepare (missing papers and visa ready with `visa.read`, balance with `bookings.read`, meeting and programme with `departures.read` or `bookings.read`), the language among French, Arabic and English (the agency's by default), the file when the person is on several. The page shows who receives it and on which number (and says so when it goes to the customer of the file because the traveller has no usable number), the values the system could not fill, and the text, which the agent may correct for this once. "Ouvrir WhatsApp" is a real link to `wa.me` with the text: pressing it records the opening. Under it: when it was last opened and by whom, and "Ouvert ne veut pas dire envoyé". With `crm.read`: the list of every message opened for the person. Address values: `kind`, `booking_id`, `locale`. |
| `/messages/whatsapp/departure/:departureId` | the same | One departure: the same message for each traveller (each file, for a balance). Counts of people concerned, without a number and already opened; "Seulement les personnes concernées" hides the others, who otherwise show the reason in a few words (no paper missing, nothing left to pay, visa not ready). Each row has its own "Ouvrir WhatsApp" and a link to the person's page to correct the text. Address value: `kind`. |

The agency's own wording is a page of the settings module (`/settings/messages`), because the texts are an agency setting.

## Where the links are

- the customer's record: "Message WhatsApp" (any of the three rights, record not archived)
- a booking file, "Autres actions": "Relance du solde par WhatsApp" (the file has a customer and a balance left)
- a departure's visa page: menu "Messages WhatsApp" with "Réclamer les pièces manquantes" and "Annoncer les visas prêts"
- a departure's page: "Messages WhatsApp" (opens the meeting invitation; not on a draft)

## Endpoints called

- `GET /whatsapp-messages/prepare`, `GET /whatsapp-messages/departure/:id`, `GET /whatsapp-messages?person_id=`
- `POST /whatsapp-messages` (each press with a key of its own: two openings are two lines)

Rule codes worded in the dictionary (`error.<code>`): `not_on_file`, `unknown_number`.

## Files

| File | Holds |
| --- | --- |
| `data.ts` | the types of the server's answers and the four hooks |
| `parts.tsx` | what both pages share: the kinds a user may prepare, the text block (right to left in Arabic), the opening link, the meeting fields |
| `PersonMessagePage.tsx`, `DepartureMessagesPage.tsx` | the two pages |
| `i18n.ts` | the module's texts in the three languages. The names of the five messages and of their values are closed lists of the kit (`whatsapp_message_kind`, `whatsapp_value`), because the settings page shows them too |

## Decisions worth knowing

- The opening control is a link, not a button that calls `window.open`: a browser blocks a window opened after an
  answer from the server, and never blocks a link the person pressed. The opening is recorded beside it; when the
  record fails, WhatsApp is open anyway and the page says the opening could not be noted, with the server's reason.
- A text corrected by hand is for this message only. The wording itself is changed in the settings.
- No link is offered while the text is empty, longer than 4000 characters, or while nobody can receive it; the page
  then leads to the record to correct (with `crm.write`).
- Not checked: the link was never opened in a real browser or in WhatsApp (tests run in jsdom).
