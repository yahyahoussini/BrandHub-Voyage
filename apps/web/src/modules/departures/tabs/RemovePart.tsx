// The question asked before a tier, a stay, a flight, an extra or a staff assignment is removed, and the server's
// refusal shown in the same dialog when the part is in use.
import { useEffect, useState } from 'react';
import { Alert, ConfirmDialog, useToast } from '@voyage/ui';
import { useI18n } from '../../../core/i18n';
import { useSay } from '../lib';

export interface RemovePartProps {
  /** The part to remove; null keeps the dialog closed. */
  partId: string | null;
  title: string;
  message: string;
  remove: { mutate: (partId: string, options: { onSuccess: () => void; onError: (error: unknown) => void }) => void; isPending: boolean };
  onClose: () => void;
}

export function RemovePart({ partId, title, message, remove, onClose }: RemovePartProps) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const [failure, setFailure] = useState('');
  useEffect(() => setFailure(''), [partId]);

  return (
    <ConfirmDialog
      open={partId !== null}
      tone="danger"
      title={title}
      message={message}
      confirmLabel={t('common.delete')}
      confirmIcon="delete"
      busy={remove.isPending}
      onCancel={onClose}
      onConfirm={() => {
        if (partId === null) return;
        remove.mutate(partId, {
          onSuccess: () => {
            toast.success(t('common.deleted'));
            onClose();
          },
          onError: (error) => setFailure(say(error)),
        });
      }}
    >
      {failure ? <Alert tone="danger">{failure}</Alert> : null}
    </ConfirmDialog>
  );
}
