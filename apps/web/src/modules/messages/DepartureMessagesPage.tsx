// /messages/whatsapp/departure/:departureId — the same message for every traveller of a departure (or, for a balance,
// every file): one prepared text per person, opened one by one in WhatsApp. Each opening is noted on its row, so the
// agent sees who is left. Nothing is sent from here.
import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { LOCALES, type Locale, type WhatsappMessageKind } from '@voyage/shared';
import {
  Alert,
  AppLink,
  Button,
  Card,
  Checkbox,
  DateText,
  EmptyState,
  Field,
  FormGrid,
  PageHeader,
  QueryState,
  Segmented,
  Select,
  StatusPill,
  Table,
  enumKey,
  isApiError,
  useDebounced,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import { useDepartureMessages, type DepartureMessages, type Meeting, type Prepared } from './data';
import { Ltr, MeetingFields, MessageText, OpenWhatsapp, cleanMeeting, isKind, isLocale, lastOpenedText, missingNames, useAllowedKinds } from './parts';
import './messages.css';

export function DepartureMessagesPage() {
  const { departureId } = useParams();
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const { can } = useAuth();
  const kinds = useAllowedKinds();
  const [params, setParams] = useSearchParams();

  const asked = params.get('kind');
  const kind: WhatsappMessageKind = isKind(asked) && kinds.includes(asked) ? asked : (kinds[0] ?? 'programme');
  const askedLocale = params.get('locale');
  const [locale, setLocale] = useState<Locale | undefined>(isLocale(askedLocale) ? askedLocale : undefined);
  const [meeting, setMeeting] = useState<Meeting>({});
  const settledMeeting = useDebounced(meeting, 400);
  const [onlyConcerned, setOnlyConcerned] = useState(true);

  const list = useDepartureMessages(departureId, { kind, locale, ...(kind === 'meeting_invitation' ? cleanMeeting(settledMeeting) : {}) });
  usePageTitle(list.data ? t('messages.departure.title_of', { title: tripTitle(list.data.departure) }) : t('messages.departure.title'));

  const back = can('departures.read') && departureId ? { to: `/departures/${departureId}`, label: t('messages.departure.back') } : undefined;

  return (
    <QueryState
      query={list}
      renderError={(error, retry) => (
        <>
          <PageHeader title={t('messages.departure.title')} back={back} />
          {isApiError(error) && error.status === 404 ? (
            <EmptyState
              icon="search"
              title={t('messages.departure.not_found')}
              description={t('messages.departure.not_found_hint')}
              action={can('departures.read') ? <Button to="/departures">{t('messages.departure.to_departures')}</Button> : undefined}
            />
          ) : (
            <Alert tone="danger" actions={<Button onClick={retry}>{t('common.retry')}</Button>}>
              {t('messages.load_failed')}
            </Alert>
          )}
        </>
      )}
    >
      {(data) => (
        <div className="messages-page">
          <PageHeader
            title={t('messages.departure.title_of', { title: tripTitle(data.departure) })}
            subtitle={
              <>
                <Ltr>{data.departure.code}</Ltr> · <DateText value={data.departure.departs_on} /> → <DateText value={data.departure.returns_on} />
              </>
            }
            back={back}
          />

          <Card>
            <FormGrid columns={3}>
              <Field label={t('messages.field.kind')}>
                <Select
                  value={kind}
                  onChange={(value) => {
                    if (value === '') return;
                    const next = new URLSearchParams(params);
                    next.set('kind', value);
                    setParams(next, { replace: true });
                  }}
                  options={kinds.map((value) => ({ value, label: t(enumKey('whatsapp_message_kind', value)) }))}
                />
              </Field>
              <Field label={t('messages.field.locale')} group>
                <Segmented
                  value={data.locale}
                  onChange={setLocale}
                  options={LOCALES.map((value) => ({ value, label: t(enumKey('locale', value)) }))}
                />
              </Field>
              <Field label={t('messages.departure.only_concerned')} group hideLabel>
                <Checkbox checked={onlyConcerned} onChange={setOnlyConcerned} label={t('messages.departure.only_concerned')} />
              </Field>
              {kind === 'meeting_invitation' ? <MeetingFields value={meeting} onChange={setMeeting} /> : null}
            </FormGrid>
          </Card>

          <Rows data={data} onlyConcerned={onlyConcerned} />
        </div>
      )}
    </QueryState>
  );
}

function Rows({ data, onlyConcerned }: { data: DepartureMessages; onlyConcerned: boolean }) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const rows = onlyConcerned ? data.rows.filter((row) => row.applies) : data.rows;
  const perFile = data.kind === 'balance_due';

  const columns: Column<Prepared>[] = [
    {
      key: 'name',
      header: perFile ? t('messages.col.customer') : t('messages.col.traveller'),
      primary: true,
      render: (row) => (
        <span className="messages-stack">
          {can('crm.read') ? <AppLink to={`/customers/${row.person_id}`}>{row.name}</AppLink> : <span>{row.name}</span>}
          <span className="bv-muted">{can('bookings.read') ? <AppLink to={`/bookings/${row.booking_id}`}>{row.booking_ref}</AppLink> : <Ltr>{row.booking_ref}</Ltr>}</span>
        </span>
      ),
    },
    {
      key: 'number',
      header: t('messages.col.number'),
      render: (row) =>
        row.recipient ? (
          <span className="messages-stack">
            <Ltr>{row.recipient.number}</Ltr>
            {!row.recipient.own ? <span className="bv-muted">{t('messages.recipient.via_customer_short', { name: row.recipient.name })}</span> : null}
          </span>
        ) : (
          <StatusPill tone="warn">{t('messages.no_number.short')}</StatusPill>
        ),
    },
    {
      key: 'text',
      header: t('messages.col.text'),
      hideOnNarrow: true,
      render: (row) =>
        row.applies ? (
          <span className="messages-stack">
            <MessageText body={row.body} locale={data.locale} clamp />
            {row.missing.length > 0 ? <span className="messages-warn">{t('messages.missing.short', { names: missingNames(row.missing, t) })}</span> : null}
          </span>
        ) : (
          <span className="bv-muted">{t(`messages.reason.short.${row.reason}`)}</span>
        ),
    },
    {
      key: 'state',
      header: t('messages.col.state'),
      render: (row) =>
        !row.applies ? (
          <span className="bv-muted">—</span>
        ) : row.last_opened ? (
          <StatusPill tone="ok">{lastOpenedText(row.last_opened, t, lang)}</StatusPill>
        ) : (
          <StatusPill tone="neutral">{t('messages.never_opened')}</StatusPill>
        ),
    },
    {
      key: 'open',
      header: t('common.actions'),
      hideLabelOnNarrow: true,
      render: (row) =>
        row.applies ? (
          <span className="messages-row-actions">
            <OpenWhatsapp kind={data.kind} locale={data.locale} subject={row} recipient={row.recipient} body={row.body} again={row.last_opened !== null} size="sm" variant="secondary" named />
            <Button
              size="sm"
              variant="ghost"
              icon="edit"
              to={`/messages/whatsapp/person/${row.person_id}?kind=${data.kind}&booking_id=${row.booking_id}&locale=${data.locale}`}
              aria-label={t('messages.row.correct_for', { name: row.name })}
            >
              {t('messages.row.correct')}
            </Button>
          </span>
        ) : null,
    },
  ];

  return (
    <Card
      title={t(enumKey('whatsapp_message_kind', data.kind))}
      subtitle={perFile ? t('messages.departure.hint_balance') : t('messages.departure.hint')}
      padding="none"
      footer={<span className="bv-muted">{t('messages.opened_note')}</span>}
    >
      <p className="messages-counts" role="status">
        <span>{t('messages.counts.concerned', { count: data.counts.concerned, total: data.counts.total })}</span>
        <span>{t('messages.counts.opened', { count: data.counts.opened })}</span>
        {data.counts.without_number > 0 ? <span className="messages-warn">{t('messages.counts.without_number', { count: data.counts.without_number })}</span> : null}
      </p>
      <Table
        columns={columns}
        rows={rows}
        rowKey={(row) => `${row.booking_id}:${row.person_id}`}
        caption={t('messages.departure.title')}
        empty={<EmptyState compact icon="chat" title={data.rows.length === 0 ? t('messages.departure.empty') : t('messages.departure.empty_concerned')} />}
      />
    </Card>
  );
}
