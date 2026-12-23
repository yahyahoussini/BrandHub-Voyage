// Who is signed in. The session itself is an HttpOnly cookie the browser never reads: this file only knows what
// GET /api/auth/me answers, and forgets it the moment any request comes back 401.
//
// Quick lock: the person steps away and locks (a button, Ctrl + Shift + L, or the agency's idle time). The server
// then answers this session nothing until the password is typed again; here everything that was loaded is dropped
// and the whole application is replaced by a blank lock screen, in every tab of this browser.
//
// Working offline (core/offline): once the server has answered /auth/me, this user's store on the device is opened.
// A page loaded without the connection, in a window where the user was signed in, comes back from that store.
// Locking or losing the session closes the store; signing out revokes the device and deletes it.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { resolveSettings, type AgencySettings, type AgencyStatus, type Locale, type Permission } from '@voyage/shared';
import { ApiError, LAUNCH_HEADER, LAUNCH_NEW, lockedWhenLastSeen, tellOtherTabs, type LockReason } from '@voyage/ui';
import { api, launch, offline } from './api';
import type { PermissionRule } from './module';

export interface SessionUser {
  id: string;
  email: string;
  full_name: string;
  locale: Locale;
  branch_id: string | null;
  must_change_password: boolean;
}

export interface SessionAgency {
  id: string;
  slug: string;
  trade_name: string;
  legal_name: string;
  status: AgencyStatus;
  default_currency: string;
  default_locale: Locale;
  /** IANA name, e.g. Africa/Casablanca: the agency's day and its clock, whatever the device is set to. */
  timezone: string;
  /** As stored: only what the agency changed. useAuth().settings has the defaults filled in. */
  settings: Partial<AgencySettings> | null;
}

export interface SessionBranch {
  id: string;
  code: string;
  name: string;
  city: string | null;
  is_head_office: boolean;
  is_active: boolean;
}

/** The answer of GET /api/auth/me. */
export interface Me {
  user: SessionUser;
  agency: SessionAgency;
  permissions: Permission[];
  /** null: every branch. Otherwise the branches this user is limited to. */
  branch_ids: string[] | null;
  branches: SessionBranch[];
  server_time: string;
}

export type BlockedCode = 'agency_suspended' | 'agency_closed';

export type AuthState =
  | { status: 'loading' }
  /** reason says how the person got here, so the sign-in page knows whether to bring them back where they were. */
  | { status: 'anonymous'; reason: 'none' | 'expired' | 'signed_out' }
  | { status: 'blocked'; code: BlockedCode }
  /** The first load failed for a reason that is not about the session (no network, server down). */
  | { status: 'unreachable'; error: unknown }
  /**
   * The session is locked: nothing of the application is drawn until the password is typed again.
   * launched: nobody locked it; the application was closed and opened again, and each launch asks the password.
   */
  | { status: 'locked'; launched?: boolean }
  | { status: 'signed_in'; me: Me };

export interface AuthContextValue {
  state: AuthState;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
  updateUser: (patch: Partial<SessionUser>) => void;
}

/** Filled by <AuthProvider>. Exported so the shell can be drawn around a given session in tests. */
export const AuthContext = createContext<AuthContextValue | null>(null);

/** The name under which this application keeps its lock word in the browser's storage (the back office has its own). */
export const LOCK_NAME = 'voyage';

/** While this browser shows the lock but the server could not be told, the word is sent again this often. */
export const LOCK_RETRY_MS = 5_000;

export interface SessionLockActions {
  /** Locks now: this tab, the other tabs, and the session on the server. */
  lock: (reason?: LockReason) => void;
  /** Throws the server's refusal (bad_credentials with tries_left); a 401 means the session is over. */
  unlock: (password: string) => Promise<void>;
  /** Another tab locked: drop everything here too. */
  lockedElsewhere: () => void;
  /** Another tab was unlocked: ask the server again. */
  unlockedElsewhere: () => void;
  /** Someone is at the keyboard: tell the server, so it does not lock by itself. */
  alive: () => void;
}

/** Filled by <AuthProvider>. Absent where the shell is drawn around a given session in tests: then nothing offers to lock. */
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

