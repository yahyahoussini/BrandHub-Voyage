import { useEffect } from 'react';
import { RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { resolveSettings } from '@voyage/shared';
import { ApiError, ErrorBoundary, KitProvider, LockScreen, useI18n, useSessionLock } from '@voyage/ui';
import { offline } from './core/api';
import { AuthProvider, LOCK_NAME, useAuthState, useSessionLockActions } from './core/auth';
import { AppI18nProvider, LanguageSaveNotice } from './core/i18n';
import { AgencyBlockedPage, StartingPage, UnreachablePage } from './core/pages/StatusPages';
import { isPublicAddress } from './core/registry';
import { router } from './core/router';
import { RouterLink } from './core/routes';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      // Requests are tried even when the browser says it is offline: the offline engine answers them from the
      // device's copy or keeps them to send later (core/offline). Pausing them would leave pages empty.
      networkMode: 'always',
      // A refusal (4xx) will be refused again; only transport failures and server errors are worth a second try.
      retry: (failures, error) => failures < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
    },
    // Never repeat a write by itself: the person decides, and POSTs that must not double carry an Idempotency-Key.
    mutations: { retry: false, networkMode: 'always' },
  },
});

const NOTHING = () => undefined;

/** Changes made offline have reached the server: every page loads again what the server now has. */
function SyncWatch() {
  const client = useQueryClient();
  useEffect(() => offline.onSynced(() => void client.invalidateQueries()), [client]);
  return null;
}

/**
 * The quick lock, around the whole application: the shortcut, the idle watch, the word from the other tabs, and
 * what the tab is called while locked. It draws nothing itself.
 */
function LockWatch() {
  const { state } = useAuthState();
  const actions = useSessionLockActions();
  const { t } = useI18n();
  // A page open to anyone has no session to lock.
  const open = isPublicAddress(window.location.pathname);
  useSessionLock({
    name: LOCK_NAME,
    state: open || !actions ? 'off' : state.status === 'signed_in' ? 'open' : state.status === 'locked' ? 'locked' : 'off',
    idleMinutes: state.status === 'signed_in' ? resolveSettings(state.me.agency.settings).idle_lock_minutes : 0,
    neutralTitle: t('common.lock.tab'),
    neutralPath: '/',
    onLock: actions?.lock ?? NOTHING,
    onLockedElsewhere: actions?.lockedElsewhere ?? NOTHING,
    onUnlockedElsewhere: actions?.unlockedElsewhere ?? NOTHING,
    onAlive: actions?.alive ?? NOTHING,
  });
  return null;
}

/** Decides between the states that replace the whole application and the application itself. */
function AuthGate() {
  const { state, refresh, signOut } = useAuthState();
  const lockActions = useSessionLockActions();
  // A page open to anyone (a traveller's review form) does not wait for a session, and is not replaced by what
  // concerns one: it only talks to its own public endpoint.
  if (isPublicAddress(window.location.pathname)) return <RouterProvider router={router} />;
  // Locked: no page, no menu, no name. The pages are not hidden behind the lock, they are not drawn at all.
  if (state.status === 'locked') return <LockScreen launched={state.launched} onUnlock={lockActions ? lockActions.unlock : async () => undefined} onSignOut={() => void signOut()} />;
  if (state.status === 'loading') return <StartingPage />;
  if (state.status === 'unreachable') return <UnreachablePage onRetry={refresh} />;
  if (state.status === 'blocked') return <AgencyBlockedPage code={state.code} onBack={signOut} />;
  return <RouterProvider router={router} />;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <AppI18nProvider>
          <KitProvider link={RouterLink}>
            <ErrorBoundary>
              <LanguageSaveNotice />
              <LockWatch />
              <SyncWatch />
              <AuthGate />
            </ErrorBoundary>
          </KitProvider>
        </AppI18nProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
