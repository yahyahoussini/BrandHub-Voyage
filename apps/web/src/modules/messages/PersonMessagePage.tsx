// /messages/whatsapp/person/:personId — one prepared WhatsApp message for one person: which message, in which
// language, about which file; the text, which the agent may correct; the control that opens WhatsApp with it; and
// what was already opened for this person. Nothing is sent from here: the agent presses Send in WhatsApp.
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { LOCALES, type Locale, type WhatsappMessageKind } from '@voyage/shared';
import {
  Alert,
  AppLink,
  Button,
  Card,
  DateText,
  EmptyState,
  Field,
  FormGrid,
  PageHeader,
  QueryState,
  Segmented,
  Select,
  Table,
  Textarea,
  enumKey,
  isApiError,
  useDebounced,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import { usePersonMessage, usePersonMessages, type HistoryRow, type Meeting, type PersonMessage, type Prepared } from './data';
import { Ltr, MeetingFields, MessageText, OpenWhatsapp, bodyProblem, cleanMeeting, isKind, isLocale, lastOpenedText, missingNames, useAllowedKinds } from './parts';
import './messages.css';

export function PersonMessagePage() {
  const { personId } = useParams();
  const { t } = useI18n();
  const { can } = useAuth();
  const kinds = useAllowedKinds();
  const [params, setParams] = useSearchParams();

  // The address says which message and which file, so a link from a file or a visa page lands on the right one.
  const asked = params.get('kind');
  const kind: WhatsappMessageKind = isKind(asked) && kinds.includes(asked) ? asked : (kinds[0] ?? 'programme');
  const bookingId = params.get('booking_id') ?? undefined;
  const askedLocale = params.get('locale');
  const [locale, setLocale] = useState<Locale | undefined>(isLocale(askedLocale) ? askedLocale : undefined);
  const [meeting, setMeeting] = useState<Meeting>({});
  const settledMeeting = useDebounced(meeting, 400);

  const setParam = (name: string, value: string | undefined) => {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next, { replace: true });
  };

  const prepared = usePersonMessage(personId, { kind, locale, booking_id: bookingId, ...(kind === 'meeting_invitation' ? cleanMeeting(settledMeeting) : {}) });
  const title = prepared.data ? t('messages.person.title_of', { name: `${prepared.data.person.first_name} ${prepared.data.person.last_name}` }) : t('messages.person.title');
  usePageTitle(title);

  const back = can('crm.read') && personId ? { to: `/customers/${personId}`, label: t('messages.person.back') } : undefined;

  return (
    <QueryState
      query={prepared}
      renderError={(error, retry) => (
        <>
          <PageHeader title={t('messages.person.title')} back={back} />
          {isApiError(error) && error.status === 404 ? (
            <EmptyState
              icon="search"
              title={t('messages.person.not_found')}
              description={t('messages.person.not_found_hint')}
              action={can('crm.read') ? <Button to="/customers">{t('messages.person.to_customers')}</Button> : undefined}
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
          <PageHeader title={title} subtitle={t('messages.person.subtitle')} back={back} />

          <Card>
            <FormGrid columns={3}>
              <Field label={t('messages.field.kind')}>
                <Select
                  value={kind}
                  onChange={(value) => {
                    if (value !== '') setParam('kind', value);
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
              {data.choices.length > 1 ? (
                <Field label={t('messages.field.file')}>
                  <Select
                    value={data.message?.booking_id ?? ''}
                    onChange={(value) => {
                      if (value !== '') setParam('booking_id', value);
                    }}
                    options={data.choices.map((choice) => ({ value: choice.booking_id, label: choice.trip_label ? `${choice.booking_ref} · ${choice.trip_label}` : choice.booking_ref }))}
                  />
                </Field>
              ) : null}
              {kind === 'meeting_invitation' ? <MeetingFields value={meeting} onChange={setMeeting} /> : null}
            </FormGrid>
          </Card>

          {data.message === null ? (
            <Alert tone="info" title={t('messages.no_file.title')}>
              {t('messages.no_file.text')}
            </Alert>
          ) : (
            <MessageCard key={`${data.kind}:${data.locale}:${data.message.booking_id}`} data={data} message={data.message} personId={data.person.id} />
          )}

          {can('crm.read') ? <History personId={data.person.id} /> : null}
        </div>
      )}
    </QueryState>
  );
}

/** The prepared text and what the agent can do with it. */
function MessageCard({ data, message, personId }: { data: PersonMessage; message: Prepared; personId: string }) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const [draft, setDraft] = useState(message.body);
  // A new day for the meeting, a paper received meanwhile: the prepared text changed, the agent's correction no longer fits it.
  useEffect(() => setDraft(message.body), [message.body]);

  const problem = bodyProblem(draft, t);
  const edited = draft !== message.body;

  return (
    <Card
      title={t(enumKey('whatsapp_message_kind', data.kind))}
      subtitle={
        <>
          {can('bookings.read') ? (
            <AppLink to={`/bookings/${message.booking_id}`}>
              <Ltr>{message.booking_ref}</Ltr>
            </AppLink>
          ) : (
            <Ltr>{message.booking_ref}</Ltr>
          )}
          {message.trip_label ? <> · {message.trip_label}</> : null}
          {message.departs_on ? (
            <>
              {' · '}
              <DateText value={message.departs_on} />
            </>
          ) : null}
        </>
      }
    >
      {!message.applies ? (
        <Alert tone="info">{t(`messages.reason.${message.reason}`)}</Alert>
      ) : (
        <div className="messages-card">
          {message.recipient === null ? (
            <Alert
              tone="warn"
              title={t('messages.no_number.title')}
              actions={can('crm.write') ? <Button to={`/customers/${personId}/edit`}>{t('messages.no_number.fix')}</Button> : undefined}
            >
              {t('messages.no_number.text')}
            </Alert>
          ) : (
            <p className="messages-recipient">
              <span className="bv-muted">{t('messages.recipient.label')}</span> <strong>{message.recipient.name}</strong> <Ltr>{message.recipient.number}</Ltr>
              {!message.recipient.own ? <span className="messages-recipient__note">{t('messages.recipient.via_customer', { name: message.recipient.name })}</span> : null}
            </p>
          )}

          {message.missing.length > 0 ? (
            <Alert tone="warn" title={t('messages.missing.title')}>
              {t('messages.missing.text', { names: missingNames(message.missing, t) })}
            </Alert>
          ) : null}

          <Field label={t('messages.field.text')} hint={t('messages.field.text_hint')} error={problem ?? undefined}>
            <Textarea value={draft} onValueChange={setDraft} rows={8} dir={data.locale === 'ar' ? 'rtl' : 'ltr'} lang={data.locale} invalid={problem !== null} />
          </Field>

          <div className="messages-actions">
            <OpenWhatsapp kind={data.kind} locale={data.locale} subject={message} recipient={message.recipient} body={draft} again={message.last_opened !== null} />
            {edited ? (
              <Button variant="ghost" onClick={() => setDraft(message.body)}>
                {t('messages.text.reset')}
              </Button>
            ) : null}
          </div>
          <p className="bv-muted messages-state">
            {message.last_opened ? lastOpenedText(message.last_opened, t, lang) : t('messages.never_opened')}
            {' · '}
            {t('messages.opened_note')}
          </p>
        </div>
      )}
    </Card>
  );
}

/** What was already opened for this person, newest first. */
function History({ personId }: { personId: string }) {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const history = usePersonMessages(personId, true);

  const columns: Column<HistoryRow>[] = [
    { key: 'created_at', header: t('common.date'), primary: true, render: (row) => <DateText value={row.created_at} format="datetime" /> },
    { key: 'kind', header: t('messages.col.kind'), render: (row) => (isKind(row.kind) ? t(enumKey('whatsapp_message_kind', row.kind)) : row.kind) },
    {
      key: 'trip',
      header: t('messages.col.trip'),
      hideOnNarrow: true,
      render: (row) => (
        <span className="messages-stack">
          {row.booking_ref ? <Ltr>{row.booking_ref}</Ltr> : null}
          {row.departure_title ? <span className="bv-muted">{tripTitle(row)}</span> : null}
        </span>
      ),
    },
    { key: 'to', header: t('messages.col.to'), hideOnNarrow: true, render: (row) => <Ltr>{`+${row.to_address}`}</Ltr> },
    { key: 'by', header: t('messages.col.by'), hideOnNarrow: true, render: (row) => row.user_name ?? '—' },
    {
      key: 'text',
      header: t('messages.col.text'),
      render: (row) => (
        <details className="messages-details">
          <summary>{t('messages.history.show_text')}</summary>
          <MessageText body={row.body} locale={row.locale ?? 'fr'} />
        </details>
      ),
    },
  ];

  return (
    <Card title={t('messages.history.title')} subtitle={t('messages.history.subtitle')} padding="none">
      <QueryState
        query={history}
        renderError={(_error, retry) => (
          <Alert tone="danger" actions={<Button onClick={retry}>{t('common.retry')}</Button>}>
            {t('messages.history.load_failed')}
          </Alert>
        )}
      >
        {({ rows }) => <Table columns={columns} rows={rows} rowKey={(row) => row.id} caption={t('messages.history.title')} empty={<EmptyState compact icon="chat" title={t('messages.history.empty')} />} />}
      </QueryState>
    </Card>
  );
}
