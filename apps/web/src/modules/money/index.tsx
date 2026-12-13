// The money module: taking payments, the cash desk, receipts, cheques and LCN, bank deposits, refunds,
// expenses, invoices, and the two printed documents (receipt, invoice).
import { defineModule } from '../../core/module';
import { ar, en, fr } from './i18n';
import { CashDeskPage } from './pages/CashDeskPage';
import { ChequesPage } from './pages/ChequesPage';
import { DepositsPage } from './pages/DepositsPage';
import { ExpensesPage } from './pages/ExpensesPage';
import { InvoicePrintPage } from './pages/InvoicePrintPage';
import { InvoicesPage } from './pages/InvoicesPage';
import { PaymentNewPage } from './pages/PaymentNewPage';
import { ReceiptPrintPage } from './pages/ReceiptPrintPage';
import { ReceiptsPage } from './pages/ReceiptsPage';
import { RefundsPage } from './pages/RefundsPage';

export default defineModule({
  id: 'money',
  nav: [
    { to: '/payments/new', label: 'money.nav.collect', icon: 'payment', permission: 'payments.collect', group: 'money', order: 10 },
    { to: '/cash', label: 'money.nav.cash', icon: 'cash-desk', permission: ['cash.operate', 'cash.supervise'], group: 'money', order: 20 },
    { to: '/payments', label: 'money.nav.receipts', icon: 'receipt', permission: 'payments.read', group: 'money', order: 30 },
    { to: '/cheques', label: 'money.nav.cheques', icon: 'cheque', permission: ['payments.read', 'cash.supervise'], group: 'money', order: 40 },
    { to: '/deposits', label: 'money.nav.deposits', icon: 'bank', permission: ['cash.supervise', 'finance.read'], group: 'money', order: 50 },
    { to: '/refunds', label: 'money.nav.refunds', icon: 'undo', permission: 'payments.read', group: 'money', order: 60 },
    { to: '/expenses', label: 'money.nav.expenses', icon: 'wallet', permission: ['finance.read', 'finance.write'], group: 'money', order: 70 },
    { to: '/invoices', label: 'money.nav.invoices', icon: 'invoice', permission: ['payments.read', 'finance.read'], group: 'money', order: 80 },
  ],
  routes: [
    { path: 'payments/new', element: <PaymentNewPage />, permission: 'payments.collect' },
    { path: 'cash', element: <CashDeskPage />, permission: ['cash.operate', 'cash.supervise'] },
    { path: 'payments', element: <ReceiptsPage />, permission: 'payments.read' },
    { path: 'cheques', element: <ChequesPage />, permission: ['payments.read', 'cash.supervise'] },
    { path: 'deposits', element: <DepositsPage />, permission: ['cash.supervise', 'finance.read'] },
    { path: 'refunds', element: <RefundsPage />, permission: 'payments.read' },
    { path: 'expenses', element: <ExpensesPage />, permission: ['finance.read', 'finance.write'] },
    { path: 'invoices', element: <InvoicesPage />, permission: ['payments.read', 'finance.read'] },
  ],
  printRoutes: [
    { path: 'receipts/:id', element: <ReceiptPrintPage />, permission: 'payments.read' },
    { path: 'invoices/:id', element: <InvoicePrintPage />, permission: ['payments.read', 'finance.read'] },
  ],
  i18n: { fr, ar, en },
});
