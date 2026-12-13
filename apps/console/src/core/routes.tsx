// Every address of the back office. The table is separate from the browser router (core/router.tsx) so it can be
// drawn in a test without a browser history.
import { Link, type RouteObject } from 'react-router-dom';
import type { AppLinkProps } from '@voyage/ui';
import { AdminsPage } from '../pages/admins/AdminsPage';
import { AgenciesPage } from '../pages/agencies/AgenciesPage';
import { AgencyCreatePage } from '../pages/agencies/AgencyCreatePage';
import { AgencyDetailPage } from '../pages/agencies/AgencyDetailPage';
import { JournalPage } from '../pages/journal/JournalPage';
import { OverviewPage } from '../pages/overview/OverviewPage';
import { PlansPage } from '../pages/plans/PlansPage';
import { SubscriptionsPage } from '../pages/subscriptions/SubscriptionsPage';
import { ConsoleShell } from './ConsoleShell';
import { RequireSession, SIGN_IN_PATH } from './guards';
import { AccountPage } from './pages/AccountPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { BareRouteErrorPage, RouteErrorPage } from './pages/RouteErrorPage';
import { SignInPage } from './pages/SignInPage';

const OUTSIDE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/** The kit's links, wired to the router: addresses of the application navigate without a page load, others are plain links. */
export function RouterLink({ to, ...rest }: AppLinkProps) {
  if (OUTSIDE.test(to)) return <a href={to} {...rest} />;
  return <Link to={to} {...rest} />;
}

const shellPages: RouteObject[] = [
  { index: true, element: <OverviewPage /> },
  { path: 'agencies', element: <AgenciesPage /> },
  { path: 'agencies/new', element: <AgencyCreatePage /> },
  { path: 'agencies/:id', element: <AgencyDetailPage /> },
  { path: 'subscriptions', element: <SubscriptionsPage /> },
  { path: 'plans', element: <PlansPage /> },
  { path: 'admins', element: <AdminsPage /> },
  { path: 'journal', element: <JournalPage /> },
  { path: 'account', element: <AccountPage /> },
  { path: '*', element: <NotFoundPage /> },
];

export const appRoutes: RouteObject[] = [
  { path: SIGN_IN_PATH, element: <SignInPage />, errorElement: <BareRouteErrorPage /> },
  {
    path: '/',
    element: (
      <RequireSession>
        <ConsoleShell />
      </RequireSession>
    ),
    errorElement: <BareRouteErrorPage />,
    // A page that fails is replaced by a message inside the shell: the navigation stays usable.
    children: [{ errorElement: <RouteErrorPage />, children: shellPages }],
  },
];