const ASK_LAUNCH_KEY = { headers: { [LAUNCH_HEADER]: LAUNCH_NEW } };

/** The session is open on the server, but this page does not hold the key of the launch it was opened in. */
function needsLaunchKey(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'session_locked' && (error.details as { launch?: unknown } | null | undefined)?.launch === true;
}

function isBlockedCode(code: string): code is BlockedCode {
  return code === 'agency_suspended' || code === 'agency_closed';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  // A page loaded while a tab of this browser shows the lock starts on the lock, not on a flash of the application.
  const [state, setState] = useState<AuthState>(() => (lockedWhenLastSeen(LOCK_NAME) ? { status: 'locked' } : { status: 'loading' }));
  const stateRef = useRef(state);
  stateRef.current = state;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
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
        const me = await api.get<Me>('/auth/me').catch(async (error: unknown) => {
          // A reload, or a new tab beside an open one: the page before, or the other tab, still has the key.
          if (!needsLaunchKey(error) || !(await launch.recover())?.key) throw error;
          return api.get<Me>('/auth/me');
        });
        if (stateRef.current.status === 'locked' && !opened) {
          // This browser shows the lock but the server answers: the word never reached it. The lock stays and the
          // server is told again. Only the password opens it.
          void sendLock('manual');
          return;
        }
        setState({ status: 'signed_in', me });
        void offline.start(me);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          forgetLock();
          launch.forget();
          setState((current) =>
            current.status === 'anonymous' ? current : { status: 'anonymous', reason: current.status === 'signed_in' || current.status === 'locked' ? 'expired' : 'none' },
          );
        } else if (error instanceof ApiError && error.code === 'session_locked') {
          const shown = stateRef.current;
          const launched = needsLaunchKey(error) && shown.status !== 'locked';
          // This browser shows the lock but the server holds the session as open: the word never reached it.
          if (needsLaunchKey(error) && shown.status === 'locked' && !shown.launched) void sendLock('manual');
          offline.suspend();
          launch.forget();
          setState((current) => (current.status === 'locked' ? current : { status: 'locked', launched }));
        } else if (stateRef.current.status === 'locked') {
          // The lock is up and the server did not say "open": the lock stays up.
        } else if (error instanceof ApiError && isBlockedCode(error.code)) {
          setState({ status: 'blocked', code: error.code });
        } else if (stateRef.current.status !== 'signed_in') {
          // No connection: in a window where this user was signed in, the work goes on from the device's copy.
          const kept = error instanceof ApiError && error.code === 'network' ? await offline.resume() : null;
          if (kept) setState({ status: 'signed_in', me: kept });
          else setState({ status: 'unreachable', error });
        } else {
          // A refresh that failed for another reason leaves the session as it was; the caller shows the failure.
          throw error;
        }
      }
    },
    [sendLock],
  );

  useEffect(() => {
    // Any request, anywhere in the application, that the server answers with 401 means the session is over:
    // what was loaded for this user is dropped and the guard sends the person to the sign-in page.
    api.onUnauthorized = () => {
      if (stateRef.current.status !== 'signed_in' && stateRef.current.status !== 'locked') return;
      offline.suspend();
      launch.forget();
      forgetLock();
      setState({ status: 'anonymous', reason: 'expired' });
      queryClient.clear();
    };
    api.onError = (error) => {
      if (isBlockedCode(error.code) && stateRef.current.status !== 'locked') {
        setState({ status: 'blocked', code: error.code });
        queryClient.clear();
      }
      // The server locked the session (the idle time passed, or another browser tab asked): nothing loaded stays.
      if (error.code === 'session_locked' && stateRef.current.status === 'signed_in') {
        offline.suspend();
        launch.forget();
        stateRef.current = { status: 'locked' };
        setState({ status: 'locked' });
        queryClient.clear();
        // A tab that only missed the new key of this launch does not lock the one that has it.
        if (!needsLaunchKey(error)) tellOtherTabs(LOCK_NAME, 'locked');
      }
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
    async (email: string, password: string) => {
      const opened = await api.post<OpenedAnswer | undefined>('/auth/login', { email, password }, ASK_LAUNCH_KEY);
      launch.set(opened?.launch_key);
      forgetLock();
      queryClient.clear();
      await load(true);
    },
    [load, queryClient],
  );

  const signOut = useCallback(async () => {
    // The device is revoked while the session can still say so, then everything it kept is deleted.
    await offline.wipe();
    try {
      await api.post('/auth/logout');
    } catch {
      // Even when the server cannot be reached, this browser must stop showing the user's data.
    }
    forgetLock();
    launch.forget();
    setState({ status: 'anonymous', reason: 'signed_out' });
    queryClient.clear();
  }, [queryClient]);

  const lock = useCallback(
    (reason: LockReason = 'manual') => {
      if (stateRef.current.status !== 'signed_in') return;
      // First what the eye can see: the application leaves the screen at once, here and in the other tabs.
      offline.suspend();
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
    offline.suspend();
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

  const updateUser = useCallback((patch: Partial<SessionUser>) => {
    setState((current) => (current.status === 'signed_in' ? { status: 'signed_in', me: { ...current.me, user: { ...current.me.user, ...patch } } } : current));
  }, []);

  const value = useMemo<AuthContextValue>(() => ({ state, signIn, signOut, refresh, updateUser }), [state, signIn, signOut, refresh, updateUser]);
  const lockActions = useMemo<SessionLockActions>(() => ({ lock, unlock, lockedElsewhere, unlockedElsewhere, alive }), [lock, unlock, lockedElsewhere, unlockedElsewhere, alive]);
  return (
    <AuthContext.Provider value={value}>
      <SessionLockContext.Provider value={lockActions}>{children}</SessionLockContext.Provider>
    </AuthContext.Provider>
  );
}

/** For the shell itself: the raw state (loading, anonymous, blocked, signed in) and the sign-in / sign-out actions. */
export function useAuthState(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuthState() needs <AuthProvider> above it');
  return value;
}

export interface Auth {
  user: SessionUser;
  agency: SessionAgency;
  /** The agency's rules (deposit %, balance days, stamp duty, prefixes…), defaults filled in. */
  settings: AgencySettings;
  branches: SessionBranch[];
  /** null: the user works in every branch. Otherwise the ids they are limited to. */
  branchIds: string[] | null;
  permissions: ReadonlySet<Permission>;
  /** May the user do this? With a list, any one of them is enough; with nothing, yes. Hide what they may not do: the server refuses it anyway. */
  can: (permission: PermissionRule | null | undefined) => boolean;
  signOut: () => Promise<void>;
  /** Loads /auth/me again (after something that changes the user, the agency's settings or the branches). */
  refresh: () => Promise<void>;
  /** Applies a change already saved through PATCH /auth/me to what the application shows. */
  updateUser: (patch: Partial<SessionUser>) => void;
}

export function allows(permissions: ReadonlySet<Permission>, rule: PermissionRule | null | undefined): boolean {
  if (rule === null || rule === undefined) return true;
  if (typeof rule === 'string') return permissions.has(rule);
  return rule.length === 0 || rule.some((permission) => permissions.has(permission));
}

const NO_PERMISSIONS: ReadonlySet<Permission> = new Set();

/**
 * For every page and module: the signed-in user, their agency and what they may do.
 * Pages are only drawn behind the sign-in guard, so `user` and `agency` are always there.
 */
export function useAuth(): Auth {
  const { state, signOut, refresh, updateUser } = useAuthState();
  const me = state.status === 'signed_in' ? state.me : null;
  const permissions = useMemo<ReadonlySet<Permission>>(() => (me ? new Set(me.permissions) : NO_PERMISSIONS), [me]);
  const can = useCallback((rule: PermissionRule | null | undefined) => allows(permissions, rule), [permissions]);
  if (!me) throw new Error('useAuth() is for pages behind the sign-in guard; use useAuthState() where nobody may be signed in');
  return useMemo<Auth>(
    () => ({
      user: me.user,
      agency: me.agency,
      settings: resolveSettings(me.agency.settings),
      branches: me.branches,
      branchIds: me.branch_ids,
      permissions,
      can,
      signOut,
      refresh,
      updateUser,
    }),
    [me, permissions, can, signOut, refresh, updateUser],
  );
}
