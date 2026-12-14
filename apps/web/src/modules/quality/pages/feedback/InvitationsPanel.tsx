// The invitations tab of /quality/feedback: every review link the agency created, and the two ways to create more
// (one traveller of a file, or every file of a departure). A link is shown once, in the dialog that follows its
// creation, with the message prepared for it: the agent copies both and sends them by hand. Nothing is sent from here.
import { useState, type FormEvent } from 'react';
import { Alert, Button, Card, Checkbox, DateText, EmptyState, Field, Modal, Pagination, QueryState, SearchInput, Segmented, Select, StatusPill, Table, useToast, type Column, type Tone } from '@voyage/ui';
import { ApiError, newIdempotencyKey } from '../../../../core/api';
import { useAuth } from '../../../../core/auth';
import { useI18n } from '../../../../core/i18n';
import { useBookingTravellers, type BookingChoice, type DepartureChoice } from '../../data/common';
import {
  INVITATION_STATES,
  SENT_VIA,
  isReplay,
  useInvitations,
  useInviteDeparture,
  useInviteTraveller,
  type DepartureInvitations,
  type Invitation,
  type InvitationFilters,
  type InvitationState,
  type IssuedInvitation,
  type SentVia,
} from '../../data/invitations';
import { useSay } from '../../lib';
import { BookingPicker, DepartureFilter, DeparturePicker } from '../../parts/pickers';

const PAGE_SIZE = 25;
type StateChoice = InvitationState | 'all';
const STATE_CHOICES: readonly StateChoice[] = ['all', ...INVITATION_STATES];
const STATE_TONE: Record<InvitationState, Tone> = { sent: 'info', used: 'ok', expired: 'neutral' };

function personName(person: { first_name: string | null; last_name: string | null }): string {
  return [person.first_name, person.last_name].filter(Boolean).join(' ');
}

/** What the dialogs hand to the result dialog: the links just created, and the files a departure left out. */
interface Issued {
  items: IssuedInvitation[];
  skipped: DepartureInvitations['skipped'];
  /** The answer of a request repeated with the same key: created before, its link cannot be shown again. */
  replayed: boolean;
}

