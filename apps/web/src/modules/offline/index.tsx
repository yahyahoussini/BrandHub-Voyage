// Working offline: the page that shows what this device keeps and will send (/offline), the devices that may work
// offline (/offline/devices), and the provisional receipt printed from the device (/print/offline-receipts/:id).
// The engine itself is core/offline: every request of the application goes through it. Server module:
// apps/server/src/modules/offline.
import { defineModule, lazyPage } from '../../core/module';
import { OFFLINE_DICTIONARY } from './i18n';

// Each page is a file of its own, fetched when it is first opened.
const DevicesPage = lazyPage(() => import('./DevicesPage'), 'DevicesPage');
const OfflinePage = lazyPage(() => import('./OfflinePage'), 'OfflinePage');
const OfflineReceiptPrintPage = lazyPage(() => import('./OfflineReceiptPrintPage'), 'OfflineReceiptPrintPage');

export default defineModule({
  id: 'offline',
  nav: [{ to: '/offline', label: 'offline.nav', icon: 'offline', group: 'admin', order: 900 }],
  routes: [
    { path: 'offline', element: <OfflinePage /> },
    { path: 'offline/devices', element: <DevicesPage /> },
  ],
  printRoutes: [{ path: 'offline-receipts/:id', element: <OfflineReceiptPrintPage />, permission: 'payments.collect' }],
  i18n: OFFLINE_DICTIONARY,
});
