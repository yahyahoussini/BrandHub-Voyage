// The moves of the status machine a file allows — option, back to quote, confirm, cancel, complete — each asked in
// words before it is sent, with the server's refusal shown as a sentence in the same dialog.
import { useState } from 'react';
import { Button, Field, Menu, Money, MoneyInput, Textarea, formatDate, useI18n, type MenuItem } from '@voyage/ui';
import { formatMoney } from '@voyage/shared';
import { useAuth } from '../../../core/auth';
import { fileApi } from '../data';
import { fileRules } from '../lib';
import type { BookingFile, FeeProposal } from '../types';
import { ActionDialog, useFileWriter } from './writer';

type Move = 'option' | 'reopen' | 'confirm' | 'cancel' | 'complete';

export function StatusActions({ onEdit }: { onEdit: () => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const { file, busy } = useFileWriter();
  const [move, setMove] = useState<Move | null>(null);
  const rules = fileRules(file);

  const mayOption = rules.canOption && can('bookings.write');
  const mayReopen = rules.canReopen && can('bookings.write');
  const mayConfirm = rules.canConfirm && can('bookings.confirm');
  const mayCancel = rules.canCancel && can('bookings.cancel');
  const mayComplete = rules.canComplete && can('bookings.confirm');
  const mayCollect = file.status === 'confirmed' && file.balance.balance_minor > 0 && can('payments.collect');
  const mayEdit = can('bookings.write');

  // One main action per screen: the next step of the sale.
  const main: Move | 'collect' | null = mayConfirm ? 'confirm' : mayOption ? 'option' : mayCollect ? 'collect' : null;

  const moves: MenuItem[] = [];
  if (mayOption && main !== 'option') moves.push({ id: 'option', label: t('bookings.file.action.option'), icon: 'clock', onSelect: () => setMove('option') });
  if (mayReopen) moves.push({ id: 'reopen', label: t('bookings.file.action.reopen'), icon: 'undo', onSelect: () => setMove('reopen') });
  if (mayComplete) moves.push({ id: 'complete', label: t('bookings.file.action.complete'), icon: 'check', onSelect: () => setMove('complete') });
  if (mayEdit) moves.push({ id: 'edit', label: t('bookings.file.action.edit'), icon: 'edit', onSelect: onEdit });
  // A prepared WhatsApp reminder for what is left to pay, addressed to the customer of the file (messages module).
  if (file.customer_person_id && file.balance.balance_minor > 0 && (file.status === 'option' || file.status === 'confirmed' || file.status === 'completed')) {
    moves.push({ id: 'whatsapp_balance', label: t('bookings.file.action.whatsapp_balance'), icon: 'chat', to: `/messages/whatsapp/person/${file.customer_person_id}?kind=balance_due&booking_id=${file.id}` });
  }
  if (mayCancel) {
    if (moves.length > 0) moves.push({ type: 'separator' });
    moves.push({ id: 'cancel', label: t('bookings.file.action.cancel'), icon: 'close', tone: 'danger', onSelect: () => setMove('cancel') });
  }

  return (
    <>
      {main === 'confirm' && (
        <Button variant="primary" icon="check" onClick={() => setMove('confirm')} disabled={busy}>
          {t('bookings.file.action.confirm')}
        </Button>
      )}
      {main === 'option' && (
        <Button variant="primary" icon="clock" onClick={() => setMove('option')} disabled={busy}>
          {t('bookings.file.action.option')}
        </Button>
      )}
      {main === 'collect' && (
        <Button variant="primary" icon="payment" to={`/payments/new?booking_id=${file.id}`}>
          {t('bookings.file.action.collect')}
        </Button>
      )}
      {moves.length > 0 && <Menu label={t('bookings.file.action.more')} items={moves} disabled={busy} />}

      {move === 'option' && <OptionDialog onClose={() => setMove(null)} />}
      {move === 'reopen' && <ReopenDialog onClose={() => setMove(null)} />}
      {move === 'confirm' && <ConfirmFileDialog onClose={() => setMove(null)} />}
      {move === 'complete' && <CompleteDialog onClose={() => setMove(null)} />}
      {move === 'cancel' && <CancelFileDialog onClose={() => setMove(null)} />}
    </>
  );
}

function OptionDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { settings } = useAuth();
  const { file, busy, run } = useFileWriter();
  const [error, setError] = useState<unknown>(null);
  const send = async () => {
    const result = await run((version) => fileApi.option(file.id, version), t('bookings.file.done.option', { ref: file.ref }));
    if (result.ok) onClose();
    else setError(result.error);
  };
  return (
    <ActionDialog
      title={t('bookings.file.option.title', { ref: file.ref })}
      description={t(file.is_departure_sale ? 'bookings.file.option.text_departure' : 'bookings.file.option.text', { hours: settings.option_hold_hours })}
      confirmLabel={t('bookings.file.action.option')}
      confirmIcon="clock"
      error={error}
      busy={busy}
      onSubmit={() => void send()}
      onClose={onClose}
      currency={file.currency}
      size="sm"
    />
  );
}

function ReopenDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { file, busy, run } = useFileWriter();
  const [error, setError] = useState<unknown>(null);
  const send = async () => {
    const result = await run((version) => fileApi.reopenQuote(file.id, version), t('bookings.file.done.reopen', { ref: file.ref }));
    if (result.ok) onClose();
    else setError(result.error);
  };
  return (
    <ActionDialog
      title={t('bookings.file.reopen.title', { ref: file.ref })}
      description={t(file.is_departure_sale ? 'bookings.file.reopen.text_departure' : 'bookings.file.reopen.text')}
      confirmLabel={t('bookings.file.action.reopen')}
      confirmIcon="undo"
      error={error}
      busy={busy}
      onSubmit={() => void send()}
      onClose={onClose}
      currency={file.currency}
      size="sm"
    />
  );
}

function ConfirmFileDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { settings } = useAuth();
  const { file, busy, run } = useFileWriter();
  const [error, setError] = useState<unknown>(null);
  const percent = file.departure?.deposit_percent ?? settings.deposit_percent;
  const days = file.departure?.balance_due_days_before ?? settings.balance_due_days_before;
  const send = async () => {
    const result = await run((version) => fileApi.confirm(file.id, version), t('bookings.file.done.confirm', { ref: file.ref }));
    if (result.ok) onClose();
    else setError(result.error);
  };
  return (
    <ActionDialog
      title={t('bookings.file.confirm.title', { ref: file.ref })}
      description={t(file.is_departure_sale ? 'bookings.file.confirm.text_departure' : 'bookings.file.confirm.text', { total: formatMoney(file.totals.total_minor, file.currency) })}
      confirmLabel={t('bookings.file.action.confirm')}
      confirmIcon="check"
      error={error}
      busy={busy}
      onSubmit={() => void send()}
      onClose={onClose}
      currency={file.currency}
    >
      <p>{t('bookings.file.confirm.plan', { percent, days })}</p>
      <p className="bv-muted">{t('bookings.file.confirm.after')}</p>
    </ActionDialog>
  );
}

function CompleteDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { file, busy, run } = useFileWriter();
  const [error, setError] = useState<unknown>(null);
  const send = async () => {
    const result = await run((version) => fileApi.complete(file.id, version), t('bookings.file.done.complete', { ref: file.ref }));
    if (result.ok) onClose();
    else setError(result.error);
  };
  return (
    <ActionDialog
      title={t('bookings.file.complete.title', { ref: file.ref })}
      description={t('bookings.file.complete.text')}
      confirmLabel={t('bookings.file.action.complete')}
      confirmIcon="check"
      error={error}
      busy={busy}
      onSubmit={() => void send()}
      onClose={onClose}
      currency={file.currency}
      size="sm"
    />
  );
}

/** The cancellation fee the server proposes, how it got there, and the most it accepts. Shared by the file and by one traveller. */
export function FeeProposalNote({ proposal, currency }: { proposal: FeeProposal; currency: string }) {
  const { t } = useI18n();
  if (proposal.max_fee_minor <= 0) return <p className="bv-muted">{t('bookings.file.cancel.no_fee')}</p>;
  return (
    <div className="bookings-fee">
      <p>
        {proposal.days_before !== null
          ? t('bookings.file.cancel.scale', { percent: proposal.percent, base: formatMoney(proposal.base_minor, currency), days: proposal.days_before })
          : t('bookings.file.cancel.scale_no_date', { percent: proposal.percent, base: formatMoney(proposal.base_minor, currency) })}
      </p>
      <p>
        {t('bookings.file.cancel.proposed')} <Money minor={proposal.fee_minor} currency={currency} strong /> · {t('bookings.file.cancel.maximum')} <Money minor={proposal.max_fee_minor} currency={currency} />
      </p>
    </div>
  );
}

function CancelFileDialog({ onClose }: { onClose: () => void }) {
  const { t, lang } = useI18n();
  const { file, busy, run } = useFileWriter();
  const proposal = file.cancellation;
  const [reason, setReason] = useState('');
  const [fee, setFee] = useState<number | null>(proposal?.fee_minor ?? 0);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const withFee = !!proposal && proposal.max_fee_minor > 0;

  const send = async () => {
    const found: Record<string, string> = {};
    if (reason.trim().length < 3) found.reason = t('bookings.field.too_short', { min: 3 });
    if (withFee && fee === null) found.fee = t('common.field.invalid_amount');
    if (withFee && proposal && fee !== null && fee > proposal.max_fee_minor) found.fee = t('error.fee_too_high', { max_fee_minor: formatMoney(proposal.max_fee_minor, file.currency) });
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    const body = withFee ? { reason: reason.trim(), fee_minor: fee ?? 0 } : { reason: reason.trim() };
    const result = await run((version) => fileApi.cancel(file.id, version, body), t('bookings.file.done.cancel', { ref: file.ref }));
    if (result.ok) onClose();
    else setError(result.error);
  };

  return (
    <ActionDialog
      title={t('bookings.file.cancel.title', { ref: file.ref })}
      description={t(file.is_departure_sale ? 'bookings.file.cancel.text_departure' : 'bookings.file.cancel.text')}
      confirmLabel={t('bookings.file.action.cancel')}
      confirmIcon="close"
      tone="danger"
      error={error}
      busy={busy}
      onSubmit={() => void send()}
      onClose={onClose}
      currency={file.currency}
    >
      {file.departure && <p className="bv-muted">{t('bookings.file.cancel.departure_on', { date: formatDate(file.departure.departs_on, lang, 'long') })}</p>}
      {proposal && <FeeProposalNote proposal={proposal} currency={file.currency} />}
      {withFee && (
        <Field label={t('bookings.file.cancel.fee')} required error={problems.fee} hint={t('bookings.file.cancel.fee_hint')}>
          <MoneyInput value={fee} onChange={setFee} currency={file.currency} />
        </Field>
      )}
      <Field label={t('bookings.file.cancel.reason')} required error={problems.reason}>
        <Textarea value={reason} onValueChange={setReason} rows={3} maxLength={500} data-autofocus />
      </Field>
      {file.balance.paid_minor > 0 && <p className="bv-muted">{t('bookings.file.cancel.paid_note', { paid: formatMoney(file.balance.paid_minor, file.currency) })}</p>}
    </ActionDialog>
  );
}
