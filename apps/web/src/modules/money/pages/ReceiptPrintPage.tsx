// /print/receipts/:id — the payment receipt on A4, in the language of the interface (right-to-left in Arabic).
import { useParams } from 'react-router-dom';
import { DateText, Money, PrintPage, PrintSignatures, enumKey, formatDate, type PrintAgency } from '@voyage/ui';
import { api } from '../../../core/api';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import { isPaper, type PaymentDetail, type ReceiptAgency, usePayment } from '../data/payments';
import { PrintState } from '../parts/PrintState';
import '../money.css';

/** The agency block of a printed document, from the identity the server joins to it. */
export function printAgency(agency: ReceiptAgency): PrintAgency {
  return {
    ...agency,
    name: agency.trade_name,
    logo_url: agency.logo_attachment_id ? api.url(`/attachments/${agency.logo_attachment_id}/download`) : null,
  };
}

export function ReceiptPrintPage() {
  const { t } = useI18n();
  const { id } = useParams();
  const payment = usePayment(id);
  usePageTitle(payment.data ? `${t('money.print.receipt')} ${payment.data.receipt_no}` : t('money.print.receipt'));
  return <PrintState query={payment}>{(loaded) => <Receipt payment={loaded} />}</PrintState>;
}

function Receipt({ payment }: { payment: PaymentDetail }) {
  const { t, lang } = useI18n();
  const currency = payment.currency;
  const payer = payment.payer;
  const paper = isPaper(payment.method);

  return (
    <PrintPage
      agency={printAgency(payment.agency)}
      title={t('money.print.receipt')}
      reference={<span dir="ltr">{payment.receipt_no}</span>}
      meta={
        <>
          <p>{t('money.print.date', { date: formatDate(payment.received_at, lang, 'datetime') })}</p>
          {payment.branch_name ? <p>{t('money.print.branch', { name: payment.branch_name })}</p> : null}
          {payment.received_by_name ? <p>{t('money.print.cashier', { name: payment.received_by_name })}</p> : null}
          {payment.offline_receipt_no ? (
            <p>
              <span dir="ltr">{t('money.print.offline', { no: payment.offline_receipt_no, date: formatDate(payment.offline_at ?? payment.received_at, lang, 'datetime') })}</span>
            </p>
          ) : null}
        </>
      }
      footer={payment.agency.document_footer}
    >
      <div className="money-doc">
        {payment.status === 'void' ? (
          <p className="money-void-banner" role="alert">
            {t('money.print.void', { date: payment.voided_at ? formatDate(payment.voided_at, lang) : '—' })}
            {payment.void_reason ? <span className="money-void-banner__reason">{payment.void_reason}</span> : null}
          </p>
        ) : null}

        <div className="money-doc__parties">
          <section className="money-doc__block">
            <h2>{t('money.print.received_from')}</h2>
            <p className="money-doc__name">{payment.payer_name}</p>
            {payer?.cin ? (
              <p>
                {t('money.account.cin')} <span dir="ltr">{payer.cin}</span>
              </p>
            ) : null}
            {payer?.phone ? <p dir="ltr">{payer.phone}</p> : null}
            {payer?.address || payer?.city ? <p>{[payer.address, payer.city].filter(Boolean).join(', ')}</p> : null}
          </section>
          <section className="money-doc__block">
            <h2>{t('money.method')}</h2>
            <p className="money-doc__name">{t(enumKey('payment_method', payment.method))}</p>
            {paper ? (
              <>
                <p>
                  {t('money.print.paper_no')} <span dir="ltr">{payment.instrument_no}</span>
                </p>
                <p>{t('money.print.paper_bank', { bank: payment.instrument_bank ?? '—' })}</p>
                <p>{t('money.print.paper_holder', { name: payment.instrument_holder ?? '—' })}</p>
                <p>
                  {t('money.print.paper_due')} <DateText value={payment.instrument_due_on} />
                </p>
              </>
            ) : null}
            {payment.method === 'cash' && payment.cash_desk ? <p>{t('money.print.cash_desk', { name: payment.cash_desk.name })}</p> : null}
            {payment.bank_account ? <p>{t('money.print.bank_account', { name: `${payment.bank_account.bank_name} — ${payment.bank_account.label}` })}</p> : null}
            {payment.reference ? (
              <p>
                {t('common.reference')} <span dir="ltr">{payment.reference}</span>
              </p>
            ) : null}
          </section>
        </div>

        <table className="money-doc__table">
          <caption>{t('money.print.in_payment_of')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('money.booking')}</th>
              <th scope="col">{t('money.account.trip')}</th>
              <th scope="col">{t('money.plan.instalment')}</th>
              <th scope="col" className="money-doc__num">
                {t('common.amount')}
              </th>
            </tr>
          </thead>
          <tbody>
            {payment.allocations.map((allocation) => (
              <tr key={allocation.id}>
                <td dir="ltr">{allocation.booking_ref}</td>
                <td>
                  {allocation.destination_label ?? '—'}
                  {allocation.travel_start ? (
                    <>
                      {' · '}
                      <DateText value={allocation.travel_start} />
                    </>
                  ) : null}
                </td>
                <td>{allocation.schedule_label ?? '—'}</td>
                <td className="money-doc__num">
                  <Money minor={allocation.amount_minor} currency={currency} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <dl className="money-doc__totals bv-avoid-break">
          <div>
            <dt>{t('money.print.amount_paid')}</dt>
            <dd>
              <Money minor={payment.amount_minor} currency={currency} />
            </dd>
          </div>
          {payment.method === 'cash' && payment.stamp_duty_minor > 0 ? (
            <div>
              <dt>{t('money.print.stamp_duty')}</dt>
              <dd>
                <Money minor={payment.stamp_duty_minor} currency={currency} />
              </dd>
            </div>
          ) : null}
          <div className="money-doc__total">
            <dt>{t('money.total_collected')}</dt>
            <dd>
              <Money minor={payment.total_collected_minor} currency={currency} strong />
            </dd>
          </div>
        </dl>

        {payment.status === 'valid' ? (
          <div className="bv-avoid-break">
            {payment.balances.map((balance) => (
              <p key={balance.booking_id} className="money-doc__mention">
                {balance.balance_minor > 0 ? t('money.print.balance_left', { ref: balance.booking_ref }) : t('money.print.balance_settled', { ref: balance.booking_ref })}
                {balance.balance_minor > 0 ? (
                  <>
                    {' '}
                    <Money minor={balance.balance_minor} currency={balance.currency} strong />
                  </>
                ) : null}
              </p>
            ))}
            {paper && payment.instrument_status !== 'cleared' ? <p className="money-doc__mention">{t('money.print.subject_to_clearing')}</p> : null}
          </div>
        ) : null}

        {payment.notes ? <p className="money-doc__mention">{payment.notes}</p> : null}

        <PrintSignatures labels={[t('money.print.sign_customer'), t('money.print.sign_agency')]} />
      </div>
    </PrintPage>
  );
}
