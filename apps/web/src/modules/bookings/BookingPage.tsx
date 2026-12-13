// /bookings/:id — the file of one sale: where it stands, what it holds, what it is worth, and everything the status
// machine still allows. Every write carries the version this screen read; the server's answer replaces the file.
import { useState, type ReactNode } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Alert, AppLink, Button, Card, DateText, DescriptionList, EmptyState, Money, PageHeader, QueryState, Skeleton, StatusPill, TabPanel, Tabs, enumKey, formatDate, useI18n, type DescriptionItem, type TabItem } from '@voyage/ui';
import { isApiError } from '../../core/api';
import { useAuth } from '../../core/auth';
import { usePageTitle } from '../../core/title';
import './bookings.css';
import { useBookingFile } from './data';
import { DocumentsPanel } from './file/DocumentsPanel';
import { EditFileDialog } from './file/EditFileDialog';
import { LinesPanel } from './file/LinesPanel';
import { PaymentsPanel } from './file/PaymentsPanel';
import { StatusActions } from './file/StatusActions';
import { TicketsPanel } from './file/TicketsPanel';
import { TravellersPanel } from './file/TravellersPanel';
import { FileWriterProvider, useFileWriter } from './file/writer';
import { STATUS_ICON, STATUS_TONE, personName, sayError, warningText } from './lib';

type TabId = 'travellers' | 'lines' | 'tickets' | 'documents' | 'payments' | 'notes';
const TAB_IDS: ReadonlyArray<TabId> = ['travellers', 'lines', 'tickets', 'documents', 'payments', 'notes'];

export default function BookingPage() {
  const { t, lang } = useI18n();
  const { id = '' } = useParams();
  const query = useBookingFile(id);
  usePageTitle(query.data ? `${query.data.ref} · ${t('bookings.file.title')}` : t('bookings.file.title'));

  return (
    <QueryState
      query={query}
      loading={
        <div className="bv-stack bv-stack--lg">
          <Skeleton variant="block" width="40%" height={36} />
          <Skeleton lines={5} />
          <Skeleton lines={8} />
        </div>
      }
      renderError={(error, retry) => {
        const status = isApiError(error) ? error.status : 0;
        const back = (
          <Button variant="secondary" icon="list" to="/bookings">
            {t('bookings.back_to_list')}
          </Button>
        );
        if (status === 404) return <EmptyState icon="booking" title={t('bookings.file.not_found')} description={t('bookings.file.not_found_hint')} action={back} />;
        if (status === 403) return <EmptyState icon="lock" title={t('bookings.file.forbidden')} description={t('bookings.file.forbidden_hint')} action={back} />;
        return (
          <Alert
            tone="danger"
            title={t('common.error.load')}
            actions={
              <Button size="sm" icon="refresh" onClick={retry}>
                {t('common.retry')}
              </Button>
            }
          >
            {sayError(error, t, lang)}
          </Alert>
        );
      }}
    >
      {(file) => (
        <FileWriterProvider file={file}>
          <FileView />
        </FileWriterProvider>
      )}
    </QueryState>
  );
}

