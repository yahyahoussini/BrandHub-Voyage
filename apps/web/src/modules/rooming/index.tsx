// Rooming: who sleeps with whom on each hotel stay of a departure, the publication of the list and the list the
// hotel receives. Reached from a departure's page; no navigation entry of its own. Server module: apps/server/src/modules/rooming.
import { defineModule, lazyPage } from '../../core/module';
import { ROOMING_DICTIONARY } from './i18n';

// Each page is a file of its own, fetched when it is first opened.
const RoomingPage = lazyPage(() => import('./RoomingPage'), 'RoomingPage');
const RoomingPrintPage = lazyPage(() => import('./RoomingPrintPage'), 'RoomingPrintPage');

export default defineModule({
  id: 'rooming',
  routes: [{ path: 'rooming/:departureId', element: <RoomingPage />, permission: 'rooming.read' }],
  printRoutes: [{ path: 'rooming/:planId', element: <RoomingPrintPage />, permission: 'rooming.read' }],
  i18n: ROOMING_DICTIONARY,
});
