// The sales module: the screens agents sell from (creation, the file, the list) and the printable documents.
import { defineModule, lazyPage } from '../../core/module';
import { dictionaries } from './i18n';

// Each page is a file of its own, fetched when it is first opened.
const BookingDocumentPrint = lazyPage(() => import('./BookingDocumentPrint'), 'default');
const BookingPage = lazyPage(() => import('./BookingPage'), 'default');
const BookingsPage = lazyPage(() => import('./BookingsPage'), 'default');
const NewBookingPage = lazyPage(() => import('./NewBookingPage'), 'default');

export default defineModule({
  id: 'bookings',
  nav: [
    { to: '/bookings/new', label: 'bookings.nav_new', icon: 'add', permission: 'bookings.write', group: 'sales', order: 5 },
    { to: '/bookings', label: 'bookings.nav', icon: 'booking', permission: 'bookings.read', group: 'sales', order: 10 },
  ],
  routes: [
    { path: 'bookings', element: <BookingsPage />, permission: 'bookings.read' },
    { path: 'bookings/new', element: <NewBookingPage />, permission: 'bookings.write' },
    { path: 'bookings/:id', element: <BookingPage />, permission: 'bookings.read' },
  ],
  printRoutes: [{ path: 'booking-documents/:id', element: <BookingDocumentPrint />, permission: 'bookings.read' }],
  i18n: dictionaries,
});