function FileView() {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const { file, conflict, reload } = useFileWriter();
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState(false);
  const [reloading, setReloading] = useState(false);

  const asked = params.get('tab') as TabId | null;
  const fallback: TabId = file.is_departure_sale || file.travellers.length > 0 ? 'travellers' : 'lines';
  const tab: TabId = asked && TAB_IDS.includes(asked) ? asked : fallback;
  const chooseTab = (next: TabId) => {
    const copy = new URLSearchParams(params);
    copy.set('tab', next);
    setParams(copy, { replace: true });
  };

  const activeTravellers = file.travellers.filter((traveller) => traveller.status === 'active').length;
  const liveLines = file.lines.filter((line) => line.status !== 'cancelled').length;
  const liveDocuments = file.documents.filter((document) => !document.voided_at).length;
  const tabs: TabItem<TabId>[] = [
    { id: 'travellers', label: t('bookings.field.travellers'), icon: 'users', badge: activeTravellers || undefined },
    { id: 'lines', label: t('bookings.file.tab.lines'), icon: 'service', badge: liveLines || undefined },
    { id: 'tickets', label: t('bookings.file.tab.tickets'), icon: 'ticket', badge: file.tickets.length || undefined },
    { id: 'documents', label: t('bookings.file.tab.documents'), icon: 'documents', badge: liveDocuments || undefined },
    { id: 'payments', label: t('bookings.file.tab.payments'), icon: 'payment' },
    { id: 'notes', label: t('bookings.file.tab.notes'), icon: 'note' },
  ];

  const customerName = file.customer ? personName(file.customer, lang) : (file.organisation?.name ?? null);
  const reloadFile = async () => {
    setReloading(true);
    try {
      await reload();
    } finally {
      setReloading(false);
    }
  };

  return (
    <div className="bv-stack bv-stack--lg">
      <PageHeader
        title={<span dir="ltr">{file.ref}</span>}
        subtitle={[t(enumKey('booking_kind', file.kind)), customerName].filter(Boolean).join(' · ')}
        back={{ to: '/bookings', label: t('bookings.back_to_list') }}
        meta={
          <StatusPill tone={STATUS_TONE[file.status]} icon={STATUS_ICON[file.status]}>
            {t(enumKey('booking_status', file.status))}
          </StatusPill>
        }
        actions={<StatusActions onEdit={() => setEditing(true)} />}
      />

      {conflict && (
        <Alert
          tone="danger"
          title={t('bookings.file.conflict.title')}
          actions={
            <Button size="sm" icon="refresh" loading={reloading} onClick={() => void reloadFile()}>
              {t('bookings.file.conflict.reload')}
            </Button>
          }
        >
          {t('bookings.file.conflict.text')}
        </Alert>
      )}

      {file.status === 'cancelled' && (
        <Alert tone="danger" title={file.cancelled_at ? t('bookings.file.cancelled.title', { date: formatDate(file.cancelled_at, lang, 'date') }) : t(enumKey('booking_status', 'cancelled'))}>
          <p>{file.cancel_reason ? t('bookings.file.cancelled.reason', { reason: file.cancel_reason }) : null}</p>
          <p>
            {t('bookings.file.cancelled.fee')} <Money minor={file.cancellation_fee_minor} currency={file.currency} strong />
          </p>
        </Alert>
      )}

      {file.warnings.length > 0 && (
        <Alert tone="warn" title={t('bookings.file.warnings', { count: file.warnings.length })}>
          <ul className="bookings-plainlist">
            {file.warnings.map((warning, index) => (
              <li key={`${warning.code}-${warning.traveller_id ?? index}`}>{warningText(warning, file, t, lang)}</li>
            ))}
          </ul>
        </Alert>
      )}

      <div className="bookings-filehead">
        <Card title={t('bookings.file.summary')}>
          <DescriptionList items={summaryItems()} columns={2} />
        </Card>
        <Card title={t('bookings.file.amounts')}>
          <Amounts />
        </Card>
      </div>

      <Tabs tabs={tabs} value={tab} onChange={chooseTab} aria-label={t('bookings.file.tabs')} idBase="bookings-file" />
      <TabPanel id="travellers" value={tab} idBase="bookings-file">
        <TravellersPanel />
      </TabPanel>
      <TabPanel id="lines" value={tab} idBase="bookings-file">
        <LinesPanel />
      </TabPanel>
      <TabPanel id="tickets" value={tab} idBase="bookings-file">
        <TicketsPanel />
      </TabPanel>
      <TabPanel id="documents" value={tab} idBase="bookings-file">
        <DocumentsPanel />
      </TabPanel>
      <TabPanel id="payments" value={tab} idBase="bookings-file">
        <PaymentsPanel />
      </TabPanel>
      <TabPanel id="notes" value={tab} idBase="bookings-file">
        <Card
          title={t('bookings.file.tab.notes')}
          actions={
            can('bookings.write') ? (
              <Button variant="secondary" size="sm" icon="edit" onClick={() => setEditing(true)}>
                {t('common.edit')}
              </Button>
            ) : undefined
          }
        >
          <DescriptionList
            columns={1}
            items={[
              { label: t('bookings.field.notes'), value: file.notes ? <span className="bookings-prose">{file.notes}</span> : null },
              { label: t('bookings.field.internal_notes'), value: file.internal_notes ? <span className="bookings-prose">{file.internal_notes}</span> : null },
            ]}
          />
        </Card>
      </TabPanel>

      {editing && <EditFileDialog onClose={() => setEditing(false)} />}
    </div>
  );

  function summaryItems(): DescriptionItem[] {
    const customer: ReactNode = file.customer ? (
      <span className="bookings-cellstack">
        <span className="bookings-cellstack__main">{can('crm.read') ? <AppLink to={`/customers/${file.customer.id}`}>{personName(file.customer, lang)}</AppLink> : personName(file.customer, lang)}</span>
        {file.customer.phone && (
          <span className="bv-muted" dir="ltr">
            {file.customer.phone}
          </span>
        )}
      </span>
    ) : null;
    const organisation: ReactNode = file.organisation ? can('crm.read') ? <AppLink to={`/organisations/${file.organisation.id}`}>{file.organisation.name}</AppLink> : file.organisation.name : null;
    const departure: ReactNode = file.departure ? (
      <span className="bookings-cellstack">
        <span className="bookings-cellstack__main">
          {can('departures.read') ? (
            <AppLink to={`/departures/${file.departure.id}`}>
              <span dir="ltr">{file.departure.code}</span> — {lang === 'ar' && file.departure.title_ar ? file.departure.title_ar : file.departure.title}
            </AppLink>
          ) : (
            <>
              <span dir="ltr">{file.departure.code}</span> — {lang === 'ar' && file.departure.title_ar ? file.departure.title_ar : file.departure.title}
            </>
          )}
        </span>
        <span className="bv-muted">
          {t(enumKey('departure_status', file.departure.status))} · {t('bookings.nights', { count: file.departure.nights })}
        </span>
      </span>
    ) : null;
    const dates: ReactNode =
      file.travel_start && file.travel_end ? (
        t('bookings.date_range', { from: formatDate(file.travel_start, lang, 'date'), to: formatDate(file.travel_end, lang, 'date') })
      ) : file.travel_start ? (
        <DateText value={file.travel_start} />
      ) : null;

    return [
      { label: t('bookings.field.customer'), value: customer, hidden: !file.customer && !!file.organisation },
      { label: t('bookings.field.organisation'), value: organisation, hidden: !file.organisation },
      { label: t('bookings.field.departure'), value: departure, hidden: !file.departure },
      { label: t('bookings.field.tier'), value: file.tier?.name, hidden: !file.tier },
      { label: t('bookings.file.trip_dates'), value: dates },
      { label: t('bookings.field.destination'), value: file.destination_label ?? file.departure?.destination_label },
      { label: t('bookings.file.quote_valid_until'), value: file.quote_valid_until ? <DateText value={file.quote_valid_until} /> : null, hidden: file.status !== 'quote' },
      { label: t('bookings.file.option_expires_at'), value: file.option_expires_at ? <DateText value={file.option_expires_at} format="datetime" /> : null, hidden: file.status !== 'option' },
      { label: t('bookings.file.confirmed_at'), value: file.confirmed_at ? <DateText value={file.confirmed_at} /> : null, hidden: !file.confirmed_at },
      { label: t('bookings.field.seller'), value: file.sales_user?.full_name },
      { label: t('common.branch'), value: file.branch?.name, hidden: !file.branch },
      { label: t('bookings.file.partner'), value: file.partner?.name, hidden: !file.partner },
      { label: t('bookings.file.lead'), value: file.lead_id ? <AppLink to={`/leads/${file.lead_id}`}>{t('bookings.file.lead_open')}</AppLink> : null, hidden: !file.lead_id || !can('crm.read') },
      { label: t('common.created_at'), value: <DateText value={file.created_at} /> },
    ];
  }
}

