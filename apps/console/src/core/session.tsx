// Who is signed in to the back office. The session is an HttpOnly cookie the browser never reads: this file only
// knows what the server answers, and forgets it the moment any request comes back 401.
//
// Quick lock: the administrator steps away and locks (a button, Ctrl + Shift + L, or ten quiet minutes). The server
// then answers this session nothing until the password is typed again; here everything loaded is dropped and the
// whole back office is replaced by a blank lock screen, in every tab of this browser.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, LAUNCH_HEADER, LAUNCH_NEW, lockedWhenLastSeen, tellOtherTabs, type LockReason } from '@voyage/ui';
import { api, launch } from './api';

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
  /**
   * The session is locked: nothing of the back office is drawn until the password is typed again.
   * launched: nobody locked it; the back office was closed and opened again, and each launch asks the password.
   */
  | { status: 'locked'; launched?: boolean }
  /**
   * mustChangePassword: the password was handed over by a colleague and has to be replaced before any work.
   * idleLockMinutes: the server's idle time; absent when the session is given by a test.
   */
  | { status: 'signed_in'; admin: SessionAdmin; mustChangePassword: boolean; idleLockMinutes?: number };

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

/** The name under which the back office keeps its lock word in the browser's storage (the agencies' application has its own). */
export const LOCK_NAME = 'voyage-console';

/** While this browser shows the lock but the server could not be told, the word is sent again this often. */
export const LOCK_RETRY_MS = 5_000;

export interface SessionLockActions {
  /** Locks now: this tab, the other tabs, and the session on the server. */
  lock: (reason?: LockReason) => void;
  /** Throws the server's refusal (bad_credentials with tries_left); a 401 means the session is over. */
  unlock: (password: string) => Promise<void>;
  lockedElsewhere: () => void;
  unlockedElsewhere: () => void;
  /** Someone is at the keyboard: tell the server, so it does not lock by itself. */
  alive: () => void;
}

/** Filled by <SessionProvider>. Absent where the application is drawn around a given session in tests: then nothing offers to lock. */
export const SessionLockContext = createContext<SessionLockActions | null>(null);

export function useSessionLockActions(): SessionLockActions | null {
  return useContext(SessionLockContext);
}

/** The lock word left in the browser's storage is taken back, so the next page loaded does not start on the lock. */
function forgetLock(): void {
  if (lockedWhenLastSeen(LOCK_NAME)) tellOtherTabs(LOCK_NAME, 'unlocked');
}

/** What the server answers with a password when it was asked for a launch key (LAUNCH_NEW). */
interface OpenedAnswer {
  launch_key?: string;
}

/** GET /console-api/auth/me */
interface MeAnswer {
  admin: SessionAdmin;
  idle_lock_minutes?: number;
}

const ASK_LAUNCH_KEY = { headers: { [LAUNCH_HEADER]: LAUNCH_NEW } };

