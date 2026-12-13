// Who is signed in to the back office. The session is an HttpOnly cookie the browser never reads: this file only
// knows what the server answers, and forgets it the moment any request comes back 401.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@voyage/ui';
import { api } from './api';

/** The administrator as GET /console-api/auth/me answers it. */
export interface SessionAdmin {
  id: string;
  email: string;
  full_name: string;
  totp_enabled: boolean;
}

/** GET /console-api/auth/state */
interface AuthStateAnswer {
  needs_setup: boolean;
  setup_enabled: boolean;
}

export type AnonymousReason = 'none' | 'expired' | 'signed_out' | 'setup_done';

export type SessionState =
  | { status: 'loading' }
  /** The first load failed for a reason that is not about the session (no network, server down). */
  | { status: 'unreachable'; error: unknown }
  /** The server answers this host or this IP address with "not found": the back office is closed to it. */
  | { status: 'refused' }
  /** No administrator exists yet: the first one is created with the setup code, when the server allows it. */
  | { status: 'setup'; setupEnabled: boolean }
  | { status: 'anonymous'; reason: AnonymousReason }
  /** mustChangePassword: the password was handed over by a colleague and has to be replaced before any work. */
  | { status: 'signed_in'; admin: SessionAdmin; mustChangePassword: boolean };

export interface SessionContextValue {
  state: SessionState;
  /** Throws the server's refusal: `totp_required` asks for the authenticator code, `bad_totp` says it was wrong. */
  signIn: (email: string, password: string, totp?: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
  /** The first administrator has just been created: on to the sign-in page. */
  setupDone: () => void;
}

/** Filled by <SessionProvider>. Exported so the application can be drawn around a given session in tests. */
export const SessionContext = createContext<SessionContextValue | null>(null);

function codeOf(error: unknown): string | null {
  return error instanceof ApiError ? error.code : null;
}

/** GET /console-api/admins/me: the one endpoint of the back office that answers an administrator who is held back. */
interface AccountAnswer {
  must_change_password: boolean;
}

/**
 * /auth/me says who is signed in; /admins/me says what this person has to put right first. Asked before the shell
 * is drawn, so no page starts loading only to be refused.
 */
async function passwordMustBeReplaced(): Promise<boolean> {
  try {
    const account = await api.get<AccountAnswer>('/admins/me');
    return account.must_change_password === true;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) throw error;
    // Anything else is not about the account: the pages will say what fails when they load, and a refusal
    // "password_change_required" from any of them brings the forced page all the same (see onError below).
    return false;
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<SessionState>({ status: 'loading' });
  const stateRef = useRef(state);
  stateRef.current = state;

  const loadAnonymous = useCallback(async (reason: AnonymousReason) => {
    try {
      const answer = await api.get<AuthStateAnswer>('/auth/state');
      if (answer.needs_setup) setState({ status: 'setup', setupEnabled: answer.setup_enabled });
      else setState((current) => (current.status === 'anonymous' ? current : { status: 'anonymous', reason }));
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) setState({ status: 'refused' });
      else setState({ status: 'unreachable', error });
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const { admin } = await api.get<{ admin: SessionAdmin }>('/auth/me');
      const mustChangePassword = await passwordMustBeReplaced();
      setState({ status: 'signed_in', admin, mustChangePassword });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await loadAnonymous(stateRef.current.status === 'signed_in' ? 'expired' : 'none');
      } else if (error instanceof ApiError && error.status === 404) {
        setState({ status: 'refused' });
      } else if (stateRef.current.status !== 'signed_in') {
        setState({ status: 'unreachable', error });
      } else {
        // A refresh that failed for another reason leaves the session as it was; the caller shows the failure.
        throw error;
      }
    }
  }, [loadAnonymous]);

  useEffect(() => {
    // Any request, anywhere in the application, that the server answers with 401 means the session is over:
    // what was loaded for this administrator is dropped and the guard sends the person to the sign-in page.
    api.onUnauthorized = () => {
      if (stateRef.current.status !== 'signed_in') return;
      setState({ status: 'anonymous', reason: 'expired' });
      queryClient.clear();
    };
    api.onError = (error) => {
      const current = stateRef.current;
      if (current.status !== 'signed_in') return;
      // A colleague reset this account while it was open: the same forced pages as right after signing in.
      if (error.code === 'password_change_required' && !current.mustChangePassword) setState({ ...current, mustChangePassword: true });
      if (error.code === 'totp_enrolment_required' && current.admin.totp_enabled) setState({ ...current, admin: { ...current.admin, totp_enabled: false } });
    };
    void load();
    return () => {
      api.onUnauthorized = null;
      api.onError = null;
    };
  }, [load, queryClient]);

  const signIn = useCallback(
    async (email: string, password: string, totp?: string) => {
      await api.post('/auth/login', totp === undefined ? { email, password } : { email, password, totp });
      queryClient.clear();
      await load();
    },
    [load, queryClient],
  );

  const signOut = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // Even when the server cannot be reached, this browser must stop showing the back office.
    }
    setState({ status: 'anonymous', reason: 'signed_out' });
    queryClient.clear();
  }, [queryClient]);

  const setupDone = useCallback(() => setState({ status: 'anonymous', reason: 'setup_done' }), []);

  const value = useMemo<SessionContextValue>(() => ({ state, signIn, signOut, refresh: load, setupDone }), [state, signIn, signOut, load, setupDone]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

/** For the frame itself: the raw state and the sign-in / sign-out actions. */
export function useSessionState(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSessionState() needs <SessionProvider> above it');
  return value;
}

export interface Session {
  admin: SessionAdmin;
  signOut: () => Promise<void>;
  /** Loads the session again (after a password change, after linking the authenticator). */
  refresh: () => Promise<void>;
}

/** For every page behind the sign-in guard: the signed-in administrator. */
export function useSession(): Session {
  const { state, signOut, refresh } = useSessionState();
  const admin = state.status === 'signed_in' ? state.admin : null;
  if (!admin) throw new Error('useSession() is for pages behind the sign-in guard; use useSessionState() where nobody may be signed in');
  return useMemo<Session>(() => ({ admin, signOut, refresh }), [admin, signOut, refresh]);
}
