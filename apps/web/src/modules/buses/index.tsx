// Buses and seats: the coaches of a departure, for the whole trip or one stay, their passengers and seat numbers,
// filling them family by family, and numbered bus lists printed for the drivers and guides. Reached from a
// departure's page; no navigation entry of its own. Server module: apps/server/src/modules/buses.
import { defineModule, lazyPage } from '../../core/module';
import { BUSES_DICTIONARY } from './i18n';

// Each page is a file of its own, fetched when it is first opened.
const BusesPage = lazyPage(() => import('./BusesPage'), 'BusesPage');
const BusListPrintPage = lazyPage(() => import('./BusListPrintPage'), 'BusListPrintPage');

export default defineModule({
  id: 'buses',
  routes: [{ path: 'buses/:departureId', element: <BusesPage />, permission: 'departures.read' }],
  printRoutes: [{ path: 'bus-lists/:listId', element: <BusListPrintPage />, permission: 'departures.read' }],
  i18n: BUSES_DICTIONARY,
});