export function InvitationsPanel() {
  const { t } = useI18n();
  const { can } = useAuth();
  const [filters, setFilters] = useState<InvitationFilters>({ q: '', state: '', departure_id: '', limit: PAGE_SIZE, offset: 0 });
  const invitations = useInvitations(filters);
  const [dialog, setDialog] = useState<'one' | 'departure' | null>(null);
  const [issued, setIssued] = useState<Issued | null>(null);
  const change = (patch: Partial<InvitationFilters>) => setFilters((before) => ({ ...before, ...patch, offset: 0 }));
  const filtered = filters.q !== '' || filters.state !== '' || filters.departure_id !== '';
  const mayWrite = can('quality.write');
  // The pickers read the files and the departures: without that right there is nothing to choose from.
  const mayInviteOne = mayWrite && can('bookings.read');
  const mayInviteDeparture = mayWrite && can('departures.read');

  const columns: Column<Invitation>[] = [
    { key: 'created_at', header: t('quality.invitations.created_on'), render: (invitation) => <DateText value={invitation.created_at} /> },
    {
      key: 'traveller',
      header: t('quality.traveller'),
      primary: true,
      render: (invitation) => (
        <>
          {personName(invitation) || t('quality.invitations.unnamed')}
          <span className="quality-sub">{[invitation.booking_ref, invitation.departure_code].filter(Boolean).join(' · ')}</span>
        </>
      ),
    },
    { key: 'trip_label', header: t('quality.invitations.trip'), hideOnNarrow: true, render: (invitation) => invitation.trip_label ?? <span className="bv-muted">—</span> },
    { key: 'sent_via', header: t('quality.invitations.channel'), hideOnNarrow: true, render: (invitation) => t(`quality.sent_via.${invitation.sent_via ?? 'none'}`) },
    { key: 'state', header: t('quality.invitations.state'), render: (invitation) => <StatusPill tone={STATE_TONE[invitation.state]}>{t(`quality.invitation_state.${invitation.state}`)}</StatusPill> },
    {
      key: 'until',
      header: t('quality.invitations.valid_until'),
      hideOnNarrow: true,
      render: (invitation) =>
        invitation.used_at ? (
          <>
            <span className="quality-sub">{t('quality.invitations.answered_on')}</span>
            <DateText value={invitation.used_at} />
          </>
        ) : (
          <DateText value={invitation.expires_at} />
        ),
    },
  ];

  const actions =
    mayInviteOne || mayInviteDeparture ? (
      <div className="bv-row">
        {mayInviteOne ? (
          <Button variant="primary" icon="add" onClick={() => setDialog('one')}>
            {t('quality.invitations.invite_one')}
          </Button>
        ) : null}
        {mayInviteDeparture ? (
          <Button icon="departure" onClick={() => setDialog('departure')}>
            {t('quality.invitations.invite_departure')}
          </Button>
        ) : null}
      </div>
    ) : null;

  return (
    <div className="bv-stack">
      <Card>
        <div className="bv-stack">
          <div className="bv-row bv-row--between">
            <p className="quality-note quality-invite__intro">{t('quality.invitations.intro')}</p>
            {actions}
          </div>
          <div className="quality-filters">
            <div className="quality-filters__wide">
              <SearchInput value={filters.q} onChange={(q) => change({ q })} placeholder={t('quality.invitations.search')} aria-label={t('quality.invitations.search')} />
            </div>
            {can('departures.read') ? (
              <Field label={t('quality.departure')}>
                <DepartureFilter departureId={filters.departure_id} onChange={(departure_id) => change({ departure_id })} />
              </Field>
            ) : null}
            <div className="quality-filters__wide">
              <Field label={t('quality.invitations.state')} group>
                <Segmented<StateChoice>
                  size="sm"
                  value={filters.state === '' ? 'all' : filters.state}
                  onChange={(next) => change({ state: next === 'all' ? '' : next })}
                  options={STATE_CHOICES.map((value) => ({ value, label: t(`quality.invitation_state.${value}`) }))}
                />
              </Field>
            </div>
          </div>
        </div>
      </Card>
      <QueryState
        query={invitations}
        isEmpty={(list) => list.total === 0 && !filtered}
        empty={<EmptyState icon="feedback" title={t('quality.invitations.empty_title')} description={t('quality.invitations.empty_text')} />}
      >
        {(list) => (
          <Card
            padding="none"
            footer={
              <div className="bv-row bv-row--between">
                <p className="quality-note">{t('quality.invitations.count', { count: list.total })}</p>
                <Pagination total={list.total} limit={filters.limit} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />
              </div>
            }
          >
            <Table caption={t('quality.feedback.tab_invitations')} columns={columns} rows={list.items} rowKey={(invitation) => invitation.id} loading={invitations.isFetching} empty={t('quality.no_match')} />
          </Card>
        )}
      </QueryState>
      {dialog === 'one' ? (
        <InviteTravellerDialog
          onClose={() => setDialog(null)}
          onIssued={(result) => {
            setDialog(null);
            setIssued(result);
          }}
        />
      ) : null}
      {dialog === 'departure' ? (
        <InviteDepartureDialog
          onClose={() => setDialog(null)}
          onIssued={(result) => {
            setDialog(null);
            setIssued(result);
          }}
        />
      ) : null}
      {issued ? <IssuedDialog issued={issued} onClose={() => setIssued(null)} /> : null}
    </div>
  );
}

function ChannelField({ value, onChange }: { value: SentVia | ''; onChange: (value: SentVia | '') => void }) {
  const { t } = useI18n();
  return (
    <Field label={t('quality.invitations.channel_label')} hint={t('quality.invitations.channel_hint')}>
      <Select<SentVia> value={value} onChange={onChange} placeholder={t('quality.sent_via.none')} options={SENT_VIA.map((via) => ({ value: via, label: t(`quality.sent_via.${via}`) }))} />
    </Field>
  );
}

