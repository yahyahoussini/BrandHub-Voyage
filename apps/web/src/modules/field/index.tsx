// Departure day: the guide's phone at the airport, on the bus and at the hotel. Roll calls, each traveller's room,
// bus seat, phones and passport, the meetings and hand-overs before the trip, and the Nusuk permit slots. Reached
// from a departure's page; no navigation entry of its own. Server module: apps/server/src/modules/field.
import { defineModule, lazyPage } from '../../core/module';
import { FIELD_DICTIONARY } from './i18n';

// Each page is a file of its own, fetched when it is first opened.
const FieldPage = lazyPage(() => import('./FieldPage'), 'FieldPage');

export default defineModule({
  id: 'field',
  routes: [{ path: 'field/:departureId', element: <FieldPage />, permission: 'departures.read' }],
  i18n: FIELD_DICTIONARY,
});
