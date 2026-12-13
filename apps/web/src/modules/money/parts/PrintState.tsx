import type { ReactNode } from 'react';
import { Alert, Button, QueryState, Skeleton, type QueryLike } from '@voyage/ui';
import { useI18n } from '../../../core/i18n';
import { useSay } from '../lib';

/** The loading and failure states of a printed document, on a plain page (a print address has no shell around it). */
export function PrintState<T>({ query, children }: { query: QueryLike<T>; children: (data: T) => ReactNode }) {
  const { t } = useI18n();
  const say = useSay();
  return (
    <QueryState
      query={query}
      loading={
        <div className="money-print-wait">
          <Skeleton variant="block" height={480} />
        </div>
      }
      renderError={(error, retry) => (
        <div className="money-print-wait">
          <Alert
            tone="danger"
            title={t('common.error.load')}
            actions={
              <>
                <Button size="sm" icon="arrow-start" onClick={() => window.history.back()}>
                  {t('common.back')}
                </Button>
                <Button size="sm" icon="refresh" onClick={retry}>
                  {t('common.retry')}
                </Button>
              </>
            }
          >
            {say(error)}
          </Alert>
        </div>
      )}
    >
      {children}
    </QueryState>
  );
}