function InviteTravellerDialog({ onClose, onIssued }: { onClose: () => void; onIssued: (issued: Issued) => void }) {
  const { t } = useI18n();
  const say = useSay();
  const invite = useInviteTraveller();
  // One key for this opening of the form: a double press, or a retry after a lost answer, never creates two links.
  const [key] = useState(newIdempotencyKey);
  const [booking, setBooking] = useState<BookingChoice | null>(null);
  const [travellerId, setTravellerId] = useState('');
  const [via, setVia] = useState<SentVia | ''>('whatsapp');
  const [problem, setProblem] = useState('');
  const [failure, setFailure] = useState('');
  const travellers = useBookingTravellers(booking?.id ?? null);
  const choices = (travellers.data ?? []).filter((traveller) => traveller.status === 'active');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!booking) {
      setProblem(t('quality.invitations.booking_required'));
      return;
    }
    setProblem('');
    setFailure('');
    invite.mutate(
      { key, booking_id: booking.id, booking_traveller_id: travellerId === '' ? null : travellerId, sent_via: via === '' ? null : via },
      {
        onSuccess: (answer) => onIssued(isReplay(answer) ? { items: [], skipped: [], replayed: true } : { items: [answer as IssuedInvitation], skipped: [], replayed: false }),
        onError: (error) => setFailure(say(error)),
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('quality.invitations.one_title')}
      description={t('quality.invitations.one_text')}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" form="quality-invite-one" loading={invite.isPending}>
            {t('quality.invitations.create')}
          </Button>
        </>
      }
    >
      <form id="quality-invite-one" className="bv-stack" onSubmit={submit} noValidate>
        <Field label={t('quality.booking')} required error={problem || undefined}>
          <BookingPicker
            value={booking}
            invalid={problem !== ''}
            onChange={(next) => {
              setBooking(next);
              setTravellerId('');
              setProblem('');
            }}
          />
        </Field>
        {booking && choices.length > 1 ? (
          <Field label={t('quality.traveller')} hint={t('quality.invitations.traveller_hint')}>
            <Select
              value={travellerId}
              onChange={setTravellerId}
              placeholder={t('quality.invitations.traveller_default')}
              options={choices.map((traveller) => ({ value: traveller.id, label: personName(traveller.person) || t('quality.invitations.unnamed') }))}
            />
          </Field>
        ) : null}
        <ChannelField value={via} onChange={setVia} />
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}

function InviteDepartureDialog({ onClose, onIssued }: { onClose: () => void; onIssued: (issued: Issued) => void }) {
  const { t } = useI18n();
  const say = useSay();
  const invite = useInviteDeparture();
  const [key, setKey] = useState(newIdempotencyKey);
  const [departure, setDeparture] = useState<DepartureChoice | null>(null);
  const [via, setVia] = useState<SentVia | ''>('whatsapp');
  // Offered once the server said the group is not back yet: inviting before the return is a choice, not a default.
  const [early, setEarly] = useState(false);
  const [force, setForce] = useState(false);
  const [problem, setProblem] = useState('');
  const [failure, setFailure] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!departure) {
      setProblem(t('quality.invitations.departure_required'));
      return;
    }
    setProblem('');
    setFailure('');
    invite.mutate(
      { key, departureId: departure.id, sent_via: via === '' ? null : via, force: early && force },
      {
        onSuccess: (answer) => onIssued(isReplay(answer) ? { items: [], skipped: [], replayed: true } : { items: (answer as DepartureInvitations).items, skipped: (answer as DepartureInvitations).skipped, replayed: false }),
        onError: (error) => {
          if (error instanceof ApiError && error.code === 'trip_not_finished') setEarly(true);
          setFailure(say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('quality.invitations.departure_title')}
      description={t('quality.invitations.departure_text')}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" form="quality-invite-departure" loading={invite.isPending}>
            {t('quality.invitations.create_many')}
          </Button>
        </>
      }
    >
      <form id="quality-invite-departure" className="bv-stack" onSubmit={submit} noValidate>
        <Field label={t('quality.departure')} required error={problem || undefined}>
          <DeparturePicker
            value={departure}
            invalid={problem !== ''}
            onChange={(next) => {
              setDeparture(next);
              setProblem('');
              setEarly(false);
              setForce(false);
              setFailure('');
              // Another departure is another request.
              setKey(newIdempotencyKey());
            }}
          />
        </Field>
        <ChannelField value={via} onChange={setVia} />
        {failure ? <Alert tone={early ? 'warn' : 'danger'}>{failure}</Alert> : null}
        {early ? <Checkbox checked={force} onChange={setForce} label={t('quality.invitations.force')} /> : null}
      </form>
    </Modal>
  );
}

