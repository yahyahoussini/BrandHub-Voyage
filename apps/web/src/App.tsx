import { RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, ErrorBoundary, KitProvider } from '@voyage/ui';
import { AuthProvider, useAuthState } from './core/auth';
import { AppI18nProvider, LanguageSaveNotice } from './core/i18n';
import { AgencyBlockedPage, StartingPage, UnreachablePage } from './core/pages/StatusPages';
import { isPublicAddress } from './core/registry';
import { router } from './core/router';
import { RouterLink } from './core/routes';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      // A refusal (4xx) will be refused again; only transport failures and server errors are worth a second try.
      retry: (failures, error) => failures < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
    },
    // Never repeat a write by itself: the person decides, and POSTs that must not double carry an Idempotency-Key.
    mutations: { retry: false },
  },
});

/** Decides between the states that replace the whole application and the application itself. */
function AuthGate() {
  const { state, refresh, signOut } = useAuthState();
  // A page open to anyone (a traveller's review form) does not wait for a session, and is not replaced by what
  // concerns one: it only talks to its own public endpoint.
  if (isPublicAddress(window.location.pathname)) return <RouterProvider router={router} />;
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
              <AuthGate />
            </ErrorBoundary>
          </KitProvider>
        </AppI18nProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
