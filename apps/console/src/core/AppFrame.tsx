// The application around a given router and query client: the browser's in production (App.tsx), a memory router
// in tests. Everything else (session, language, toasts, confirmations) is the same in both.
import { RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, ErrorBoundary, KitProvider, LockScreen, useI18n, useSessionLock } from '@voyage/ui';
import { ConsoleI18nProvider } from './i18n';
import { SetupPage } from './pages/SetupPage';
import { RefusedPage, StartingPage, UnreachablePage } from './pages/StatusPages';
import { RouterLink } from './routes';
import { LOCK_NAME, SessionProvider, useSessionLockActions, useSessionState } from './session';

type AppRouter = Parameters<typeof RouterProvider>[0]['router'];

export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        // A refusal (4xx) will be refused again; only transport failures and server errors are worth a second try.
        retry: (failures, error) => failures < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
      },
      // Never repeat a write by itself: the person decides.
      mutations: { retry: false },
    },
  });
}

const NOTHING = () => undefined;

/** '/' on the back office's own host; '/console' when the build was made for a development server. */
const HOME = import.meta.env.BASE_URL.replace(/\/+$/, '') || '/';

/**
 * The quick lock, around the whole back office: the shortcut, the idle watch, the word from the other tabs, and
 * what the tab is called while locked. It draws nothing itself.
 */
function LockWatch() {
  const { state } = useSessionState();
  const actions = useSessionLockActions();
  const { t } = useI18n();
  useSessionLock({
    name: LOCK_NAME,
    state: !actions ? 'off' : state.status === 'signed_in' ? 'open' : state.status === 'locked' ? 'locked' : 'off',
    idleMinutes: state.status === 'signed_in' ? (state.idleLockMinutes ?? 0) : 0,
    neutralTitle: t('common.lock.tab'),
    neutralPath: HOME,
    onLock: actions?.lock ?? NOTHING,
    onLockedElsewhere: actions?.lockedElsewhere ?? NOTHING,
    onUnlockedElsewhere: actions?.unlockedElsewhere ?? NOTHING,
    onAlive: actions?.alive ?? NOTHING,
  });
  return null;
}

/** Decides between the states that replace the whole application and the application itself. */
function SessionGate({ router }: { router: AppRouter }) {
  const { state, refresh, signOut } = useSessionState();
  const lockActions = useSessionLockActions();
  // Locked: no page, no menu, no name. The pages are not hidden behind the lock, they are not drawn at all.
  if (state.status === 'locked') return <LockScreen launched={state.launched} onUnlock={lockActions ? lockActions.unlock : async () => undefined} onSignOut={() => void signOut()} />;
  if (state.status === 'loading') return <StartingPage />;
  if (state.status === 'unreachable') return <UnreachablePage onRetry={refresh} />;
  if (state.status === 'refused') return <RefusedPage onRetry={refresh} />;
  if (state.status === 'setup') return <SetupPage setupEnabled={state.setupEnabled} />;
  return <RouterProvider router={router} />;
}

export function AppFrame({ router, queryClient }: { router: AppRouter; queryClient: QueryClient }) {
  return (
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <ConsoleI18nProvider>
          <KitProvider link={RouterLink}>
            <ErrorBoundary>
              <LockWatch />
              <SessionGate router={router} />
            </ErrorBoundary>
          </KitProvider>
        </ConsoleI18nProvider>
      </SessionProvider>
    </QueryClientProvider>
  );
}
