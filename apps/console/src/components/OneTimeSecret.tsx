// A temporary password the server has just generated and will never answer again. It lives in the state of the
// page that asked for it, is shown in this window only, and is gone once the window is closed.
import { useState } from 'react';
import { Alert, Button, Modal, useI18n } from '@voyage/ui';
import { copyText } from '../core/forms';

export interface OneTimeSecretValue {
  /** Who the password is for. */
  name: string;
  email: string;
  password: string;
  /** Where the person signs in with it, when known. */
  signInUrl?: string | null;
}

export function OneTimeSecretDialog({ title, secret, onClose }: { title: string; secret: OneTimeSecretValue | null; onClose: () => void }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no');

  const close = () => {
    setCopied('no');
    onClose();
  };

  const copy = async () => {
    if (!secret) return;
    setCopied((await copyText(secret.password)) ? 'yes' : 'failed');
  };

  return (
    <Modal
      open={secret !== null}
      onClose={close}
      title={title}
      description={secret ? t('console.secret.for', { name: secret.name, email: secret.email }) : undefined}
      size="md"
      // Closing by accident would lose a password nobody can read again: only the button closes.
      dismissable={false}
      footer={
        <Button variant="primary" icon="check" onClick={close}>
          {t('console.secret.done')}
        </Button>
      }
    >
      {secret ? (
        <div className="bv-stack">
          <Alert tone="warn" title={t('console.secret.warning_title')}>
            {t('console.secret.warning')}
          </Alert>
          <div className="con-secret">
            <code className="con-secret__value" dir="ltr" data-testid="one-time-password">
              {secret.password}
            </code>
            <Button icon={copied === 'yes' ? 'check' : 'copy'} onClick={() => void copy()} data-autofocus>
              {t('console.secret.copy')}
            </Button>
          </div>
          {secret.signInUrl ? (
            <p>
              {t('console.secret.sign_in_at')}{' '}
              <code dir="ltr" data-testid="sign-in-url">
                {secret.signInUrl}
              </code>
            </p>
          ) : null}
          <p className="con-secret__status bv-muted" role="status">
            {copied === 'yes' ? t('console.secret.copied') : copied === 'failed' ? t('console.secret.copy_failed') : t('console.secret.must_change')}
          </p>
        </div>
      ) : null}
    </Modal>
  );
}
