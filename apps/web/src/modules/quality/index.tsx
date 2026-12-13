// The quality module: what travellers say after the trip, what went wrong during it, how suppliers performed.
import { defineModule } from '../../core/module';
import { ar, en, fr } from './i18n';
import { FeedbackPage } from './pages/FeedbackPage';
import { IncidentsPage } from './pages/IncidentsPage';
import { SupplierReviewsPage } from './pages/SupplierReviewsPage';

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
  i18n: { fr, ar, en },
});
