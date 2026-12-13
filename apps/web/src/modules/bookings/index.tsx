// The sales module: the screens agents sell from (creation, the file, the list) and the printable documents.
import { defineModule } from '../../core/module';
import { dictionaries } from './i18n';
import BookingDocumentPrint from './BookingDocumentPrint';
import BookingPage from './BookingPage';
import BookingsPage from './BookingsPage';
import NewBookingPage from './NewBookingPage';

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
