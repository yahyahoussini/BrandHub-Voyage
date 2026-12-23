// /leads/:id: one prospect — what was asked, who follows it, everything said so far, and the way to a customer file and a booking.
import { useId, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import type { LeadStatus } from '@voyage/shared';
import {
  Alert,
  ApiError,
  AppLink,
  Button,
  Card,
  DateText,
  DescriptionList,
  EmptyState,
  Field,
  FormGrid,
  Icon,
  Input,
  Menu,
  Modal,
  Money,
  PageHeader,
  QueryState,
  Segmented,
  Select,
  Textarea,
  enumKey,
  newIdempotencyKey,
  useConfirm,
  useErrorText,
  useToast,
  type IconName,
  type MenuItem,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import type { DuplicateCandidate, Person } from './data';
import { toInstant } from './format';
import { LeadForm } from './LeadForm';
import { BookingPicker, DateTimeField, LeadStatusPill, NextAction } from './leadParts';
import {
  ACTIVITY_KINDS,
  LEAD_TRANSITIONS,
  OPEN_LEAD_STATUSES,
  useAddActivity,
  useConvertLead,
  useLead,
  useLeadStatus,
  useUpdateLead,
  type ActivityKind,
  type BookingOption,
  type ConvertInput,
  type LeadDetail,
} from './leadsData';
import { DuplicateList, Ltr, PersonNames, PersonPicker, candidatesOf } from './parts';
import './crm.css';

const ACTIVITY_ICON: Record<ActivityKind, IconName> = { call: 'phone', whatsapp: 'chat', visit: 'agency', email: 'mail', quote_sent: 'quote', note: 'note' };

export function LeadPage() {
  const { id = '' } = useParams();
  const { t } = useI18n();
  const lead = useLead(id);
  usePageTitle(lead.data?.full_name ?? t('crm.lead.title'));

  return (
    <>
      {lead.data === undefined ? <PageHeader title={t('crm.lead.title')} back={{ to: '/leads', label: t('crm.leads.title') }} /> : null}
      <QueryState query={lead}>{(loaded) => <LeadFile key={loaded.id} lead={loaded} />}</QueryState>
    </>
  );
}

type Dialog = 'edit' | 'lost' | 'convert' | 'attach' | null;

function LeadFile({ lead }: { lead: LeadDetail }) {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const { can, agency, branches } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const changeStatus = useLeadStatus(lead.id);
  const update = useUpdateLead(lead.id);
  const [dialog, setDialog] = useState<Dialog>(null);
  const mayWrite = can('crm.write');
  const open = OPEN_LEAD_STATUSES.includes(lead.status);
  const branch = branches.find((candidate) => candidate.id === lead.branch_id);

  const moveTo = (status: LeadStatus) => {
    if (status === 'lost') {
      setDialog('lost');
      return;
    }
    changeStatus.mutate({ status }, { onSuccess: () => toast.success(t('crm.lead.status_changed', { status: t(enumKey('lead_status', status)) })), onError: (error) => toast.error(error) });
  };

  const detach = async () => {
    if (!(await confirm({ title: t('crm.lead.detach_title'), message: t('crm.lead.detach_text'), confirmLabel: t('crm.lead.detach'), tone: 'danger', confirmIcon: 'remove' }))) return;
    update.mutate({ booking_id: null }, { onSuccess: () => toast.success(t('crm.lead.detached')), onError: (error) => toast.error(error) });
  };

  const moves: MenuItem[] = LEAD_TRANSITIONS[lead.status].map((status) => ({
    id: `status-${status}`,
    label: lead.status === 'lost' ? t('crm.lead.reopen') : t(`crm.lead.move.${status}`),
    icon: status === 'lost' ? 'thumbs-down' : status === 'quoted' ? 'quote' : 'phone',
    tone: status === 'lost' ? 'danger' : 'default',
    onSelect: () => moveTo(status),
  }));

  // One main action, the next step towards a booking: a customer file first, then the booking itself.
  const mainAction =
    open && !lead.person_id && mayWrite ? (
      <Button variant="primary" icon="user-add" onClick={() => setDialog('convert')}>
        {t('crm.lead.convert')}
      </Button>
    ) : lead.ready_for_booking && can('bookings.write') ? (
      <Button variant="primary" icon="booking" to={`/bookings/new?lead_id=${lead.id}&person_id=${lead.person_id}`}>
        {t('crm.customer.new_booking')}
      </Button>
    ) : null;

  return (
    <>
      <PageHeader
        title={lead.full_name}
        subtitle={tripTitle(lead) || (lead.interest_kind ? t(`crm.interest.${lead.interest_kind}`) : undefined)}
        meta={<LeadStatusPill status={lead.status} />}
        back={{ to: '/leads', label: t('crm.leads.title') }}
        actions={
          <>
            {mayWrite ? (
              <Menu
                label={t('common.actions')}
                items={[
                  { id: 'edit', label: t('common.edit'), icon: 'edit', onSelect: () => setDialog('edit') },
                  { id: 'attach', label: t('crm.lead.attach'), icon: 'attach', onSelect: () => setDialog('attach'), hidden: !open || !can('bookings.read') },
                  ...(moves.length > 0 ? [{ type: 'separator' } as const, { type: 'heading', label: t('crm.lead.change_status') } as const, ...moves] : []),
                ]}
              />
            ) : null}
            {mainAction}
          </>
        }
      />

      {lead.status === 'lost' ? (
        <Alert tone="danger" title={t('crm.lead.lost_title')}>
          {lead.lost_reason ?? t('crm.lead.no_reason')}
        </Alert>
      ) : null}

      <Card title={t('crm.lead.section.request')}>
        <DescriptionList
          columns={3}
          items={[
            { label: t('common.phone'), value: lead.phone ? <AppLink to={`tel:${lead.phone}`}><Ltr>{lead.phone}</Ltr></AppLink> : null },
            { label: t('crm.lead.interest_kind'), value: lead.interest_kind ? t(`crm.interest.${lead.interest_kind}`) : null },
            {
              label: t('crm.lead.departure'),
              value: lead.departure_id ? (
                <span className="crm-cell-stack">
                  {can('departures.read') ? <AppLink to={`/departures/${lead.departure_id}`}>{tripTitle(lead)}</AppLink> : <span>{tripTitle(lead)}</span>}
                  <span className="bv-muted crm-inline">
                    <Ltr>{lead.departure_code}</Ltr>
                    {lead.departure_departs_on ? <DateText value={lead.departure_departs_on} format="short" /> : null}
                  </span>
                </span>
              ) : null,
            },
            { label: t('crm.lead.pax_count'), value: lead.pax_count },
            { label: t('crm.lead.budget'), value: lead.budget_minor !== null ? <Money minor={lead.budget_minor} currency={agency.default_currency} /> : null },
            { label: t('crm.field.source'), value: t(enumKey('lead_source', lead.source)) },
            { label: t('crm.lead.assigned_to'), value: lead.assigned_to_name },
            { label: t('crm.lead.next_action'), value: lead.next_action_at ? <NextAction lead={lead} /> : null },
            { label: t('common.branch'), value: branch?.name, hidden: branches.length < 2 },
            { label: t('common.created_at'), value: <DateText value={lead.created_at} format="datetime" /> },
            { label: t('crm.lead.interest_detail'), value: lead.interest_detail ? <span className="crm-prewrap">{lead.interest_detail}</span> : null, wide: true, hidden: !lead.interest_detail },
            { label: t('common.notes'), value: lead.notes ? <span className="crm-prewrap">{lead.notes}</span> : null, wide: true, hidden: !lead.notes },
          ]}
        />
      </Card>

      <Card title={t('crm.lead.section.outcome')}>
        <DescriptionList
          columns={2}
          items={[
            {
              label: t('crm.lead.customer_file'),
              value: lead.person ? (
                <AppLink to={`/customers/${lead.person.id}`}>
                  <PersonNames person={lead.person} />
                </AppLink>
              ) : (
                <span className="bv-muted">{t('crm.lead.no_customer_file')}</span>
              ),
            },
            {
              label: t('crm.history.booking'),
              value: lead.booking_id ? (
                <span className="crm-inline">
                  {can('bookings.read') ? (
                    <AppLink to={`/bookings/${lead.booking_id}`}>
                      <Ltr>{lead.booking_ref}</Ltr>
                    </AppLink>
                  ) : (
                    <Ltr>{lead.booking_ref}</Ltr>
                  )}
                  {mayWrite && lead.status === 'won' ? (
                    <Button size="sm" variant="ghost" icon="remove" loading={update.isPending} onClick={() => void detach()}>
                      {t('crm.lead.detach')}
                    </Button>
                  ) : null}
                </span>
              ) : (
                <span className="bv-muted">{t('crm.lead.no_booking')}</span>
              ),
            },
          ]}
        />
      </Card>

      <Card title={t('crm.lead.section.activities')} subtitle={t('crm.lead.activities_hint')}>
        <div className="bv-stack">
          {mayWrite ? <ActivityForm lead={lead} /> : null}
          {lead.activities.length === 0 ? (
            <EmptyState compact icon="history" title={t('crm.lead.no_activity')} />
          ) : (
            <ol className="crm-timeline" aria-label={t('crm.lead.section.activities')}>
              {lead.activities.map((activity) => (
                <li key={activity.id} className="crm-timeline__item">
                  <span className="crm-timeline__icon">
                    <Icon name={ACTIVITY_ICON[activity.kind]} size={18} />
                  </span>
                  <div>
                    <div className="crm-timeline__head">
                      <span className="crm-timeline__kind">{t(`crm.activity.${activity.kind}`)}</span>
                      <span className="crm-timeline__meta">
                        <DateText value={activity.at} format="datetime" />
                        {activity.user_name ? ` · ${activity.user_name}` : ''}
                      </span>
                    </div>
                    {activity.body ? <p className="crm-timeline__body">{activity.body}</p> : null}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </Card>

      {dialog === 'edit' ? <LeadForm lead={lead} onClose={() => setDialog(null)} onSaved={() => setDialog(null)} /> : null}
      {dialog === 'lost' ? <LostDialog lead={lead} onClose={() => setDialog(null)} /> : null}
      {dialog === 'convert' ? <ConvertDialog lead={lead} onClose={() => setDialog(null)} /> : null}
      {dialog === 'attach' ? <AttachDialog lead={lead} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

/** What was just said or done with the prospect, and when to come back to them. */
function ActivityForm({ lead }: { lead: LeadDetail }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useErrorText();
  const add = useAddActivity(lead.id);
  // A new key after each activity recorded: the form is used again and again.
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [kind, setKind] = useState<ActivityKind>('call');
  const [body, setBody] = useState('');
  const [nextDay, setNextDay] = useState('');
  const [nextTime, setNextTime] = useState('');
  const [bodyError, setBodyError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setFailure(null);
    if (kind === 'note' && body.trim() === '') {
      setBodyError(t('crm.activity.error.note_text'));
      return;
    }
    const next = toInstant(nextDay, nextTime);
    add.mutate(
      { input: { kind, body: body.trim() === '' ? null : body.trim(), ...(next ? { next_action_at: next } : {}) }, idempotencyKey },
      {
        onSuccess: () => {
          toast.success(t('crm.activity.added'));
          setIdempotencyKey(newIdempotencyKey());
          setBody('');
          setNextDay('');
          setNextTime('');
        },
        onError: (error) => setFailure(say(error)),
      },
    );
  };

  return (
    <form className="bv-stack" onSubmit={submit} noValidate>
      {failure ? <Alert tone="danger">{failure}</Alert> : null}
      <FormGrid columns={2}>
        <Field label={t('crm.activity.kind')}>
          <Select<ActivityKind> value={kind} onChange={(next) => next !== '' && setKind(next)} options={ACTIVITY_KINDS.map((value) => ({ value, label: t(`crm.activity.${value}`) }))} />
        </Field>
        <Field label={t('crm.activity.next_action')} hint={t('crm.activity.next_action_hint')} group>
          <DateTimeField
            day={nextDay}
            time={nextTime}
            labels={{ day: t('crm.lead.next_action_day'), time: t('crm.lead.next_action_time') }}
            onChange={(day, time) => {
              setNextDay(day);
              setNextTime(day === '' ? '' : time);
            }}
          />
        </Field>
        <Field label={t('crm.activity.body')} error={bodyError ?? undefined} required={kind === 'note'} span="full">
          <Textarea
            value={body}
            maxLength={2000}
            rows={2}
            onValueChange={(value) => {
              setBody(value);
              setBodyError(null);
            }}
          />
        </Field>
      </FormGrid>
      <div>
        <Button type="submit" icon="add" loading={add.isPending}>
          {t('crm.activity.add')}
        </Button>
      </div>
    </form>
  );
}

function LostDialog({ lead, onClose }: { lead: LeadDetail; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useErrorText();
  const formId = useId();
  const changeStatus = useLeadStatus(lead.id);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (reason.trim() === '') {
      setError(t('error.lost_reason_required'));
      return;
    }
    changeStatus.mutate(
      { status: 'lost', lost_reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(t('crm.lead.marked_lost'));
          onClose();
        },
        onError: (problem) => setError(say(problem)),
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      dismissable={!changeStatus.isPending}
      title={t('crm.lead.lost_dialog_title', { name: lead.full_name })}
      description={t('crm.lead.lost_dialog_text')}
      footer={
        <>
          <Button onClick={onClose} disabled={changeStatus.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="danger" icon="thumbs-down" loading={changeStatus.isPending}>
            {t('crm.lead.move.lost')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate>
        <Field label={t('crm.lead.lost_reason')} error={error ?? undefined} hint={t('crm.lead.lost_reason_hint')} required>
          <Textarea
            data-autofocus
            value={reason}
            maxLength={500}
            rows={3}
            onValueChange={(value) => {
              setReason(value);
              setError(null);
            }}
          />
        </Field>
      </form>
    </Modal>
  );
}

/** "Fatima Zahra El Amrani" → first name "Fatima", last name the rest, as the server would split it. */
function splitName(fullName: string): { first: string; last: string } {
  const words = fullName.trim().split(/\s+/);
  return { first: words[0] ?? '', last: words.slice(1).join(' ') };
}

/** Gives the prospect a customer file: a new one from their name, or one that already exists. */
function ConvertDialog({ lead, onClose }: { lead: LeadDetail; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useErrorText();
  const formId = useId();
  const convert = useConvertLead(lead.id);
  const split = splitName(lead.full_name);
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [firstName, setFirstName] = useState(split.first);
  const [lastName, setLastName] = useState(split.last);
  const [existing, setExisting] = useState<Person | null>(null);
  const [errors, setErrors] = useState<{ first?: string; last?: string; existing?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [lookalikes, setLookalikes] = useState<DuplicateCandidate[] | null>(null);

  const send = (input: ConvertInput) => {
    setFailure(null);
    convert.mutate(input, {
      onSuccess: ({ person_created }) => {
        toast.success(t(person_created ? 'crm.lead.converted_new' : 'crm.lead.converted_linked'));
        onClose();
      },
      onError: (error) => {
        if (error instanceof ApiError && error.code === 'possible_duplicate') setLookalikes(candidatesOf(error.details));
        else {
          setLookalikes(null);
          setFailure(say(error));
        }
      },
    });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (mode === 'existing') {
      if (!existing) {
        setErrors({ existing: t('common.field.required') });
        return;
      }
      send({ person_id: existing.id });
      return;
    }
    const found: { first?: string; last?: string } = {};
    if (firstName.trim() === '') found.first = t('common.field.required');
    if (lastName.trim() === '') found.last = t('common.field.required');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    send({ person: { first_name: firstName.trim(), last_name: lastName.trim() } });
  };

  // A look-alike holding the same CIN cannot be overridden; the lead carries no CIN, but the server decides.
  const blocked = (lookalikes ?? []).some((candidate) => candidate.reasons.includes('cin'));

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      dismissable={!convert.isPending}
      title={lookalikes ? t('crm.duplicate.title') : t('crm.lead.convert_title', { name: lead.full_name })}
      description={lookalikes ? t('crm.lead.convert_duplicates') : t('crm.lead.convert_text')}
      footer={
        lookalikes ? (
          <>
            <Button onClick={() => setLookalikes(null)} disabled={convert.isPending}>
              {t('common.back')}
            </Button>
            {blocked ? null : (
              <Button variant="primary" icon="user-add" loading={convert.isPending} onClick={() => send({ person: { first_name: firstName.trim(), last_name: lastName.trim() }, force: true })}>
                {t('crm.duplicate.force')}
              </Button>
            )}
          </>
        ) : (
          <>
            <Button onClick={onClose} disabled={convert.isPending}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form={formId} variant="primary" icon="user-check" loading={convert.isPending}>
              {t('crm.lead.convert')}
            </Button>
          </>
        )
      }
    >
      {lookalikes ? (
        <div className="bv-stack">
          {failure ? <Alert tone="danger">{failure}</Alert> : null}
          <DuplicateList
            candidates={lookalikes}
            action={(candidate) => (
              <Button size="sm" icon="user-check" disabled={convert.isPending} onClick={() => send({ person_id: candidate.id })}>
                {t('crm.lead.same_person')}
              </Button>
            )}
          />
        </div>
      ) : (
        <form id={formId} className="crm-choice" onSubmit={submit} noValidate>
          {failure ? <Alert tone="danger">{failure}</Alert> : null}
          <Segmented<'new' | 'existing'>
            aria-label={t('crm.lead.convert_mode')}
            block
            value={mode}
            onChange={(next) => {
              setMode(next);
              setErrors({});
            }}
            options={[
              { value: 'new', label: t('crm.lead.convert_new'), icon: 'user-add' },
              { value: 'existing', label: t('crm.lead.convert_existing'), icon: 'search' },
            ]}
          />
          {mode === 'new' ? (
            <FormGrid columns={2}>
              <Field label={t('crm.field.first_name')} error={errors.first} required>
                <Input
                  data-autofocus
                  value={firstName}
                  maxLength={100}
                  onValueChange={(value) => {
                    setFirstName(value);
                    setErrors((before) => ({ ...before, first: undefined }));
                  }}
                />
              </Field>
              <Field label={t('crm.field.last_name')} error={errors.last} hint={t('crm.lead.convert_name_hint')} required>
                <Input
                  value={lastName}
                  maxLength={100}
                  onValueChange={(value) => {
                    setLastName(value);
                    setErrors((before) => ({ ...before, last: undefined }));
                  }}
                />
              </Field>
            </FormGrid>
          ) : (
            <Field label={t('crm.lead.customer_file')} error={errors.existing} required>
              <PersonPicker
                autoFocus
                value={existing}
                onChange={(person) => {
                  setExisting(person);
                  setErrors({});
                }}
              />
            </Field>
          )}
        </form>
      )}
    </Modal>
  );
}

/** Attaching its booking is what wins a lead. */
function AttachDialog({ lead, onClose }: { lead: LeadDetail; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useErrorText();
  const formId = useId();
  const update = useUpdateLead(lead.id);
  const [booking, setBooking] = useState<BookingOption | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!booking) {
      setError(t('common.field.required'));
      return;
    }
    update.mutate(
      { booking_id: booking.id },
      {
        onSuccess: () => {
          toast.success(t('crm.lead.attached'));
          onClose();
        },
        onError: (problem) => setError(say(problem)),
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!update.isPending}
      title={t('crm.lead.attach_title')}
      description={t('crm.lead.attach_text')}
      footer={
        <>
          <Button onClick={onClose} disabled={update.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" icon="attach" loading={update.isPending}>
            {t('crm.lead.attach')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate>
        <Field label={t('crm.history.booking')} error={error ?? undefined} required>
          <BookingPicker
            value={booking}
            onChange={(next) => {
              setBooking(next);
              setError(null);
            }}
          />
        </Field>
      </form>
    </Modal>
  );
}
