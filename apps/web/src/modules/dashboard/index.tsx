// Dashboard: the first page of the day (/), the to-do list (/todo) and what customers still owe (/balances).
// Server module: apps/server/src/modules/dashboard.
import { defineModule, lazyPage } from '../../core/module';
import { DASHBOARD_DICTIONARY } from './i18n';

// Each page is a file of its own, fetched when it is first opened.
const BalancesPage = lazyPage(() => import('./BalancesPage'), 'BalancesPage');
const HomePage = lazyPage(() => import('./HomePage'), 'HomePage');
const TodoPage = lazyPage(() => import('./TodoPage'), 'TodoPage');

export default defineModule({
  id: 'dashboard',
  home: true,
  nav: [
    { to: '/', label: 'dashboard.nav.home', icon: 'home', group: 'home', order: 1 },
    { to: '/todo', label: 'dashboard.nav.todo', icon: 'check-all', group: 'home', order: 2 },
    // Among the money pages, after the receipts: whoever collects payments or reads the reports follows what is owed.
    { to: '/balances', label: 'dashboard.nav.balances', icon: 'balance', permission: ['payments.read', 'reports.read'], group: 'money', order: 35 },
  ],
  routes: [
    { index: true, element: <HomePage /> },
    { path: 'todo', element: <TodoPage /> },
    { path: 'balances', element: <BalancesPage />, permission: ['payments.read', 'reports.read'] },
  ],
  i18n: DASHBOARD_DICTIONARY,
});
