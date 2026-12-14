// Who is signed in. The session itself is an HttpOnly cookie the browser never reads: this file only knows what
// GET /api/auth/me answers, and forgets it the moment any request comes back 401.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { resolveSettings, type AgencySettings, type AgencyStatus, type Locale, type Permission } from '@voyage/shared';
import { ApiError } from '@voyage/ui';
import { api } from './api';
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

function isBlockedCode(code: string): code is BlockedCode {
  return code === 'agency_suspended' || code === 'agency_closed';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const stateRef = useRef(state);
  stateRef.current = state;

  const load = useCallback(async () => {
    try {
      const me = await api.get<Me>('/auth/me');
      setState({ status: 'signed_in', me });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setState((current) => (current.status === 'anonymous' ? current : { status: 'anonymous', reason: current.status === 'signed_in' ? 'expired' : 'none' }));
      } else if (error instanceof ApiError && isBlockedCode(error.code)) {
        setState({ status: 'blocked', code: error.code });
      } else if (stateRef.current.status !== 'signed_in') {
        setState({ status: 'unreachable', error });
      } else {
        // A refresh that failed for another reason leaves the session as it was; the caller shows the failure.
        throw error;
      }
    }
  }, []);

  useEffect(() => {
    // Any request, anywhere in the application, that the server answers with 401 means the session is over:
    // what was loaded for this user is dropped and the guard sends the person to the sign-in page.
    api.onUnauthorized = () => {
      if (stateRef.current.status !== 'signed_in') return;
      setState({ status: 'anonymous', reason: 'expired' });
      queryClient.clear();
    };
    api.onError = (error) => {
      if (isBlockedCode(error.code)) {
        setState({ status: 'blocked', code: error.code });
        queryClient.clear();
      }
    };
    void load();
    return () => {
      api.onUnauthorized = null;
      api.onError = null;
    };
  }, [load, queryClient]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      await api.post('/auth/login', { email, password });
      queryClient.clear();
      await load();
    },
    [load, queryClient],
  );

  const signOut = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // Even when the server cannot be reached, this browser must stop showing the user's data.
    }
    setState({ status: 'anonymous', reason: 'signed_out' });
    queryClient.clear();
  }, [queryClient]);

  const updateUser = useCallback((patch: Partial<SessionUser>) => {
    setState((current) => (current.status === 'signed_in' ? { status: 'signed_in', me: { ...current.me, user: { ...current.me.user, ...patch } } } : current));
  }, []);

  const value = useMemo<AuthContextValue>(() => ({ state, signIn, signOut, refresh: load, updateUser }), [state, signIn, signOut, load, updateUser]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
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
