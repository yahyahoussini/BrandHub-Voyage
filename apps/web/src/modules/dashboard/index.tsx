// Dashboard: the first page of the day (/) and the to-do list (/todo). Server module: apps/server/src/modules/dashboard.
import { defineModule } from '../../core/module';
import { HomePage } from './HomePage';
import { DASHBOARD_DICTIONARY } from './i18n';
import { TodoPage } from './TodoPage';

export default defineModule({
  id: 'dashboard',
  home: true,
  nav: [
    { to: '/', label: 'dashboard.nav.home', icon: 'home', group: 'home', order: 1 },
    { to: '/todo', label: 'dashboard.nav.todo', icon: 'check-all', group: 'home', order: 2 },
  ],
  routes: [
    { index: true, element: <HomePage /> },
    { path: 'todo', element: <TodoPage /> },
  ],
  i18n: DASHBOARD_DICTIONARY,
});
