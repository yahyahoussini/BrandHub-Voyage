// /print/invoices/:id — the invoice or credit note on A4, from its frozen snapshot, in the language of the interface (right-to-left in Arabic).
import { useParams } from 'react-router-dom';
import { DateText, Money, PrintPage, formatDate } from '@voyage/ui';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import { useTripTitle } from '../../../core/tripTitle';
import { type InvoiceDetail, useInvoice } from '../data/invoices';
import { PrintState } from '../parts/PrintState';
import '../money.css';

export function InvoicePrintPage() {
  const { t } = useI18n();
  const { id } = useParams();
  const invoice = useInvoice(id);
  const name = invoice.data?.kind === 'credit_note' ? t('money.print.credit_note') : t('money.print.invoice');
  usePageTitle(invoice.data ? `${name} ${invoice.data.number}` : name);
  return <PrintState query={invoice}>{(loaded) => <InvoiceDocument invoice={loaded} />}</PrintState>;
}

/** A rate held in basis points, as a percentage: 2000 is "20 %", 1050 is "10,5 %". */
function rateText(rateBp: number, lang: string): string {
  return `${new Intl.NumberFormat(lang === 'ar' ? 'ar-MA-u-nu-latn' : lang, { maximumFractionDigits: 2 }).format(rateBp / 100)} %`;
}

