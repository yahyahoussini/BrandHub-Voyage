// What can be done with one to-do item: close it, put it aside until a moment, take it, hand it back, dismiss it
// with a reason, reopen it. Whoever sees an item may act on it (server rule); every change is journalled there.
import { useState } from 'react';
import { ConfirmDialog, Field, Menu, Textarea, useToast, type MenuItem } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { useWorkItemAction, type WorkItemAction, type WorkItemStatus } from './data';
import { snoozeChoices } from './lib';

export interface ActionableItem {
  id: string;
  title: string;
  status: WorkItemStatus;
  assigned_to: string | null;
  is_snoozed: boolean;
}

export function WorkItemActions({ item }: { item: ActionableItem }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const act = useWorkItemAction();
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');

  const run = (change: WorkItemAction, done: string) =>
    act.mutate(
      { id: item.id, change },
      {
        onSuccess: () => {
          setDismissing(false);
          setReason('');
          toast.success(done);
        },
        onError: (error) => toast.error(error),
      },
    );

  const open = item.status === 'open';
  const mine = user !== null && item.assigned_to === user.id;
  const items: MenuItem[] = [
    { id: 'done', label: t('dashboard.action.done'), icon: 'check', onSelect: () => run({ action: 'done' }, t('dashboard.done.done')), hidden: !open },
    { type: 'heading', label: t('dashboard.action.snooze') },
    ...snoozeChoices().map((choice) => ({
      id: `snooze-${choice.id}`,
      label: t(`dashboard.snooze.${choice.id}`),
      icon: 'clock' as const,
      onSelect: () => run({ action: 'snooze', until: choice.until }, t('dashboard.done.snoozed')),
      hidden: !open,
    })),
    { id: 'unsnooze', label: t('dashboard.action.unsnooze'), icon: 'bell', onSelect: () => run({ action: 'snooze', until: null }, t('dashboard.done.unsnoozed')), hidden: !open || !item.is_snoozed },
    { type: 'separator' },
    { id: 'take', label: t('dashboard.action.take'), icon: 'user-check', onSelect: () => run({ action: 'assign', assigned_to: user?.id ?? null }, t('dashboard.done.taken')), hidden: !open || mine || user === null },
    { id: 'release', label: t('dashboard.action.release'), icon: 'user-off', onSelect: () => run({ action: 'assign', assigned_to: null }, t('dashboard.done.released')), hidden: !open || item.assigned_to === null },
    { id: 'dismiss', label: t('dashboard.action.dismiss'), icon: 'close', tone: 'danger', onSelect: () => setDismissing(true), hidden: !open },
    { id: 'reopen', label: t('dashboard.action.reopen'), icon: 'undo', onSelect: () => run({ action: 'reopen' }, t('dashboard.done.reopened')), hidden: open },
  ];
  // A heading with nothing under it is left out.
  const shown = open ? items : items.filter((entry) => entry.type !== 'heading' && entry.type !== 'separator');

  return (
    <>
      <Menu label={t('dashboard.item_actions', { title: item.title })} size="sm" items={shown} disabled={act.isPending} />
      <ConfirmDialog
        open={dismissing}
        title={t('dashboard.dismiss_title', { title: item.title })}
        message={t('dashboard.dismiss_text')}
        confirmLabel={t('dashboard.action.dismiss')}
        tone="danger"
        busy={act.isPending}
        onCancel={() => {
          setDismissing(false);
          setReason('');
          setReasonError('');
        }}
        onConfirm={() => {
          if (reason.trim().length > 2000) {
            setReasonError(t('dashboard.reason_long'));
            return;
          }
          run({ action: 'dismiss', reason: reason.trim() || null }, t('dashboard.done.dismissed'));
        }}
      >
        <Field label={t('common.reason')} hint={t('common.optional')} error={reasonError}>
          <Textarea value={reason} onValueChange={setReason} maxLength={2000} rows={2} />
        </Field>
      </ConfirmDialog>
    </>
  );
}
