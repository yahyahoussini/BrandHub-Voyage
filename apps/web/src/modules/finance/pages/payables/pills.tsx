import { StatusPill, type Tone } from '@voyage/ui';
import { useI18n } from '../../../../core/i18n';
import type { InvoiceStatus } from '../../data/suppliers';

const INVOICE_TONE: Record<InvoiceStatus, Tone> = { open: 'warn', partial: 'info', paid: 'ok', void: 'neutral' };

export function InvoiceStatusPill({ status }: { status: InvoiceStatus }) {
  const { t } = useI18n();
  return <StatusPill tone={INVOICE_TONE[status]}>{t(`finance.invoice_status.${status}`)}</StatusPill>;
}

export function PaymentStatePill({ reversed }: { reversed: boolean }) {
  const { t } = useI18n();
  return <StatusPill tone={reversed ? 'danger' : 'ok'}>{t(reversed ? 'finance.payments.state_reversed' : 'finance.payments.state_live')}</StatusPill>;
}

/** An unpaid invoice whose due date has passed says so in words, not only in colour. */
export function LatePill({ days }: { days: number }) {
  const { t } = useI18n();
  return (
    <StatusPill tone="danger" icon="clock">
      {t('finance.invoices.late_days', { count: days })}
    </StatusPill>
  );
}
