// The quality module: what travellers say after the trip, what went wrong during it, how suppliers performed.
import { defineModule, lazyPage } from '../../core/module';
import { ar, en, fr } from './i18n';

// Each page is a file of its own, fetched when it is first opened.
const FeedbackPage = lazyPage(() => import('./pages/FeedbackPage'), 'FeedbackPage');
const IncidentsPage = lazyPage(() => import('./pages/IncidentsPage'), 'IncidentsPage');
const AgencyReviewsPage = lazyPage(() => import('./pages/public/AgencyReviewsPage'), 'AgencyReviewsPage');
const FeedbackFormPage = lazyPage(() => import('./pages/public/FeedbackFormPage'), 'FeedbackFormPage');
const SupplierReviewsPage = lazyPage(() => import('./pages/SupplierReviewsPage'), 'SupplierReviewsPage');

export default defineModule({
  id: 'quality',
  nav: [
    { to: '/quality/feedback', label: 'quality.nav.feedback', icon: 'feedback', permission: 'quality.read', group: 'quality', order: 100 },
    { to: '/quality/incidents', label: 'quality.nav.incidents', icon: 'incident', permission: 'quality.read', group: 'quality', order: 101 },
    { to: '/quality/supplier-reviews', label: 'quality.nav.supplier_reviews', icon: 'star', permission: 'quality.read', group: 'quality', order: 102 },
  ],
  routes: [
    { path: 'quality/feedback', element: <FeedbackPage />, permission: 'quality.read' },
    { path: 'quality/incidents', element: <IncidentsPage />, permission: 'quality.read' },
    { path: 'quality/supplier-reviews', element: <SupplierReviewsPage />, permission: 'quality.read' },
  ],
  // Opened without signing in: the traveller's review form behind an invitation link, and the agency's published reviews.
  publicRoutes: [
    { path: 'avis/:token', element: <FeedbackFormPage /> },
    { path: 'agences/:slug/avis', element: <AgencyReviewsPage /> },
  ],
  i18n: { fr, ar, en },
});
