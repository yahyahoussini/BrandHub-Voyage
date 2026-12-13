// The application around a given router and query client: the browser's in production (App.tsx), a memory router
// in tests. Everything else (session, language, toasts, confirmations) is the same in both.
import { RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, ErrorBoundary, KitProvider } from '@voyage/ui';
import { ConsoleI18nProvider } from './i18n';
import { SetupPage } from './pages/SetupPage';
import { RefusedPage, StartingPage, UnreachablePage } from './pages/StatusPages';
import { RouterLink } from './routes';
import { SessionProvider, useSessionState } from './session';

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

/** Decides between the states that replace the whole application and the application itself. */
function SessionGate({ router }: { router: AppRouter }) {
  const { state, refresh } = useSessionState();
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
              <SessionGate router={router} />
            </ErrorBoundary>
          </KitProvider>
        </ConsoleI18nProvider>
      </SessionProvider>
    </QueryClientProvider>
  );
}
