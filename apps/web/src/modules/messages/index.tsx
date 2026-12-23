// Messages: the five WhatsApp messages an agency prepares for its travellers (missing papers, balance to pay, meeting
// invitation, trip programme, visa ready), for one person or for every traveller of a departure. The text is prepared
// here and opened in the agent's own WhatsApp: nothing is sent by the system, and no outside account is needed.
// No menu entry: the pages are reached from a customer, a file, a departure and the visa follow-up.
// The agency's own wording is a settings page (/settings/messages). Server module: apps/server/src/modules/messages.
import { defineModule, lazyPage } from '../../core/module';
import { MESSAGES_DICTIONARY } from './i18n';

// Each page is a file of its own, fetched when it is first opened.
const DepartureMessagesPage = lazyPage(() => import('./DepartureMessagesPage'), 'DepartureMessagesPage');
const PersonMessagePage = lazyPage(() => import('./PersonMessagePage'), 'PersonMessagePage');

/** Any one of the rights a message needs opens the pages; each message then asks for its own (as the server does). */
const RIGHTS = ['visa.read', 'bookings.read', 'departures.read'] as const;

export default defineModule({
  id: 'messages',
  routes: [
    { path: 'messages/whatsapp/person/:personId', element: <PersonMessagePage />, permission: RIGHTS },
    { path: 'messages/whatsapp/departure/:departureId', element: <DepartureMessagesPage />, permission: RIGHTS },
  ],
  i18n: MESSAGES_DICTIONARY,
});
