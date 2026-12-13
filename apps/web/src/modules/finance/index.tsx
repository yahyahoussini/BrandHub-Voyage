// The finance module: what the agency owes its suppliers and what it earns — supplier invoices and payments,
// costs of departures, exchange rates, profitability.
import { defineModule } from '../../core/module';
import { ar, en, fr } from './i18n';
import { CostsPage } from './pages/CostsPage';
import { FxPage } from './pages/FxPage';
import { PayablesPage } from './pages/PayablesPage';
import { PnlPage } from './pages/PnlPage';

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
