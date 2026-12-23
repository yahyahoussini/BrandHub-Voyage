// Departures: the group trips of the agency (Umrah, organised tours) with their tiers, stays, flights, price grid,
// extras, rooms and staff. Server module: apps/server/src/modules/departures.
import { defineModule, lazyPage } from '../../core/module';
import { DEPARTURES_DICTIONARY } from './i18n';

// Each page is a file of its own, fetched when it is first opened.
const DeparturesPage = lazyPage(() => import('./DeparturesPage'), 'DeparturesPage');
const DepartureFormPage = lazyPage(() => import('./DepartureFormPage'), 'DepartureFormPage');
const DeparturePage = lazyPage(() => import('./DeparturePage'), 'DeparturePage');

export default defineModule({
  id: 'departures',
  nav: [{ to: '/departures', label: 'departures.nav', icon: 'departure', permission: 'departures.read', group: 'operations', order: 10 }],
  routes: [
    { path: 'departures', element: <DeparturesPage />, permission: 'departures.read' },
    { path: 'departures/new', element: <DepartureFormPage />, permission: 'departures.write' },
    { path: 'departures/:id', element: <DeparturePage />, permission: 'departures.read' },
  ],
  i18n: DEPARTURES_DICTIONARY,
});
