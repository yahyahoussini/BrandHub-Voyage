// Every address of the application. Module pages are added from the registry; nothing here names a module.
// The table is separate from the browser router (core/router.tsx) so it can be drawn without a browser in tests.
import { Suspense } from 'react';
import { Link, Outlet, type RouteObject } from 'react-router-dom';
import type { AppLinkProps } from '@voyage/ui';
import { AppShell } from './AppShell';
import { RequireAuth, SIGN_IN_PATH, guardRoutes } from './guards';
import { ChangePasswordPage } from './pages/ChangePasswordPage';
import { HomePage } from './pages/HomePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { ProfilePage } from './pages/ProfilePage';
import { BareRouteErrorPage, RouteErrorPage } from './pages/RouteErrorPage';
import { SignInPage } from './pages/SignInPage';
import { StartingPage } from './pages/StatusPages';
import { hasModuleHome, printRoutes, publicRoutes, shellRoutes } from './registry';

const OUTSIDE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/** The kit's links, wired to the router: addresses of the application navigate without a page load, others are plain links. */
export function RouterLink({ to, ...rest }: AppLinkProps) {
  if (OUTSIDE.test(to)) return <a href={to} {...rest} />;
  return <Link to={to} {...rest} />;
}

/** Print pages and public pages carry their own layout: no header, no navigation. */
function BareFrame() {
  return (
    <Suspense fallback={<StartingPage />}>
      <Outlet />
    </Suspense>
  );
}

const shellPages: RouteObject[] = [
  ...(hasModuleHome ? [] : [{ index: true, element: <HomePage /> }]),
  { path: 'profile', element: <ProfilePage /> },
  { path: 'change-password', element: <ChangePasswordPage /> },
  ...guardRoutes(shellRoutes),
  { path: '*', element: <NotFoundPage /> },
];

/** The pages anyone opens without a session: no guard, no shell. Each brings its own layout. */
const publicPages: RouteObject[] = publicRoutes.map(({ path, ...page }) => ({
  path: `/${path.replace(/^\/+/, '')}`,
  element: <BareFrame />,
  errorElement: <BareRouteErrorPage />,
  children: [{ index: true, ...page }],
}));

export const appRoutes: RouteObject[] = [
  { path: SIGN_IN_PATH, element: <SignInPage />, errorElement: <BareRouteErrorPage /> },
  ...publicPages,
  {
    path: '/print',
    element: (
      <RequireAuth>
        <BareFrame />
      </RequireAuth>
    ),
    errorElement: <BareRouteErrorPage />,
    children: [...guardRoutes(printRoutes), { index: true, element: <NotFoundPage /> }, { path: '*', element: <NotFoundPage /> }],
  },
  {
    path: '/',
    element: (
      <RequireAuth>
        <AppShell />
      </RequireAuth>
    ),
    errorElement: <BareRouteErrorPage />,
    // A page that fails is replaced by a message inside the shell: the navigation stays usable.
    children: [{ errorElement: <RouteErrorPage />, children: shellPages }],
  },
];
