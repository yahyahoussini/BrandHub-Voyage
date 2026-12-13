import type { ReactNode } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { errorText } from '../lib/errors';
import { Button } from './Button';
import { Alert, EmptyState, Skeleton } from './Feedback';

/** The part of a TanStack Query result that QueryState reads. `useQuery(...)` fits as it is. */
export interface QueryLike<T> {
  data: T | undefined;
  error: unknown;
  isPending: boolean;
  isError: boolean;
  isFetching?: boolean;
  refetch: () => unknown;
}

export interface QueryStateProps<T> {
  query: QueryLike<T>;
  /** Draws the loaded data. */
  children: (data: T) => ReactNode;
  /** Shown while the first load runs. Default: a few placeholder lines. */
  loading?: ReactNode;
  /** Says when the loaded data counts as "nothing": (list) => list.items.length === 0. */
  isEmpty?: (data: T) => boolean;
  /** Shown when isEmpty says so. Default: "Aucun élément à afficher". */
  empty?: ReactNode;
  /** Replaces the default failure panel. */
  renderError?: (error: unknown, retry: () => void) => ReactNode;
}

/**
 * The four states of a query in one place: loading, failed (with the server's message and "Réessayer"),
 * empty, and the data. A background refresh that fails keeps the data on screen and says so above it.
 */
export function QueryState<T>({ query, children, loading, isEmpty, empty, renderError }: QueryStateProps<T>) {
  const { t } = useI18n();
  const retry = () => {
    void query.refetch();
  };

  if (query.data === undefined) {
    if (query.isError) {
      if (renderError) return <>{renderError(query.error, retry)}</>;
      return (
        <Alert
          tone="danger"
          title={t('common.error.load')}
          actions={
            <Button size="sm" icon="refresh" loading={query.isFetching} onClick={retry}>
              {t('common.retry')}
            </Button>
          }
        >
          {errorText(query.error, t)}
        </Alert>
      );
    }
    return (
      <div role="status" aria-busy="true">
        {loading ?? <Skeleton lines={4} />}
        <span className="bv-sr-only">{t('common.loading')}</span>
      </div>
    );
  }

  const data = query.data;
  return (
    <>
      {query.isError ? (
        <Alert
          tone="warn"
          title={t('common.error.stale')}
          actions={
            <Button size="sm" icon="refresh" loading={query.isFetching} onClick={retry}>
              {t('common.retry')}
            </Button>
          }
        >
          {errorText(query.error, t)}
        </Alert>
      ) : null}
      {isEmpty?.(data) ? (empty ?? <EmptyState title={t('common.empty')} />) : children(data)}
    </>
  );
}
