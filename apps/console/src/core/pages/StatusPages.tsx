// The full-page states that replace the whole application: this address may not reach the back office, the server
// could not be reached when the application started, and the very first moment.
import { useState } from 'react';
import { Button, Card, EmptyState, Spinner, useI18n } from '@voyage/ui';
import { BareLayout } from '../BareLayout';
import { usePageTitle } from '../title';

function RetryPage({ icon, titleKey, textKey, onRetry }: { icon: 'block' | 'offline'; titleKey: string; textKey: string; onRetry: () => Promise<void> }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  usePageTitle(t(titleKey));
  return (
    <BareLayout>
      <Card>
        <EmptyState
          compact
          icon={icon}
          title={t(titleKey)}
          description={t(textKey)}
          action={
            <Button
              variant="primary"
              icon="refresh"
              loading={busy}
              onClick={() => {
                setBusy(true);
                // Never rejects before a session exists: a second failure simply leaves this page up.
                void onRetry().finally(() => setBusy(false));
              }}
            >
              {t('common.retry')}
            </Button>
          }
        />
      </Card>
    </BareLayout>
  );
}

export function RefusedPage({ onRetry }: { onRetry: () => Promise<void> }) {
  return <RetryPage icon="block" titleKey="console.refused.title" textKey="console.refused.text" onRetry={onRetry} />;
}

export function UnreachablePage({ onRetry }: { onRetry: () => Promise<void> }) {
  return <RetryPage icon="offline" titleKey="console.unreachable.title" textKey="console.unreachable.text" onRetry={onRetry} />;
}

/** Before the server has said whether a session exists. */
export function StartingPage() {
  const { t } = useI18n();
  return (
    <div className="bare bare--centred">
      <Spinner size={32} label={t('common.loading')} />
    </div>
  );
}
