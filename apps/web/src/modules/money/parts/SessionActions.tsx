// What the cashier does to an open session besides taking payments: add or take out cash, and close it.
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { formatMoney } from '@voyage/shared';
import { Alert, ApiError, Button, DescriptionList, Field, Input, Modal, Money, MoneyInput, Segmented, Textarea, useConfirm, useToast } from '@voyage/ui';
import { useI18n } from '../../../core/i18n';
import { type SessionSheet, useCloseSession, useFloatMove } from '../data/cash';
import { MONEY } from '../data/common';
import { useSay, varianceKey } from '../lib';

type Direction = 'in' | 'out';

/** Cash added to the drawer (change brought from the safe) or taken out of it (handed to the manager). */
export function FloatModal({ sheet, open, onClose }: { sheet: SessionSheet; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const currency = sheet.cash_desk.currency;
  const say = useSay(currency);
  const move = useFloatMove(sheet.id);
  const [direction, setDirection] = useState<Direction>('in');
  const [amount, setAmount] = useState<number | null>(null);
  const [amountInvalid, setAmountInvalid] = useState(false);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ amount?: string; note?: string }>({});
  const [failure, setFailure] = useState('');

  const close = () => {
    setDirection('in');
    setAmount(null);
    setNote('');
    setErrors({});
    setFailure('');
    onClose();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: { amount?: string; note?: string } = {};
    if (amountInvalid || amount === null || amount < 1) found.amount = t('money.amount_required');
    else if (direction === 'out' && amount > sheet.expected_now_minor) found.amount = t('money.cash.float_too_much', { drawer: formatMoney(sheet.expected_now_minor, currency) });
    if (note.trim() === '') found.note = t('money.cash.float_note_required');
    setErrors(found);
    setFailure('');
    if (found.amount || found.note || amount === null) return;
    move.mutate(
      { direction, amount_minor: amount, note: note.trim() },
      {
        onSuccess: (done) => {
          toast.success(t(direction === 'in' ? 'money.cash.float_in_done' : 'money.cash.float_out_done', { expected: formatMoney(done.expected_now_minor, currency) }));
          close();
        },
        onError: (error) => setFailure(say(error)),
      },
    );
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={t('money.cash.float_title')}
      description={t('money.cash.float_text', { expected: formatMoney(sheet.expected_now_minor, currency) })}
      size="sm"
      dismissable={!move.isPending}
      footer={
        <>
          <Button onClick={close} disabled={move.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="money-float-form" variant="primary" loading={move.isPending}>
            {t(direction === 'in' ? 'money.cash.float_in' : 'money.cash.float_out')}
          </Button>
        </>
      }
    >
      <form id="money-float-form" className="bv-stack" onSubmit={submit} noValidate>
        <Field label={t('money.cash.float_direction')} group>
          <Segmented<Direction>
            block
            value={direction}
            onChange={(next) => {
              setDirection(next);
              setErrors({});
            }}
            options={[
              { value: 'in', label: t('money.cash.float_in'), icon: 'add' },
              { value: 'out', label: t('money.cash.float_out'), icon: 'remove' },
            ]}
          />
        </Field>
        <Field label={t('common.amount')} error={errors.amount} required>
          <MoneyInput
            value={amount}
            currency={currency}
            onChange={(minor) => {
              setAmount(minor);
              setErrors((before) => ({ ...before, amount: undefined }));
            }}
            onValidityChange={setAmountInvalid}
            data-autofocus
          />
        </Field>
        <Field label={t('common.reason')} error={errors.note} hint={t('money.cash.float_note_hint')} required>
          <Input
            value={note}
            maxLength={500}
            onValueChange={(value) => {
              setNote(value);
              setErrors((before) => ({ ...before, note: undefined }));
            }}
          />
        </Field>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}

/** Closing: the cashier counts the drawer; a difference with what the journal expects has to be explained. */
export function CloseSessionModal({ sheet, open, onClose, onClosed }: { sheet: SessionSheet; open: boolean; onClose: () => void; onClosed: (closed: SessionSheet) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const currency = sheet.cash_desk.currency;
  const say = useSay(currency);
  const closeSession = useCloseSession(sheet.id);
  const [counted, setCounted] = useState<number | null>(null);
  const [countedInvalid, setCountedInvalid] = useState(false);
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<{ counted?: string; notes?: string }>({});
  const [failure, setFailure] = useState('');

  const expected = sheet.expected_now_minor;
  const variance = counted === null ? null : counted - expected;

  const close = () => {
    setCounted(null);
    setNotes('');
    setErrors({});
    setFailure('');
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const found: { counted?: string; notes?: string } = {};
    if (countedInvalid || counted === null) found.counted = t('money.cash.counted_required');
    else if (counted !== expected && notes.trim() === '') found.notes = t('money.cash.variance_note_required');
    setErrors(found);
    setFailure('');
    if (found.counted || found.notes || counted === null) return;

    const accepted = await confirm({
      title: t('money.cash.close_confirm_title', { name: sheet.cash_desk.name }),
      message: t('money.cash.close_confirm_text', {
        counted: formatMoney(counted, currency),
        expected: formatMoney(expected, currency),
        variance: counted === expected ? t('money.cash.variance_none') : `${formatMoney(Math.abs(counted - expected), currency)} (${t(varianceKey(counted - expected))})`,
      }),
      confirmLabel: t('money.cash.close'),
      confirmIcon: 'lock',
    });
    if (!accepted) return;

    closeSession.mutate(
      { counted_minor: counted, notes: notes.trim() === '' ? undefined : notes.trim() },
      {
        onSuccess: (closed) => {
          toast.success(t('money.cash.closed_done', { name: closed.cash_desk.name }));
          setCounted(null);
          setNotes('');
          onClosed(closed);
        },
        onError: (error) => {
          setFailure(say(error));
          // The drawer moved since this sheet was loaded (another receipt, a void): show today's expected amount.
          if (error instanceof ApiError && error.code === 'variance_needs_note') void queryClient.invalidateQueries({ queryKey: [MONEY, 'cash'] });
        },
      },
    );
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={t('money.cash.close_title', { name: sheet.cash_desk.name })}
      description={t('money.cash.close_text')}
      size="md"
      dismissable={!closeSession.isPending}
      footer={
        <>
          <Button onClick={close} disabled={closeSession.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="money-close-form" variant="primary" icon="lock" loading={closeSession.isPending}>
            {t('money.cash.close')}
          </Button>
        </>
      }
    >
      <form id="money-close-form" className="bv-stack" onSubmit={(event) => void submit(event)} noValidate>
        <DescriptionList
          layout="inline"
          columns={1}
          items={[
            { label: t('money.cash.float'), value: <Money minor={sheet.opening_float_minor} currency={currency} /> },
            { label: t('money.cash.movements_net'), value: <Money minor={sheet.movements_total_minor} currency={currency} signed /> },
            { label: t('money.cash.expected_now'), value: <Money minor={expected} currency={currency} strong /> },
          ]}
        />
        <Field label={t('money.cash.counted')} hint={t('money.cash.counted_hint')} error={errors.counted} required>
          <MoneyInput
            value={counted}
            currency={currency}
            onChange={(minor) => {
              setCounted(minor);
              setErrors({});
            }}
            onValidityChange={setCountedInvalid}
            data-autofocus
          />
        </Field>
        {variance !== null ? (
          <p className={`money-variance ${variance === 0 ? 'bv-tone-ok' : 'bv-tone-danger'}`} role="status">
            <span>
              {t('money.cash.variance')} : {t(varianceKey(variance))}
            </span>
            <Money minor={variance} currency={currency} signed strong />
          </p>
        ) : null}
        <Field
          label={t('money.cash.closing_note')}
          hint={variance !== null && variance !== 0 ? t('money.cash.variance_note_hint') : t('money.cash.closing_note_hint')}
          error={errors.notes}
          required={variance !== null && variance !== 0}
        >
          <Textarea
            value={notes}
            rows={3}
            maxLength={2000}
            onValueChange={(value) => {
              setNotes(value);
              setErrors((before) => ({ ...before, notes: undefined }));
            }}
          />
        </Field>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}