/** The links just created, each with its prepared message. Shown once: closing the dialog loses them for good. */
function IssuedDialog({ issued, onClose }: { issued: Issued; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const copy = (text: string) => {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!clipboard) {
      toast.warning(t('quality.invitations.copy_failed'));
      return;
    }
    clipboard.writeText(text).then(
      () => toast.success(t('common.copied')),
      () => toast.warning(t('quality.invitations.copy_failed')),
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      // A press outside must not lose links that cannot be shown again.
      dismissable={issued.items.length === 0}
      size="lg"
      title={t('quality.invitations.result_title')}
      footer={
        <Button variant="primary" onClick={onClose}>
          {issued.items.length > 0 ? t('quality.invitations.done') : t('common.close')}
        </Button>
      }
    >
      <div className="bv-stack">
        {issued.replayed ? <Alert tone="warn">{t('quality.invitations.replayed')}</Alert> : null}
        {!issued.replayed && issued.items.length === 0 ? <Alert tone="info">{t('quality.invitations.result_none')}</Alert> : null}
        {issued.items.length > 0 ? (
          <>
            <Alert tone="warn" title={t('quality.invitations.result_count', { count: issued.items.length })}>
              {t('quality.invitations.result_once')}
            </Alert>
            <ul className="quality-invite__list">
              {issued.items.map((invitation) => {
                const name = personName(invitation) || t('quality.invitations.unnamed');
                const link = `${origin}${invitation.link_path}`;
                const message = invitation.message.body.replaceAll('{link}', link);
                return (
                  <li key={invitation.id} className="quality-invite__item">
                    <div>
                      <strong>{name}</strong>
                      <span className="quality-sub">
                        <span dir="ltr">{invitation.booking_ref}</span>
                        {invitation.trip_label ? ` · ${invitation.trip_label}` : ''}
                      </span>
                    </div>
                    <p className="quality-note">
                      {invitation.message.to_address ? t('quality.invitations.to', { address: invitation.message.to_address }) : t('quality.invitations.no_address')}
                    </p>
                    <p className="quality-invite__link" dir="ltr">
                      {link}
                    </p>
                    <p className="quality-message">{message}</p>
                    <div className="bv-row">
                      <Button size="sm" icon="copy" aria-label={t('quality.invitations.copy_of', { action: t('quality.invitations.copy_message'), name })} onClick={() => copy(message)}>
                        {t('quality.invitations.copy_message')}
                      </Button>
                      <Button size="sm" variant="ghost" icon="copy" aria-label={t('quality.invitations.copy_of', { action: t('quality.invitations.copy_link'), name })} onClick={() => copy(link)}>
                        {t('quality.invitations.copy_link')}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}
        {issued.skipped.length > 0 ? (
          <section>
            <h3 className="quality-h3">{t('quality.invitations.skipped')}</h3>
            <ul className="quality-invite__skipped">
              {issued.skipped.map((skipped) => (
                <li key={skipped.booking_id}>
                  <span dir="ltr">{skipped.booking_ref}</span> : {t(`quality.invitation_skip.${skipped.reason}`)}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </Modal>
  );
}
