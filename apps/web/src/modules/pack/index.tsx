// The pilgrim's pack: groups and their guides, the day-by-day programme, then numbered packs printed as badges,
// luggage tags and a booklet, and the public contact page the badges' QR code opens. Reached from a departure's
// page; no navigation entry of its own. Server module: apps/server/src/modules/pack.
import { defineModule, lazyPage } from '../../core/module';
import { PACK_DICTIONARY } from './i18n';

// Each page is a file of its own, fetched when it is first opened.
const ContactPage = lazyPage(() => import('./ContactPage'), 'ContactPage');
const PackPage = lazyPage(() => import('./PackPage'), 'PackPage');
const PackPrintPage = lazyPage(() => import('./PackPrintPage'), 'PackPrintPage');

export default defineModule({
  id: 'pack',
  routes: [{ path: 'pack/:departureId', element: <PackPage />, permission: 'departures.read' }],
  printRoutes: [{ path: 'packs/:packId/:part', element: <PackPrintPage />, permission: 'departures.read' }],
  publicRoutes: [{ path: 'contact/:key', element: <ContactPage /> }],
  i18n: PACK_DICTIONARY,
});
