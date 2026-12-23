// Commissions: rules for partners (agents, sub-agents), sellers and suppliers; what each one earned, is owed and was paid.
// Server module: apps/server/src/modules/commissions.
import { defineModule, lazyPage } from '../../core/module';
import { COMMISSIONS_DICTIONARY } from './i18n';

// Each page is a file of its own, fetched when it is first opened.
const CommissionsPage = lazyPage(() => import('./CommissionsPage'), 'CommissionsPage');

const READ = ['commissions.read', 'commissions.manage'] as const;

export default defineModule({
  id: 'commissions',
  nav: [{ to: '/commissions', label: 'commissions.nav', icon: 'commission', permission: READ, group: 'money', order: 85 }],
  routes: [{ path: 'commissions', element: <CommissionsPage />, permission: READ }],
  i18n: COMMISSIONS_DICTIONARY,
});
