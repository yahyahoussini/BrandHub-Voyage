import { useRef, useState } from 'react';
import { formatMoney } from '@voyage/shared';
import { Alert, Button, DateInput, Field, IconButton, Input, Modal, Money, MoneyInput, todayIso, useConfirm, useToast } from '@voyage/ui';
import { useI18n } from '../../../core/i18n';
import { type BookingAccount, type PlanLineInput, useResetPlan, useSavePlan, useSyncPlan } from '../data/account';
import { fieldProblems, useSay } from '../lib';

/** The server refuses a plan of more than 36 instalments. */
const MAX_LINES = 36;

interface DraftLine {
  /** Stable on screen; not sent. */
  key: string;
  /** Present for an instalment that already exists: the server keeps it and its payments stay on it. */
  id?: string;
  label: string;
  due_on: string;
  amount_minor: number | null;
  paid_minor: number;
  notes: string | null;
}

export interface PlanEditorProps {
  account: BookingAccount;
  open: boolean;
  onClose: () => void;
}

/** The payment plan of a file: its instalments, which must add up to the file's total. */
export function PlanEditor({ account, open, onClose }: PlanEditorProps) {
  // The draft starts from the plan as it is when the panel opens; closing and opening again starts over.
  return open ? <PlanEditorOpen account={account} onClose={onClose} /> : null;
}

