// Rooming: who sleeps with whom on each hotel stay of a departure, the publication of the list and the list the
// hotel receives. Reached from a departure's page; no navigation entry of its own. Server module: apps/server/src/modules/rooming.
import { defineModule } from '../../core/module';
import { ROOMING_DICTIONARY } from './i18n';
import { RoomingPage } from './RoomingPage';
import { RoomingPrintPage } from './RoomingPrintPage';

export default defineModule({
  id: 'rooming',
  routes: [{ path: 'rooming/:departureId', element: <RoomingPage />, permission: 'rooming.read' }],
  printRoutes: [{ path: 'rooming/:planId', element: <RoomingPrintPage />, permission: 'rooming.read' }],
  i18n: ROOMING_DICTIONARY,
});
