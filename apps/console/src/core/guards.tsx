// Who may see the back office. The server checks every request again: this guard only keeps people away from
// pages that could not load anything for them, and puts the two forced steps before everything else.
import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { EnrolPage } from './pages/EnrolPage';
import { ForcedPasswordPage } from './pages/PasswordPages';
import { useSessionState } from './session';

export const SIGN_IN_PATH = '/sign-in';

/**
 * Where to go after signing in: the address the person was sent away from, when it is an address of this
 * application. Anything else ('//host', 'https://…', a backslash trick) falls back to the first page.
 */
export function safeNext(next: string | null): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\') || next.startsWith(SIGN_IN_PATH)) return '/';
  return next;
}

/** Everything behind it needs a session, a password of one's own, and a linked authenticator, in that order. */
export function RequireSession({ children }: { children: ReactNode }) {
  const { state } = useSessionState();
  const location = useLocation();

  if (state.status === 'signed_in') {
    // A password another administrator has seen is replaced before anything else is shown.
    if (state.mustChangePassword) return <ForcedPasswordPage />;
    // No authenticator yet, or a colleague reset it: link one before any work.
    if (!state.admin.totp_enabled) return <EnrolPage />;
    return children;
  }
  if (state.status !== 'anonymous') return null;

  const here = `${location.pathname}${location.search}${location.hash}`;
  // After a deliberate sign-out the next person starts at the first page, not where the last one was.
  const target = state.reason === 'signed_out' || here === '/' ? SIGN_IN_PATH : `${SIGN_IN_PATH}?next=${encodeURIComponent(here)}`;
  return <Navigate to={target} replace />;
}
