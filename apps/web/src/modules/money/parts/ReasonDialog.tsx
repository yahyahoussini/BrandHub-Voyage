import { useState } from 'react';
import { Alert, ConfirmDialog, Field, Textarea, type IconName } from '@voyage/ui';
import { useI18n } from '../../../core/i18n';

export interface ReasonDialogProps {
  open: boolean;
  title: string;
  /** What the action does and what cannot be undone. */
  message: string;
  confirmLabel: string;
  confirmIcon?: IconName;
  tone?: 'primary' | 'danger';
  /** Default "Motif". */
  reasonLabel?: string;
  /** The action runs. */
  busy: boolean;
  /** Why the server refused, in words. */
  failure?: string;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}

/** A confirmation that must say why: voiding a receipt or an expense, rejecting a refund, a cheque that bounced. */
export function ReasonDialog({ open, title, message, confirmLabel, confirmIcon, tone = 'danger', reasonLabel, busy, failure, onConfirm, onCancel }: ReasonDialogProps) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const confirm = () => {
    // The server's own bounds: 3 to 500 characters.
    if (reason.trim().length < 3) {
      setError(t('money.reason_required'));
      return;
    }
    onConfirm(reason.trim());
  };

  return (
    <ConfirmDialog
      open={open}
      title={title}
      message={message}
      confirmLabel={confirmLabel}
      confirmIcon={confirmIcon}
      tone={tone}
      busy={busy}
      onConfirm={confirm}
      onCancel={() => {
        setReason('');
        setError('');
        onCancel();
      }}
    >
      <div className="bv-stack">
        <Field label={reasonLabel ?? t('common.reason')} error={error} required>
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
