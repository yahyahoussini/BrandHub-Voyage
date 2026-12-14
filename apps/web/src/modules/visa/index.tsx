// Visa: the follow-up of visa requests across departures and, departure by departure, pilgrim by pilgrim; and the
// passports the agency keeps: where each one is, the hand-overs, their slips.
// Server module: apps/server/src/modules/visa.
import { defineModule } from '../../core/module';
import { VISA_DICTIONARY } from './i18n';
import { PassportSlipPage } from './PassportSlipPage';
import { VisaDeparturePage } from './VisaDeparturePage';
import { VisaOverviewPage } from './VisaOverviewPage';
import { VisaPassportsPage } from './VisaPassportsPage';

export default defineModule({
  id: 'visa',
  nav: [{ to: '/visa', label: 'visa.nav', icon: 'visa', permission: 'visa.read', group: 'operations', order: 30 }],
  routes: [
    { path: 'visa', element: <VisaOverviewPage />, permission: 'visa.read' },
    { path: 'visa/:departureId', element: <VisaDeparturePage />, permission: 'visa.read' },
    { path: 'visa/:departureId/passports', element: <VisaPassportsPage />, permission: 'visa.read' },
  ],
  printRoutes: [{ path: 'passport-slip', element: <PassportSlipPage />, permission: 'visa.read' }],
  i18n: VISA_DICTIONARY,
});
