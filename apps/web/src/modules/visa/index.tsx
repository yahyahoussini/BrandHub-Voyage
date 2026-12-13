// Visa: the follow-up of visa requests across departures and, departure by departure, pilgrim by pilgrim.
// Server module: apps/server/src/modules/visa.
import { defineModule } from '../../core/module';
import { VISA_DICTIONARY } from './i18n';
import { VisaDeparturePage } from './VisaDeparturePage';
import { VisaOverviewPage } from './VisaOverviewPage';

export default defineModule({
  id: 'visa',
  nav: [{ to: '/visa', label: 'visa.nav', icon: 'visa', permission: 'visa.read', group: 'operations', order: 30 }],
  routes: [
    { path: 'visa', element: <VisaOverviewPage />, permission: 'visa.read' },
    { path: 'visa/:departureId', element: <VisaDeparturePage />, permission: 'visa.read' },
  ],
  i18n: VISA_DICTIONARY,
});
