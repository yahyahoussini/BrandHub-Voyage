// The money module: taking payments, the cash desk, receipts, cheques and LCN, bank deposits, refunds,
// expenses, invoices, and the two printed documents (receipt, invoice).
import { defineModule, lazyPage } from '../../core/module';
import { ar, en, fr } from './i18n';

// Each page is a file of its own, fetched when it is first opened.
const CashDeskPage = lazyPage(() => import('./pages/CashDeskPage'), 'CashDeskPage');
const ChequesPage = lazyPage(() => import('./pages/ChequesPage'), 'ChequesPage');
const DepositsPage = lazyPage(() => import('./pages/DepositsPage'), 'DepositsPage');
const ExpensesPage = lazyPage(() => import('./pages/ExpensesPage'), 'ExpensesPage');
const InvoicePrintPage = lazyPage(() => import('./pages/InvoicePrintPage'), 'InvoicePrintPage');
const InvoicesPage = lazyPage(() => import('./pages/InvoicesPage'), 'InvoicesPage');
const PaymentNewPage = lazyPage(() => import('./pages/PaymentNewPage'), 'PaymentNewPage');
const ReceiptPrintPage = lazyPage(() => import('./pages/ReceiptPrintPage'), 'ReceiptPrintPage');
const ReceiptsPage = lazyPage(() => import('./pages/ReceiptsPage'), 'ReceiptsPage');
const RefundsPage = lazyPage(() => import('./pages/RefundsPage'), 'RefundsPage');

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
