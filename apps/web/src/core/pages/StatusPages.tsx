// The two full-page states that replace the whole application: the agency's account is suspended or closed,
// and the server could not be reached when the application started.
import { useState } from 'react';
import { Button, Card, EmptyState, Spinner, useI18n } from '@voyage/ui';
import type { BlockedCode } from '../auth';
import { BareLayout } from '../BareLayout';
import { usePageTitle } from '../title';

export function AgencyBlockedPage({ code, onBack }: { code: BlockedCode; onBack: () => Promise<void> }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const kind = code === 'agency_closed' ? 'closed' : 'suspended';
  usePageTitle(t(`shell.blocked.${kind}_title`));
  return (
    <BareLayout>
      <Card>
        <EmptyState
          compact
          icon="block"
          title={t(`shell.blocked.${kind}_title`)}
          description={t(`shell.blocked.${kind}_text`)}
          action={
            <Button
              icon="sign-in"
              loading={busy}
              onClick={() => {
                setBusy(true);
                void onBack();
              }}
            >
              {t('shell.blocked.back')}
            </Button>
          }
        />
      </Card>
    </BareLayout>
  );
}

export function UnreachablePage({ onRetry }: { onRetry: () => Promise<void> }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  usePageTitle(t('shell.unreachable.title'));
  return (
    <BareLayout>
      <Card>
        <EmptyState
          compact
          icon="offline"
          title={t('shell.unreachable.title')}
          description={t('shell.unreachable.text')}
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

/** The very first moment, before the server has said whether a session exists. */
export function StartingPage() {
  const { t } = useI18n();
  return (
    <div className="bare bare--centred">
      <Spinner size={32} label={t('common.loading')} />
    </div>
  );
}
