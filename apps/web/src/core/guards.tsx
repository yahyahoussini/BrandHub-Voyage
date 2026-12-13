// Who may see what. The server checks every request again: these guards only keep people away from pages
// that could not load anything for them.
import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation, type RouteObject } from 'react-router-dom';
import { useAuth, useAuthState } from './auth';
import type { ModuleRoute, PermissionRule } from './module';
import { ForbiddenPage } from './pages/ForbiddenPage';
import { ForcedPasswordPage } from './pages/ChangePasswordPage';

export const SIGN_IN_PATH = '/sign-in';

/**
 * Where to go after signing in: the address the person was sent away from, when it is an address of this
 * application. Anything else ('//host', 'https://…', a backslash trick) falls back to the first page.
 */
export function safeNext(next: string | null): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\') || next.startsWith(SIGN_IN_PATH)) return '/';
  return next;
}

/** Everything behind it needs a session. Without one the person goes to the sign-in page and comes back afterwards. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { state } = useAuthState();
  const location = useLocation();

  if (state.status === 'signed_in') {
    // A password set by somebody else (a new account, a reset) is replaced before anything else is shown.
    if (state.me.user.must_change_password) return <ForcedPasswordPage />;
    return children;
  }
  if (state.status !== 'anonymous') return null;

  const here = `${location.pathname}${location.search}${location.hash}`;
  // After a deliberate sign-out the next person starts at the first page, not where the last one was.
  const target = state.reason === 'signed_out' || here === '/' ? SIGN_IN_PATH : `${SIGN_IN_PATH}?next=${encodeURIComponent(here)}`;
  return <Navigate to={target} replace />;
}

/**
 * Shows its content only to users holding the permission (any one of a list); the others get "Accès refusé".
 * With no children it guards the routes nested under it.
 */
export function RequirePermission({ permission, children }: { permission: PermissionRule; children?: ReactNode }) {
  const { can } = useAuth();
  if (!can(permission)) return <ForbiddenPage />;
  return children ?? <Outlet />;
}

function guard(route: ModuleRoute): RouteObject {
  const { permission, ...rest } = route;
  const plain: RouteObject = rest.index === true ? rest : { ...rest, children: rest.children?.map(guard) };
  if (permission === undefined) return plain;
  // A pathless parent, so the guard works the same for element, Component and lazy routes.
  return { element: <RequirePermission permission={permission} />, children: [plain] };
}

/** Module routes as the router takes them, each `permission` turned into a guard. */
export function guardRoutes(routes: readonly ModuleRoute[]): RouteObject[] {
  return routes.map(guard);
}