function InvoiceDocument({ invoice }: { invoice: InvoiceDetail }) {
  const { t, lang } = useI18n();
  const tripTitle = useTripTitle();
  const { snapshot, currency } = invoice;
  const { agency, customer, booking, vat, totals } = snapshot;
  const creditNote = invoice.kind === 'credit_note';
  const related = snapshot.related_invoice;
  const trip = booking ? tripTitle(booking) || booking.destination_label : null;

  return (
    <PrintPage
      // The identity the document was issued under, not today's: an invoice is never rewritten.
      agency={{ ...agency, name: agency?.trade_name ?? '' }}
      title={t(creditNote ? 'money.print.credit_note' : 'money.print.invoice')}
      reference={<span dir="ltr">{invoice.number}</span>}
      meta={
        <>
          <p>{t('money.print.date', { date: formatDate(invoice.issued_on, lang, 'long') })}</p>
          {snapshot.issued_by_name ? <p>{t('money.print.issued_by', { name: snapshot.issued_by_name })}</p> : null}
        </>
      }
      footer={snapshot.footer}
    >
      <div className="money-doc">
        <div className="money-doc__parties">
          <section className="money-doc__block">
            <h2>{t(creditNote ? 'money.print.credited_to' : 'money.print.invoiced_to')}</h2>
            <p className="money-doc__name">{customer?.name ?? '—'}</p>
            {customer?.address || customer?.city ? <p>{[customer.address, customer.city].filter(Boolean).join(', ')}</p> : null}
            {customer?.type === 'organisation' ? (
              <>
                {customer.ice ? (
                  <p>
                    {t('money.print.ice')} <span dir="ltr">{customer.ice}</span>
                  </p>
                ) : null}
                {customer.rc ? (
                  <p>
                    {t('money.print.rc')} <span dir="ltr">{customer.rc}</span>
                  </p>
                ) : null}
                {customer.if_no ? (
                  <p>
                    {t('money.print.if_no')} <span dir="ltr">{customer.if_no}</span>
                  </p>
                ) : null}
                {customer.contact_name ? <p>{t('money.print.contact', { name: customer.contact_name })}</p> : null}
              </>
            ) : null}
          </section>
          {booking ? (
            <section className="money-doc__block">
              <h2>{t('money.booking')}</h2>
              <p className="money-doc__name" dir="ltr">
                {booking.ref}
              </p>
              {trip ? <p>{trip}</p> : null}
              {booking.travel_start ? (
                <p>
                  {t('money.print.travel')} <DateText value={booking.travel_start} />
                  {booking.travel_end && booking.travel_end !== booking.travel_start ? (
                    <>
                      {' – '}
                      <DateText value={booking.travel_end} />
                    </>
                  ) : null}
                </p>
              ) : null}
              {booking.traveller_count > 0 ? <p>{t('money.print.travellers', { count: booking.traveller_count })}</p> : null}
            </section>
          ) : null}
        </div>

        {creditNote && related ? (
          <p className="money-doc__mention">
            {t('money.print.credit_of', { number: related.number, date: formatDate(related.issued_on, lang) })}
            {snapshot.reason ? ` ${t('money.print.credit_reason', { reason: snapshot.reason })}` : ''}
          </p>
        ) : null}

        <table className="money-doc__table">
          <caption>{t('money.invoices.lines')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('money.invoices.line_label')}</th>
              <th scope="col" className="money-doc__num">
                {t('money.invoices.line_quantity')}
              </th>
              <th scope="col" className="money-doc__num">
                {t(vat.shown ? 'money.print.unit_ttc' : 'money.invoices.line_unit')}
              </th>
              {vat.shown ? (
                <th scope="col" className="money-doc__num">
                  {t('money.invoices.line_rate')}
                </th>
              ) : null}
              <th scope="col" className="money-doc__num">
                {t(vat.shown ? 'money.print.line_ttc' : 'common.total')}
              </th>
            </tr>
          </thead>
          <tbody>
            {snapshot.lines.map((line, index) => (
              <tr key={index}>
                <td>{line.label}</td>
                <td className="money-doc__num" dir="ltr">
                  {line.quantity}
                </td>
                <td className="money-doc__num">
                  <Money minor={line.unit_price_minor} currency={currency} />
                </td>
                {vat.shown ? <td className="money-doc__num">{typeof line.vat_rate_bp === 'number' ? rateText(line.vat_rate_bp, lang) : '—'}</td> : null}
                <td className="money-doc__num">
                  <Money minor={line.total_minor} currency={currency} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {vat.shown && vat.breakdown.length > 0 ? (
          <table className="money-doc__table bv-avoid-break">
            <caption>{t('money.print.vat_breakdown')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('money.invoices.line_rate')}</th>
                <th scope="col" className="money-doc__num">
                  {t('money.invoices.total_ht')}
                </th>
                <th scope="col" className="money-doc__num">
                  {t('money.invoices.vat')}
                </th>
                <th scope="col" className="money-doc__num">
                  {t('money.invoices.total_ttc')}
                </th>
              </tr>
            </thead>
            <tbody>
              {vat.breakdown.map((group) => (
                <tr key={group.rate_bp}>
                  <td>{rateText(group.rate_bp, lang)}</td>
                  <td className="money-doc__num">
                    <Money minor={group.ht_minor} currency={currency} />
                  </td>
                  <td className="money-doc__num">
                    <Money minor={group.vat_minor} currency={currency} />
                  </td>
                  <td className="money-doc__num">
                    <Money minor={group.ttc_minor} currency={currency} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}

        <dl className="money-doc__totals bv-avoid-break">
          {vat.shown && typeof totals.total_ht_minor === 'number' ? (
            <div>
              <dt>{t('money.invoices.total_ht')}</dt>
              <dd>
                <Money minor={totals.total_ht_minor} currency={currency} />
              </dd>
            </div>
          ) : null}
          {vat.shown && typeof totals.vat_minor === 'number' ? (
            <div>
              <dt>{t('money.invoices.vat')}</dt>
              <dd>
                <Money minor={totals.vat_minor} currency={currency} />
              </dd>
            </div>
          ) : null}
          <div className="money-doc__total">
            <dt>{t(creditNote ? 'money.print.total_credit' : vat.shown ? 'money.invoices.total_ttc' : 'money.print.total_due')}</dt>
            <dd>
              <Money minor={totals.total_ttc_minor} currency={currency} strong />
            </dd>
          </div>
        </dl>

        {/* The legal VAT mention is printed as the invoice stored it the day it was issued. */}
        {vat.mention ? (
          <p className="money-doc__mention" lang="fr" dir="ltr">
            {vat.mention}
          </p>
        ) : null}
        {snapshot.notes ? <p className="money-doc__mention">{snapshot.notes}</p> : null}
      </div>
    </PrintPage>
  );
}
