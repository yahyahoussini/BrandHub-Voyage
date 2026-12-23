// The catalogue screens: what the agency buys and resells — suppliers and their contracts, hotels, and the price list of
// single services. Server side: apps/server/src/modules/catalogue (contract scans go through the files module).
import { defineModule, lazyPage } from '../../core/module';
import { ar, en, fr } from './i18n';

// Each page is a file of its own, fetched when it is first opened.
const ContractsPage = lazyPage(() => import('./ContractsPage'), 'ContractsPage');
const HotelsPage = lazyPage(() => import('./HotelsPage'), 'HotelsPage');
const ServicesPage = lazyPage(() => import('./ServicesPage'), 'ServicesPage');
const SupplierPage = lazyPage(() => import('./SupplierPage'), 'SupplierPage');
const SuppliersPage = lazyPage(() => import('./SuppliersPage'), 'SuppliersPage');

export default defineModule({
  id: 'catalogue',
  nav: [
    { to: '/suppliers', label: 'catalogue.nav.suppliers', icon: 'supplier', permission: 'catalogue.read', group: 'catalogue', order: 10 },
    { to: '/contracts', label: 'catalogue.nav.contracts', icon: 'contract', permission: 'catalogue.read', group: 'catalogue', order: 20 },
    { to: '/hotels', label: 'catalogue.nav.hotels', icon: 'hotel', permission: 'catalogue.read', group: 'catalogue', order: 30 },
    { to: '/services', label: 'catalogue.nav.services', icon: 'service', permission: 'catalogue.read', group: 'catalogue', order: 40 },
  ],
  routes: [
    { path: 'suppliers', element: <SuppliersPage />, permission: 'catalogue.read' },
    { path: 'suppliers/:id', element: <SupplierPage />, permission: 'catalogue.read' },
    { path: 'hotels', element: <HotelsPage />, permission: 'catalogue.read' },
    { path: 'services', element: <ServicesPage />, permission: 'catalogue.read' },
    { path: 'contracts', element: <ContractsPage />, permission: 'catalogue.read' },
  ],
  i18n: { fr, ar, en },
});
