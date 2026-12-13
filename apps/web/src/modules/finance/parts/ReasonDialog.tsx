import { useState } from 'react';
import { Alert, ConfirmDialog, Field, Textarea, type IconName } from '@voyage/ui';
import { useI18n } from '../../../core/i18n';

export interface ReasonDialogProps {
  title: string;
  /** What the action does and what cannot be undone. */
  message: string;
  confirmLabel: string;
  confirmIcon?: IconName;
  /** The action runs. */
  busy: boolean;
  /** Why the server refused, in words. */
  failure?: string;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}

/** A confirmation that must say why: voiding a supplier invoice, reversing a supplier payment. Drawn while it is mounted. */
export function ReasonDialog({ title, message, confirmLabel, confirmIcon, busy, failure, onConfirm, onCancel }: ReasonDialogProps) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const confirm = () => {
    if (reason.trim().length < 3) {
      setError(t('finance.reason_required'));
      return;
    }
    onConfirm(reason.trim());
  };

  return (
    <ConfirmDialog open title={title} message={message} confirmLabel={confirmLabel} confirmIcon={confirmIcon} tone="danger" busy={busy} onConfirm={confirm} onCancel={onCancel}>
      <div className="bv-stack">
        <Field label={t('common.reason')} error={error} required>
          <Textarea
            value={reason}
            rows={3}
            maxLength={500}
            data-autofocus
            onValueChange={(value) => {
              setReason(value);
              setError('');
            }}
          />
        </Field>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </div>
    </ConfirmDialog>
  );
}