/** The session is open on the server, but this page does not hold the key of the launch it was opened in. */
function needsLaunchKey(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'session_locked' && (error.details as { launch?: unknown } | null | undefined)?.launch === true;
}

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
  // A page loaded while a tab of this browser shows the lock starts on the lock, not on a flash of the back office.
  const [state, setState] = useState<SessionState>(() => (lockedWhenLastSeen(LOCK_NAME) ? { status: 'locked' } : { status: 'loading' }));
  const stateRef = useRef(state);
  stateRef.current = state;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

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

  /** Tells the server to lock, again and again while it cannot be reached and this browser still shows the lock. */
  const sendLock = useCallback(async (reason: LockReason) => {
    for (;;) {
      try {
        await api.post('/auth/lock', { reason });
        return;
      } catch (error) {
        // A refusal is final (a 401 has already ended the session here); only a server that did not answer is asked again.
        if (error instanceof ApiError && error.status !== 0 && error.status < 500) return;
      }
      await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
      if (!mounted.current || stateRef.current.status !== 'locked') return;
    }
  }, []);

  /** opened: the session has just been unlocked or signed in, so an answer from the server means "open". */
  const load = useCallback(
    async (opened = false) => {
      try {
        const { admin, idle_lock_minutes: idleLockMinutes } = await api.get<MeAnswer>('/auth/me').catch(async (error: unknown) => {
          // A reload, or a new tab beside an open one: the page before, or the other tab, still has the key.
          if (!needsLaunchKey(error) || !(await launch.recover())?.key) throw error;
          return api.get<MeAnswer>('/auth/me');
        });
        if (stateRef.current.status === 'locked' && !opened) {
          // This browser shows the lock but the server answers: the word never reached it. The lock stays and the
          // server is told again. Only the password opens it.
          void sendLock('manual');
          return;
        }
        const mustChangePassword = await passwordMustBeReplaced();
        setState({ status: 'signed_in', admin, mustChangePassword, idleLockMinutes });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          const was = stateRef.current.status;
          forgetLock();
          launch.forget();
          await loadAnonymous(was === 'signed_in' || was === 'locked' ? 'expired' : 'none');
        } else if (error instanceof ApiError && error.code === 'session_locked') {
          const shown = stateRef.current;
          const launched = needsLaunchKey(error) && shown.status !== 'locked';
          // This browser shows the lock but the server holds the session as open: the word never reached it.
          if (needsLaunchKey(error) && shown.status === 'locked' && !shown.launched) void sendLock('manual');
          launch.forget();
          setState((current) => (current.status === 'locked' ? current : { status: 'locked', launched }));
        } else if (stateRef.current.status === 'locked') {
          // The lock is up and the server did not say "open": the lock stays up.
        } else if (error instanceof ApiError && error.status === 404) {
          setState({ status: 'refused' });
        } else if (stateRef.current.status !== 'signed_in') {
          setState({ status: 'unreachable', error });
        } else {
          // A refresh that failed for another reason leaves the session as it was; the caller shows the failure.
          throw error;
        }
      }
    },
    [loadAnonymous, sendLock],
  );

  useEffect(() => {
    // Any request, anywhere in the application, that the server answers with 401 means the session is over:
    // what was loaded for this administrator is dropped and the guard sends the person to the sign-in page.
    api.onUnauthorized = () => {
      if (stateRef.current.status !== 'signed_in' && stateRef.current.status !== 'locked') return;
      forgetLock();
      launch.forget();
      setState({ status: 'anonymous', reason: 'expired' });
      queryClient.clear();
    };
    api.onError = (error) => {
      const current = stateRef.current;
      if (current.status !== 'signed_in') return;
      // The server locked the session (the idle time passed, or another browser tab asked): nothing loaded stays.
      if (error.code === 'session_locked') {
        launch.forget();
        stateRef.current = { status: 'locked' };
        setState({ status: 'locked' });
        queryClient.clear();
        // A tab that only missed the new key of this launch does not lock the one that has it.
        if (!needsLaunchKey(error)) tellOtherTabs(LOCK_NAME, 'locked');
        return;
      }
      // A colleague reset this account while it was open: the same forced pages as right after signing in.
      if (error.code === 'password_change_required' && !current.mustChangePassword) setState({ ...current, mustChangePassword: true });
      if (error.code === 'totp_enrolment_required' && current.admin.totp_enabled) setState({ ...current, admin: { ...current.admin, totp_enabled: false } });
    };
    const stopServing = launch.serve();
    void load();
    return () => {
      stopServing();
      api.onUnauthorized = null;
      api.onError = null;
    };
  }, [load, queryClient]);

  const signIn = useCallback(
    async (email: string, password: string, totp?: string) => {
      const opened = await api.post<OpenedAnswer | undefined>('/auth/login', totp === undefined ? { email, password } : { email, password, totp }, ASK_LAUNCH_KEY);
      launch.set(opened?.launch_key);
      forgetLock();
      queryClient.clear();
      await load(true);
    },
    [load, queryClient],
  );

  const signOut = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // Even when the server cannot be reached, this browser must stop showing the back office.
    }
    forgetLock();
    launch.forget();
    setState({ status: 'anonymous', reason: 'signed_out' });
    queryClient.clear();
  }, [queryClient]);

  const setupDone = useCallback(() => setState({ status: 'anonymous', reason: 'setup_done' }), []);

  const lock = useCallback(
    (reason: LockReason = 'manual') => {
      if (stateRef.current.status !== 'signed_in') return;
      // First what the eye can see: the back office leaves the screen at once, here and in the other tabs.
      launch.forget();
      stateRef.current = { status: 'locked' };
      setState({ status: 'locked' });
      queryClient.clear();
      tellOtherTabs(LOCK_NAME, 'locked');
      void sendLock(reason);
    },
    [queryClient, sendLock],
  );

  const unlock = useCallback(
    async (password: string) => {
      const opened = await api.post<OpenedAnswer | undefined>('/auth/unlock', { password }, ASK_LAUNCH_KEY);
      launch.set(opened?.launch_key);
      tellOtherTabs(LOCK_NAME, 'unlocked');
      await load(true);
    },
    [load],
  );

  const lockedElsewhere = useCallback(() => {
    if (stateRef.current.status !== 'signed_in') return;
    launch.forget();
    stateRef.current = { status: 'locked' };
    setState({ status: 'locked' });
    queryClient.clear();
  }, [queryClient]);

  const unlockedElsewhere = useCallback(() => {
    if (stateRef.current.status === 'locked') void load(true);
  }, [load]);

  const alive = useCallback(() => {
    // A refusal says something only when the session is locked or over, and both are handled where every refusal is.
    api.post('/auth/alive').catch(() => undefined);
  }, []);

  const refresh = useCallback(() => load(), [load]);

  const value = useMemo<SessionContextValue>(() => ({ state, signIn, signOut, refresh, setupDone }), [state, signIn, signOut, refresh, setupDone]);
  const lockActions = useMemo<SessionLockActions>(() => ({ lock, unlock, lockedElsewhere, unlockedElsewhere, alive }), [lock, unlock, lockedElsewhere, unlockedElsewhere, alive]);
  return (
    <SessionContext.Provider value={value}>
      <SessionLockContext.Provider value={lockActions}>{children}</SessionLockContext.Provider>
    </SessionContext.Provider>
  );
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
