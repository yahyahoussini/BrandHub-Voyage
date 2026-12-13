// The sheet of one cashier session: the drawer's figures, its movements, what else was taken during the session,
// and — for the cashier who opened it, or a supervisor — moving the float and closing.
import { useState } from 'react';
import { formatMoney } from '@voyage/shared';
import { Alert, AppLink, Button, Card, DateText, DescriptionList, KpiTile, Money, StatusPill, Table, enumKey, type Column } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import type { CashMovement, PaperItem, SessionSheet } from '../data/cash';
import { INSTRUMENT_TONE, varianceKey } from '../lib';
import { CloseSessionModal, FloatModal } from './SessionActions';

export interface SessionSheetViewProps {
  sheet: SessionSheet;
  /** Called with the closed sheet once the session is closed from here. */
  onClosed?: (closed: SessionSheet) => void;
}

export function SessionSheetView({ sheet, onClosed }: SessionSheetViewProps) {
  const { t } = useI18n();
  const { user, can } = useAuth();
  const [floatOpen, setFloatOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const currency = sheet.cash_desk.currency;
  const open = sheet.status === 'open';
  const mayAct = open && (sheet.opened_by === user.id || can('cash.supervise'));
  const variance = sheet.variance_minor ?? 0;

  const movementDetail = (movement: CashMovement) => {
    const receipt =
      movement.receipt_no && movement.payment_id && can('payments.read') ? (
        <AppLink to={`/print/receipts/${movement.payment_id}`}>
          <span dir="ltr">{movement.receipt_no}</span>
        </AppLink>
      ) : movement.receipt_no ? (
        <span dir="ltr">{movement.receipt_no}</span>
      ) : null;
    const subject = movement.payer_name ?? movement.expense_label ?? null;
    return (
      <>
        {receipt}
        {movement.refund_no ? <span dir="ltr">{movement.refund_no}</span> : null}
        {subject ? <span>{receipt || movement.refund_no ? ` · ${subject}` : subject}</span> : null}
        {movement.note ? <span className="money-sub">{movement.note}</span> : null}
        {!receipt && !movement.refund_no && !subject && !movement.note ? '—' : null}
      </>
    );
  };

  const movementColumns: Column<CashMovement>[] = [
    { key: 'at', header: t('money.cash.col_time'), render: (movement) => <DateText value={movement.at} format="datetime" /> },
    { key: 'kind', header: t('money.cash.col_movement'), primary: true, render: (movement) => t(`money.movement.${movement.kind}`) },
    { key: 'detail', header: t('money.cash.col_detail'), render: movementDetail },
    { key: 'user_name', header: t('money.by'), hideOnNarrow: true, render: (movement) => movement.user_name ?? '—' },
    {
      key: 'amount_minor',
      header: t('common.amount'),
      numeric: true,
      render: (movement) => <Money minor={movement.amount_minor} currency={currency} signed tone={movement.amount_minor < 0 ? 'danger' : 'ok'} />,
    },
  ];

  const paperColumns: Column<PaperItem>[] = [
    { key: 'receipt_no', header: t('money.receipt_no'), primary: true, render: (item) => <span dir="ltr">{item.receipt_no}</span> },
    { key: 'method', header: t('money.method'), render: (item) => t(enumKey('payment_method', item.method)) },
    { key: 'payer_name', header: t('money.payer') },
    {
      key: 'instrument_no',
      header: t('money.paper.number'),
      hideOnNarrow: true,
      render: (item) => (item.instrument_no ?? item.reference ? <span dir="ltr">{item.instrument_no ?? item.reference}</span> : '—'),
    },
    {
      key: 'instrument_status',
      header: t('common.status'),
      hideOnNarrow: true,
      render: (item) => (item.instrument_status ? <StatusPill tone={INSTRUMENT_TONE[item.instrument_status]}>{t(enumKey('instrument_status', item.instrument_status))}</StatusPill> : '—'),
    },
    { key: 'amount_minor', header: t('common.amount'), numeric: true, render: (item) => <Money minor={item.amount_minor} currency={item.currency} /> },
  ];

  return (
    <div className="bv-stack bv-stack--lg">
      <Card
        title={sheet.cash_desk.name}
        subtitle={
          <>
            {t('money.cash.opened_by', { name: sheet.opened_by_name ?? '—' })} · <DateText value={sheet.opened_at} format="datetime" />
          </>
        }
        actions={<StatusPill tone={open ? 'ok' : 'neutral'}>{t(open ? 'money.cash.status_open' : 'money.cash.status_closed')}</StatusPill>}
      >
        <div className="bv-stack">
          <div className="money-tiles">
            <KpiTile label={t('money.cash.float')} value={<Money minor={sheet.opening_float_minor} currency={currency} />} icon="wallet" />
            <KpiTile
              label={t('money.cash.cash_taken')}
              value={<Money minor={sheet.cash_receipts.amount_minor + sheet.cash_receipts.stamp_duty_minor} currency={currency} />}
              hint={t('money.cash.cash_taken_hint', { count: sheet.cash_receipts.count, duty: formatMoney(sheet.cash_receipts.stamp_duty_minor, currency) })}
              icon="cash"
              tone="ok"
            />
            <KpiTile label={t('money.cash.movements_net')} value={<Money minor={sheet.movements_total_minor} currency={currency} signed />} icon="swap" />
            {open ? (
              <KpiTile label={t('money.cash.expected_now')} value={<Money minor={sheet.expected_now_minor} currency={currency} strong />} hint={t('money.cash.expected_hint')} icon="cash-desk" tone="info" />
            ) : (
              <KpiTile label={t('money.cash.expected')} value={<Money minor={sheet.expected_minor} currency={currency} strong />} icon="cash-desk" tone="info" />
            )}
          </div>

          {!open ? (
              <DescriptionList
                columns={3}
                items={[
                  { label: t('money.cash.counted'), value: <Money minor={sheet.counted_minor} currency={currency} strong /> },
                  {
                    label: t('money.cash.variance'),
                    value: (
                      <>
                        <Money minor={sheet.variance_minor} currency={currency} signed tone={variance === 0 ? 'ok' : 'danger'} /> · {t(varianceKey(variance))}
                      </>
                    ),
                  },
                  {
                    label: t('money.cash.closed_by'),
                    value: (
                      <>
                        {sheet.closed_by_name ?? '—'} · <DateText value={sheet.closed_at} format="datetime" />
                      </>
                    ),
                  },
                  { label: t('money.cash.closing_note'), value: sheet.notes, wide: true, hidden: !sheet.notes },
                ]}
              />
          ) : null}

          {mayAct ? (
            <div className="bv-row bv-row--end">
              {can('payments.collect') && sheet.opened_by === user.id ? (
                <Button icon="payment" to="/payments/new">
                  {t('money.nav.collect')}
                </Button>
              ) : null}
              <Button icon="swap" onClick={() => setFloatOpen(true)}>
                {t('money.cash.float_move')}
              </Button>
              <Button variant="primary" icon="lock" onClick={() => setCloseOpen(true)}>
                {t('money.cash.close')}
              </Button>
            </div>
          ) : null}
        </div>
      </Card>

      <Card title={t('money.cash.movements')} subtitle={t('money.cash.movements_text')} padding="none">
        <Table
          caption={t('money.cash.movements')}
          columns={movementColumns}
          rows={sheet.movements}
          rowKey={(movement) => movement.id}
          empty={<p className="money-quiet money-quiet--pad">{t('money.cash.no_movement')}</p>}
          footer={
            sheet.movements.length > 0 ? (
              <tr>
                <td colSpan={movementColumns.length - 1}>{t('money.cash.movements_total')}</td>
                <td className="bv-num money-end">
                  <Money minor={sheet.movements_total_minor} currency={currency} signed strong />
                </td>
              </tr>
            ) : undefined
          }
        />
      </Card>

      {sheet.totals_by_kind.length > 0 ? (
        <Card title={t('money.cash.by_kind')}>
          <DescriptionList
            layout="inline"
            columns={1}
            items={sheet.totals_by_kind.map((line) => ({
              label: t('money.cash.kind_count', { kind: t(`money.movement.${line.kind}`), count: line.count }),
              value: <Money minor={line.amount_minor} currency={currency} signed />,
            }))}
          />
        </Card>
      ) : null}

      {sheet.paper_items.length > 0 ? (
        <Card title={t('money.cash.paper')} subtitle={t('money.cash.paper_text')} padding="none">
          <Table
            caption={t('money.cash.paper')}
            columns={paperColumns}
            rows={sheet.paper_items}
            rowKey={(item) => item.id}
            footer={sheet.paper_by_method.map((line) => (
              <tr key={line.method}>
                <td colSpan={paperColumns.length - 1}>{t('money.cash.kind_count', { kind: t(enumKey('payment_method', line.method)), count: line.count })}</td>
                <td className="bv-num money-end">
                  <Money minor={line.amount_minor} currency={currency} strong />
                </td>
              </tr>
            ))}
          />
        </Card>
      ) : null}

      {!open && variance !== 0 ? <Alert tone="warn">{t('money.cash.variance_reported')}</Alert> : null}

      {mayAct ? (
        <>
          <FloatModal sheet={sheet} open={floatOpen} onClose={() => setFloatOpen(false)} />
          <CloseSessionModal
            sheet={sheet}
            open={closeOpen}
            onClose={() => setCloseOpen(false)}
            onClosed={(closed) => {
              setCloseOpen(false);
              onClosed?.(closed);
            }}
          />
        </>
      ) : null}
    </div>
  );
}