/** What the sale is worth and where its money stands. Cost and margin only when the server returns them. */
function Amounts() {
  const { t, lang } = useI18n();
  const { file } = useFileWriter();
  const { totals, balance, currency } = file;
  const withCost = typeof totals.cost_mad_minor === 'number';
  return (
    <dl className="bookings-totals">
      <div className="bookings-totals__row">
        <dt>{t('bookings.file.totals.sale')}</dt>
        <dd>
          <Money minor={totals.sale_minor} currency={currency} />
        </dd>
      </div>
      {totals.penalties_minor > 0 && (
        <div className="bookings-totals__row">
          <dt>{t('bookings.file.totals.penalties')}</dt>
          <dd>
            <Money minor={totals.penalties_minor} currency={currency} />
          </dd>
        </div>
      )}
      {totals.discount_minor > 0 && (
        <div className="bookings-totals__row">
          <dt>
            {t('bookings.field.discount')}
            {file.discount_reason ? <span className="bv-muted"> — {file.discount_reason}</span> : null}
          </dt>
          <dd>
            <Money minor={-totals.discount_minor} currency={currency} signed />
          </dd>
        </div>
      )}
      <div className="bookings-totals__row bookings-totals__row--strong">
        <dt>{t('common.total')}</dt>
        <dd>
          <Money minor={totals.total_minor} currency={currency} strong />
        </dd>
      </div>
      <div className="bookings-totals__row">
        <dt>{t('common.paid')}</dt>
        <dd>
          <Money minor={balance.paid_minor} currency={currency} />
        </dd>
      </div>
      {balance.pending_instrument_minor > 0 && (
        <div className="bookings-totals__row">
          <dt>{t('bookings.file.payments.pending')}</dt>
          <dd>
            <Money minor={balance.pending_instrument_minor} currency={currency} />
          </dd>
        </div>
      )}
      {balance.refunded_minor > 0 && (
        <div className="bookings-totals__row">
          <dt>{t('bookings.file.payments.refunded')}</dt>
          <dd>
            <Money minor={balance.refunded_minor} currency={currency} />
          </dd>
        </div>
      )}
      <div className="bookings-totals__row bookings-totals__row--strong">
        <dt>{t('bookings.file.balance_due')}</dt>
        <dd>
          <Money minor={balance.balance_minor} currency={currency} strong tone={balance.balance_minor > 0 ? 'warn' : 'ok'} />
        </dd>
      </div>
      {balance.overdue_minor > 0 && (
        <div className="bookings-totals__row">
          <dt>{balance.overdue_since ? t('bookings.file.overdue_since', { date: formatDate(balance.overdue_since, lang, 'date') }) : t('bookings.file.overdue')}</dt>
          <dd>
            <Money minor={balance.overdue_minor} currency={currency} tone="danger" />
          </dd>
        </div>
      )}
      {withCost && (
        <div className="bookings-totals__row">
          <dt>{t('bookings.file.totals.cost')}</dt>
          <dd>
            <Money minor={totals.cost_mad_minor ?? 0} currency="MAD" />
          </dd>
        </div>
      )}
      {withCost && typeof totals.margin_minor === 'number' && (
        <div className="bookings-totals__row">
          <dt>{t('bookings.line.margin')}</dt>
          <dd>
            <Money minor={totals.margin_minor} currency="MAD" tone={totals.margin_minor < 0 ? 'danger' : 'default'} />
          </dd>
        </div>
      )}
    </dl>
  );
}