function PlanEditorOpen({ account, onClose }: { account: BookingAccount; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const { booking } = account;
  const currency = booking.currency;
  const say = useSay(currency);
  const save = useSavePlan(booking.id);
  const reset = useResetPlan(booking.id);
  const sync = useSyncPlan(booking.id);
  const nextKey = useRef(0);
  const newKey = () => {
    nextKey.current += 1;
    return `new-${nextKey.current}`;
  };

  const [lines, setLines] = useState<DraftLine[]>(() =>
    account.schedule
      .filter((line) => !line.is_cancelled)
      .map((line) => ({ key: line.id, id: line.id, label: line.label, due_on: line.due_on, amount_minor: line.amount_minor, paid_minor: line.paid_minor, notes: line.notes })),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [invalidAmounts, setInvalidAmounts] = useState<Record<string, boolean>>({});
  const [failure, setFailure] = useState('');

  const busy = save.isPending || reset.isPending || sync.isPending;
  const linesTotal = lines.reduce((sum, line) => sum + (line.amount_minor ?? 0), 0);
  const gap = account.total_minor - linesTotal;

  const change = (key: string, patch: Partial<DraftLine>) => {
    setLines((before) => before.map((line) => (line.key === key ? { ...line, ...patch } : line)));
    setErrors({});
    setFailure('');
  };

  const addLine = () => {
    setLines((before) => [...before, { key: newKey(), label: t('money.plan.new_label', { number: before.length + 1 }), due_on: '', amount_minor: gap > 0 ? gap : null, paid_minor: 0, notes: null }]);
    setErrors({});
  };

  const removeLine = (key: string) => {
    setLines((before) => before.filter((line) => line.key !== key));
    setErrors({});
  };

  const fail = (error: unknown) => setFailure(say(error));

  const submit = async () => {
    const found: Record<string, string> = {};
    for (const line of lines) {
      if (line.label.trim() === '') found[`${line.key}.label`] = t('common.field.required');
      if (line.due_on === '') found[`${line.key}.due_on`] = t('common.field.required');
      if (invalidAmounts[line.key] || line.amount_minor === null || line.amount_minor < 1) found[`${line.key}.amount_minor`] = t('money.plan.amount_required');
    }
    if (Object.keys(found).length === 0 && gap !== 0) {
      found.total = t('money.plan.total_mismatch', { lines: formatMoney(linesTotal, currency), total: formatMoney(account.total_minor, currency) });
    }
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0) return;

    const travelStart = booking.travel_start;
    const late = travelStart !== null && lines.some((line) => line.due_on > travelStart);
    if (late) {
      const accepted = await confirm({
        title: t('money.plan.late_title'),
        message: t('money.plan.late_text'),
        confirmLabel: t('money.plan.late_confirm'),
      });
      if (!accepted) return;
    }
    const body: PlanLineInput[] = lines.map((line) => ({
      ...(line.id ? { id: line.id } : {}),
      label: line.label.trim(),
      due_on: line.due_on,
      amount_minor: line.amount_minor ?? 0,
      ...(line.notes ? { notes: line.notes } : {}),
    }));
    save.mutate(
      { lines: body, allow_after_departure: late },
      {
        onSuccess: () => {
          toast.success(t('money.plan.saved'));
          onClose();
        },
        onError: (error) => {
          // The server names a line by its position: "lines.2.due_on".
          const shown = lines.flatMap((_, index) => [`lines.${index}.label`, `lines.${index}.due_on`, `lines.${index}.amount_minor`]);
          const { fields, unshown } = fieldProblems(error, shown);
          const mapped: Record<string, string> = {};
          for (const [path, message] of Object.entries(fields)) {
            const [, index, name] = path.split('.');
            const line = lines[Number(index)];
            if (line && name) mapped[`${line.key}.${name}`] = message;
          }
          setErrors(mapped);
          if (unshown) fail(error);
        },
      },
    );
  };

  const resetToDefault = async () => {
    const accepted = await confirm({ title: t('money.plan.reset_title'), message: t('money.plan.reset_text'), confirmLabel: t('money.plan.reset') });
    if (!accepted) return;
    reset.mutate(undefined, {
      onSuccess: () => {
        toast.success(t('money.plan.reset_done'));
        onClose();
      },
      onError: fail,
    });
  };

  const syncWithTotal = () => {
    sync.mutate(undefined, {
      onSuccess: (plan) => {
        toast.success(t(plan.changed ? 'money.plan.sync_done' : 'money.plan.sync_nothing'));
        onClose();
      },
      onError: fail,
    });
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      dismissable={!busy}
      title={t('money.plan.editor_title', { ref: booking.ref })}
      description={t('money.plan.editor_text', { total: formatMoney(account.total_minor, currency) })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="save" loading={save.isPending} disabled={reset.isPending || sync.isPending} onClick={() => void submit()}>
            {t('money.plan.save')}
          </Button>
        </>
      }
    >
      <div className="bv-stack">
        {lines.length === 0 ? <p className="money-quiet">{t('money.plan.empty')}</p> : null}
        <ol className="money-plan">
          {lines.map((line, index) => (
            <li key={line.key} className="money-plan__line">
              <Field label={t('money.plan.label')} error={errors[`${line.key}.label`]} required>
                <Input value={line.label} onValueChange={(value) => change(line.key, { label: value })} maxLength={120} />
              </Field>
              <Field label={t('money.plan.due_on')} error={errors[`${line.key}.due_on`]} required>
                <DateInput value={line.due_on} onChange={(value) => change(line.key, { due_on: value })} min={line.id ? undefined : todayIso()} />
              </Field>
              <Field
                label={t('common.amount')}
                error={errors[`${line.key}.amount_minor`]}
                hint={line.paid_minor > 0 ? t('money.plan.already_paid', { amount: formatMoney(line.paid_minor, currency) }) : undefined}
                required
              >
                <MoneyInput
                  value={line.amount_minor}
                  currency={currency}
                  onChange={(minor) => change(line.key, { amount_minor: minor })}
                  onValidityChange={(invalid) => setInvalidAmounts((before) => ({ ...before, [line.key]: invalid }))}
                />
              </Field>
              <IconButton
                className="money-plan__remove"
                icon="delete"
                variant="ghost"
                label={t('money.plan.remove_line', { number: index + 1 })}
                onClick={() => removeLine(line.key)}
                disabled={busy}
              />
            </li>
          ))}
        </ol>

        <div className="bv-row bv-row--between">
          <Button icon="add" onClick={addLine} disabled={busy || lines.length >= MAX_LINES}>
            {t('money.plan.add_line')}
          </Button>
          <p className="money-plan__total" aria-live="polite">
            {t('money.plan.lines_total')} <Money minor={linesTotal} currency={currency} strong tone={gap === 0 ? 'ok' : 'danger'} />
            {gap !== 0 ? (
              <span className="money-plan__gap">
                {' '}
                {t(gap > 0 ? 'money.plan.gap_missing' : 'money.plan.gap_over', { amount: formatMoney(Math.abs(gap), currency) })}
              </span>
            ) : null}
          </p>
        </div>

        {errors.total ? <Alert tone="danger">{errors.total}</Alert> : null}
        {failure ? <Alert tone="danger">{failure}</Alert> : null}

        <div className="money-box">
          <p className="money-quiet">{t('money.plan.shortcuts')}</p>
          <div className="bv-row">
            <Button size="sm" icon="reset" loading={reset.isPending} disabled={save.isPending || sync.isPending} onClick={() => void resetToDefault()}>
              {t('money.plan.reset')}
            </Button>
            <Button size="sm" icon="refresh" loading={sync.isPending} disabled={save.isPending || reset.isPending} onClick={syncWithTotal}>
              {t('money.plan.sync')}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
