// /print/offline-receipts/:id — the receipt of a payment taken without the connection, printed from the device: the
// agency, the provisional number of this device's series, who paid, how much, for which file, and what happens next.
// Once the payment is sent, the legal number is printed beside the provisional one.
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { EmptyState, Money, PrintPage, PrintSignatures, enumKey, formatDate, type PrintAgency } from '@voyage/ui';
import { api } from '../../core/api';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { useOffline } from '../../core/offline';
import { usePageTitle } from '../../core/title';
import './offline.css';

type AgencyRow = Omit<PrintAgency, 'name'> & { trade_name: string };

export function OfflineReceiptPrintPage() {
  const { t, lang } = useI18n();
  const { id } = useParams();
  const { agency, user } = useAuth();
  const state = useOffline();
  const item = state.items.find((one) => one.id === id && one.kind === 'payment');
  // The agency's identity from the device's copy when offline; the session's names when even that is missing.
  const identity = useQuery({ queryKey: ['offline', 'agency'], queryFn: ({ signal }) => api.get<AgencyRow>('/agency', { signal }), retry: false });
  usePageTitle(item?.receiptNo ? `${t('offline.print.title')} ${item.receiptNo}` : t('offline.print.title'));

  if (!item) return <EmptyState icon="receipt" title={t('offline.print.missing')} />;

  const printed: PrintAgency = identity.data ? { ...identity.data, name: identity.data.trade_name } : { name: agency.trade_name, legal_name: agency.legal_name };
  const body = item.body;
  const amount = typeof body.amount_minor === 'number' ? body.amount_minor : 0;
  const currency = item.context?.currency ?? agency.default_currency;
  const payer = typeof body.payer_name === 'string' && body.payer_name ? body.payer_name : (item.context?.customer_name ?? '—');
  const legal = typeof item.result?.receipt_no === 'string' ? item.result.receipt_no : null;

  return (
    <PrintPage
      agency={printed}
      title={t('offline.print.title')}
      reference={<span dir="ltr">{item.receiptNo}</span>}
      meta={
        <>
          <p>{t('offline.print.date', { date: formatDate(item.createdAt, lang, 'datetime') })}</p>
          <p>{t('offline.print.cashier', { name: user.full_name })}</p>
          {legal ? (
            <p>
              <span dir="ltr">{t('offline.print.legal_no', { no: legal })}</span>
            </p>
          ) : null}
        </>
      }
    >
      <div className="offline-receipt">
        <dl className="offline-receipt__lines">
          <div>
            <dt>{t('offline.print.received_from')}</dt>
            <dd>{payer}</dd>
          </div>
          <div>
            <dt>{t('offline.print.amount')}</dt>
            <dd className="offline-receipt__amount">
              <Money minor={amount} currency={currency} />
            </dd>
          </div>
          <div>
            <dt>{t('offline.print.method')}</dt>
            <dd>{t(enumKey('payment_method', typeof body.method === 'string' ? body.method : 'cash'))}</dd>
          </div>
          <div>
            <dt>{t('offline.print.file')}</dt>
            <dd>{[item.context?.booking_ref, item.context?.destination_label].filter(Boolean).join(' · ') || '—'}</dd>
          </div>
        </dl>
        <p className="offline-receipt__notice">{t('offline.print.notice')}</p>
        <PrintSignatures labels={[t('offline.print.signature_customer'), t('offline.print.signature_agency')]} />
      </div>
    </PrintPage>
  );
}
