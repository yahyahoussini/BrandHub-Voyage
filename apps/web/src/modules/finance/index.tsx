// The finance module: what the agency owes its suppliers and what it earns — supplier invoices and payments,
// costs of departures, exchange rates, profitability.
import { defineModule, lazyPage } from '../../core/module';
import { ar, en, fr } from './i18n';

// Each page is a file of its own, fetched when it is first opened.
const CostsPage = lazyPage(() => import('./pages/CostsPage'), 'CostsPage');
const FxPage = lazyPage(() => import('./pages/FxPage'), 'FxPage');
const PayablesPage = lazyPage(() => import('./pages/PayablesPage'), 'PayablesPage');
const PnlPage = lazyPage(() => import('./pages/PnlPage'), 'PnlPage');

export default defineModule({
  id: 'finance',
  nav: [
    { to: '/finance/payables', label: 'finance.nav.payables', icon: 'supplier', permission: 'finance.read', group: 'money', order: 90 },
    { to: '/finance/costs', label: 'finance.nav.costs', icon: 'calculator', permission: 'departures.costs', group: 'money', order: 91 },
    { to: '/finance/fx', label: 'finance.nav.fx', icon: 'swap', permission: 'finance.read', group: 'money', order: 93 },
    { to: '/finance/pnl', label: 'finance.nav.pnl', icon: 'chart-line', permission: 'departures.costs', group: 'money', order: 92 },
  ],
  routes: [
    { path: 'finance/payables', element: <PayablesPage />, permission: 'finance.read' },
    { path: 'finance/costs', element: <CostsPage />, permission: 'departures.costs' },
    { path: 'finance/fx', element: <FxPage />, permission: 'finance.read' },
    { path: 'finance/pnl', element: <PnlPage />, permission: 'departures.costs' },
  ],
  i18n: { fr, ar, en },
});
