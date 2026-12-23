// One visa case in a side panel: where it stands and why, the moves the server allows from there, the traveller's
// documents, its papers (e-visa, insurance, visa centre appointments), the entry and exit of the trip, and the corrections
// of what was typed. Opened from both visa pages.
import { useState, type FormEvent } from 'react';
import type { DocumentCheckStatus, VisaStatus } from '@voyage/shared';
import {
  Alert,
  AppLink,
  Button,
  ConfirmDialog,
  DateInput,
  DateText,
  DescriptionList,
  Drawer,
  Field,
  FormGrid,
  Icon,
  Input,
  Menu,
  MoneyInput,
  QueryState,
  Section,
  StatusPill,
  Textarea,
  enumKey,
  formatDate,
  todayIso,
  useI18n,
  useToast,
  type MenuItem,
} from '@voyage/ui';
import { ApiError } from '../../core/api';
import { useAuth } from '../../core/auth';
import { useTripTitle } from '../../core/tripTitle';
import { useCheckStatus, usePatchCase, useRecordTravel, useTravellerChecklist, useVisaCase, type CasePatch, type ChecklistItem, type VisaCase } from './data';
import { MoveDialog } from './MoveDialog';
import { MOVE_ICON, STATUS_ICON, STATUS_TONE, allowedMoves, hintState, passportState, travellerName, travellerNameAr, useSay } from './lib';
import { AppointmentsSection, EvisaSection, InsuranceSection } from './Papers';
import { PassportPill, WarningList } from './parts';

export function CaseDrawer({ caseId, onClose }: { caseId: string | null; onClose: () => void }) {
  const { t } = useI18n();
  const visa = useVisaCase(caseId);
  return (
    <Drawer open={caseId !== null} onClose={onClose} title={visa.data ? travellerName(visa.data.traveller) : t('visa.case.title')} description={visa.data ? t(`visa.kind.${visa.data.kind}`) : undefined} size="lg">
      {caseId !== null ? <QueryState query={visa}>{(loaded) => <CaseBody key={loaded.id} visaCase={loaded} />}</QueryState> : null}
    </Drawer>
  );
}

function CaseBody({ visaCase: c }: { visaCase: VisaCase }) {
  const { t, lang } = useI18n();
  const tripTitle = useTripTitle();
  const { can, settings } = useAuth();
  const mayWrite = can('visa.write');
  const [move, setMove] = useState<VisaStatus | null>(null);
  const passport = passportState(c, null, settings.passport_min_validity_months);
  const nameAr = travellerNameAr(c.traveller);
  const moves = allowedMoves(c);

  return (
    <div className="bv-stack bv-stack--lg">
      <div className="bv-row">
        <StatusPill tone={STATUS_TONE[c.status]} icon={STATUS_ICON[c.status]}>
          {t(enumKey('visa_status', c.status))}
        </StatusPill>
        {!c.traveller.is_live ? <StatusPill tone="danger" icon="user-off">{t('visa.case.not_travelling')}</StatusPill> : null}
      </div>

      {c.status === 'rejected' && c.rejection_reason ? (
        <Alert tone="danger" title={c.decided_on ? t('visa.case.rejected_on', { date: formatDate(c.decided_on, lang) }) : t(enumKey('visa_status', 'rejected'))}>
          {c.rejection_reason}
        </Alert>
      ) : null}
      {c.status === 'cancelled' ? (
        <Alert tone="info" title={t(c.cancel_source === 'sync' ? 'visa.case.cancelled_by_sync' : 'visa.case.cancelled_by_user')}>
          {c.cancel_reason ?? t('visa.case.no_reason')}
        </Alert>
      ) : null}
      <WarningList warnings={c.warnings} visaCase={c} />

      <DescriptionList
        columns={2}
        items={[
          { label: t('visa.col.traveller'), value: nameAr ? `${travellerName(c.traveller)} · ${nameAr}` : travellerName(c.traveller) },
          { label: t('visa.col.file'), value: <AppLink to={`/bookings/${c.traveller.booking_id}`}><span dir="ltr">{c.traveller.booking_ref}</span></AppLink> },
          { label: t('visa.col.departure'), value: c.departure ? <AppLink to={`/visa/${c.departure.id}`}>{tripTitle(c.departure)}</AppLink> : null },
          { label: t('visa.case.travel'), value: c.travel_start ? <><DateText value={c.travel_start} /> → <DateText value={c.travel_end} /></> : null },
          { label: t('visa.field.destination_country'), value: c.destination_country ? <span dir="ltr">{c.destination_country}</span> : null },
          { label: t('visa.field.supplier'), value: c.supplier_name },
          {
            label: t('visa.col.passport'),
            value: c.traveller.passport_no ? (
              <span className="bv-stack bv-stack--sm">
                <span dir="ltr">{c.traveller.passport_no}</span>
                <PassportPill state={passport} expiresOn={c.traveller.passport_expires_on} />
              </span>
            ) : (
              <StatusPill tone="danger" icon="warning">{t('visa.passport.not_on_file')}</StatusPill>
            ),
          },
          { label: t('visa.field.application_ref'), value: c.application_ref ? <span dir="ltr">{c.application_ref}</span> : null },
          { label: t('visa.field.submitted_on'), value: c.submitted_on ? <DateText value={c.submitted_on} /> : null },
          { label: t('visa.field.visa_no'), value: c.visa_no ? <span dir="ltr">{c.visa_no}</span> : null },
          { label: t('visa.field.issued_on'), value: c.issued_on ? <DateText value={c.issued_on} /> : null },
          { label: t('visa.field.enter_by'), value: c.enter_by ? <DateText value={c.enter_by} /> : null },
          { label: t('visa.field.max_stay_days'), value: c.max_stay_days ? t('visa.days', { count: c.max_stay_days }) : null },
          { label: t('visa.field.entered_on'), value: c.entered_on ? <DateText value={c.entered_on} /> : null, hidden: c.status !== 'approved' },
          { label: t('visa.field.exited_on'), value: c.exited_on ? <DateText value={c.exited_on} /> : null, hidden: c.status !== 'approved' },
          { label: t('common.notes'), value: c.notes, wide: true },
        ]}
      />

      {mayWrite && moves.length > 0 ? (
        <Section title={t('visa.case.moves')} description={t('visa.case.moves_hint')}>
          <div className="bv-row">
            {moves.map((to) => (
              <Button key={to} icon={MOVE_ICON[to]} variant={to === 'cancelled' || to === 'rejected' ? 'danger' : 'secondary'} onClick={() => setMove(to)}>
                {t(`visa.move.verb.${to}`)}
              </Button>
            ))}
          </div>
        </Section>
      ) : null}
      {move !== null ? <MoveDialog to={move} cases={[c]} onClose={() => setMove(null)} /> : null}

      <Documents travellerId={c.booking_traveller_id} live={c.traveller.is_live} />
      <EvisaSection visaCase={c} />
      {c.kind !== 'umrah' ? <AppointmentsSection visaCase={c} /> : null}
      <InsuranceSection travellerId={c.booking_traveller_id} live={c.traveller.is_live} />
      {mayWrite && c.status === 'approved' ? <Travel visaCase={c} /> : null}
      {mayWrite ? <Corrections visaCase={c} /> : null}
    </div>
  );
}

// ── Documents of the traveller ──
const CHECK_TONE: Record<DocumentCheckStatus, 'ok' | 'warn' | 'danger' | 'info' | 'neutral'> = { missing: 'danger', received: 'warn', verified: 'ok', rejected: 'danger', waived: 'neutral' };
const CHECK_ICON = { missing: 'file-pending', received: 'document', verified: 'file-check', rejected: 'block', waived: 'check' } as const;
const CHECK_MOVES: DocumentCheckStatus[] = ['received', 'verified', 'rejected', 'waived', 'missing'];

function Documents({ travellerId, live }: { travellerId: string; live: boolean }) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const checklist = useTravellerChecklist(travellerId);
  const change = useCheckStatus();
  const [rejecting, setRejecting] = useState<ChecklistItem | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState('');
  const writes = can('visa.write');
  // Receiving, refusing or resetting a paper is also the seller's work; verifying and waiving it is the visa desk's.
  const counter = writes || (can('visa.read') && can('bookings.write'));

  const mayMove = (item: ChecklistItem, to: DocumentCheckStatus): boolean => {
    if (item.id === null || item.status === to || !live) return false;
    if (to === 'verified' || to === 'waived' || item.status === 'verified' || item.status === 'waived') return writes;
    return counter;
  };

  const apply = (item: ChecklistItem, to: DocumentCheckStatus, withNote?: string) => {
    if (item.id === null) return;
    change.mutate(
      { id: item.id, to, ...(withNote ? { note: withNote } : {}) },
      {
        onSuccess: () => {
          toast.success(t('visa.docs.changed', { label: item.requirement.label, status: t(enumKey('document_check_status', to)) }));
          setRejecting(null);
        },
        onError: (error) => toast.error(say(error)),
      },
    );
  };

  return (
    <Section title={t('visa.docs.title')}>
      <QueryState query={checklist}>
        {(list) => (
          <div className="bv-stack bv-stack--sm">
            <p className={list.completeness.complete ? 'visa-docs-summary' : 'visa-docs-summary bv-muted'}>
              <Icon name={list.completeness.complete ? 'file-check' : 'file-pending'} size={18} />{' '}
              {t('visa.docs.done', { done: list.completeness.mandatory_done, total: list.completeness.mandatory_total })}
            </p>
            {list.items.length === 0 ? <p className="bv-muted">{t('visa.docs.none')}</p> : null}
            {list.items.some((item) => item.id === null) ? <Alert tone="warn">{t('visa.docs.needs_sync')}</Alert> : null}
            <ul className="visa-checklist">
              {list.items.map((item) => {
                const label = lang === 'ar' && item.requirement.label_ar ? item.requirement.label_ar : item.requirement.label;
                const menu: MenuItem[] = CHECK_MOVES.filter((to) => mayMove(item, to)).map((to) => ({
                  id: to,
                  label: t(`visa.docs.to.${to}`),
                  icon: CHECK_ICON[to],
                  tone: to === 'rejected' ? 'danger' : 'default',
                  onSelect: () => {
                    if (to === 'rejected') {
                      setNote('');
                      setNoteError('');
                      setRejecting(item);
                    } else apply(item, to);
                  },
                }));
                return (
                  <li key={item.requirement_id} className="visa-checklist__item">
                    <span className="bv-grow">
                      <span className="visa-checklist__label">
                        {label}
                        {item.requirement.is_mandatory ? null : <span className="bv-muted"> · {t('common.optional')}</span>}
                      </span>
                      {item.note ? <span className="bv-muted visa-checklist__note">{item.note}</span> : null}
                      {item.auto && !item.auto.valid ? (
                        <span className="visa-checklist__note">
                          <PassportPill state={hintState(item.auto)} expiresOn={item.auto.expires_on} />
                        </span>
                      ) : null}
                    </span>
                    <StatusPill tone={CHECK_TONE[item.status]} icon={CHECK_ICON[item.status]}>
                      {t(enumKey('document_check_status', item.status))}
                    </StatusPill>
                    {menu.length > 0 ? <Menu label={t('visa.docs.change', { label })} items={menu} disabled={change.isPending} /> : null}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </QueryState>
      <ConfirmDialog
        open={rejecting !== null}
        title={t('visa.docs.reject_title', { label: rejecting?.requirement.label ?? '' })}
        confirmLabel={t('visa.docs.to.rejected')}
        tone="danger"
        busy={change.isPending}
        onCancel={() => setRejecting(null)}
        onConfirm={() => {
          if (note.trim() === '') {
            setNoteError(t('visa.form.reason_required'));
            return;
          }
          if (rejecting) apply(rejecting, 'rejected', note.trim());
        }}
      >
        <Field label={t('visa.docs.reject_note')} error={noteError} required>
          <Textarea value={note} onValueChange={(value) => { setNote(value); setNoteError(''); }} maxLength={1000} />
        </Field>
      </ConfirmDialog>
    </Section>
  );
}

// ── Entry and exit ──
function Travel({ visaCase: c }: { visaCase: VisaCase }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const record = useRecordTravel(c.id);
  const [entered, setEntered] = useState(c.entered_on ?? '');
  const [exited, setExited] = useState(c.exited_on ?? '');
  const [error, setError] = useState('');
  const today = todayIso();

  const save = (which: 'entry' | 'exit') => {
    const value = which === 'entry' ? entered : exited;
    if (value !== '' && value > today) {
      setError(t('visa.form.not_after_today'));
      return;
    }
    if (which === 'exit' && value !== '' && (c.entered_on ?? '') !== '' && value < (c.entered_on as string)) {
      setError(t('visa.rule.exit_before_entry'));
      return;
    }
    setError('');
    const input = which === 'entry' ? { which, entered_on: value === '' ? null : value } : { which, exited_on: value === '' ? null : value };
    record.mutate(input, { onSuccess: () => toast.success(t('common.saved')), onError: (failure) => toast.error(say(failure)) });
  };

  return (
    <Section title={t('visa.travel.title')} description={t('visa.travel.hint')}>
      {error !== '' ? <Alert tone="danger">{error}</Alert> : null}
      <FormGrid columns={2}>
        <Field label={t('visa.field.entered_on')}>
          <div className="bv-row">
            <DateInput value={entered} onChange={setEntered} max={today} className="bv-grow" />
            <Button onClick={() => save('entry')} loading={record.isPending} disabled={entered === (c.entered_on ?? '')}>
              {t('common.save')}
            </Button>
          </div>
        </Field>
        <Field label={t('visa.field.exited_on')}>
          <div className="bv-row">
            <DateInput value={exited} onChange={setExited} max={today} min={c.entered_on ?? undefined} disabled={!c.entered_on} className="bv-grow" />
            <Button onClick={() => save('exit')} loading={record.isPending} disabled={!c.entered_on || exited === (c.exited_on ?? '')}>
              {t('common.save')}
            </Button>
          </div>
        </Field>
      </FormGrid>
    </Section>
  );
}

// ── Corrections ──
type Editable = 'application_ref' | 'submitted_on' | 'visa_no' | 'issued_on' | 'decided_on' | 'enter_by' | 'notes';

function Corrections({ visaCase: c }: { visaCase: VisaCase }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const patch = usePatchCase(c.id);
  const closed = c.status === 'cancelled';
  const [values, setValues] = useState<Record<Editable, string>>({
    application_ref: c.application_ref ?? '',
    submitted_on: c.submitted_on ?? '',
    visa_no: c.visa_no ?? '',
    issued_on: c.issued_on ?? '',
    decided_on: c.decided_on ?? '',
    enter_by: c.enter_by ?? '',
    notes: c.notes ?? '',
  });
  const [stay, setStay] = useState(c.max_stay_days ? String(c.max_stay_days) : '');
  const [fee, setFee] = useState<number | null>(c.fee_minor);
  const [feeInvalid, setFeeInvalid] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const today = todayIso();
  const set = (name: Editable, value: string) => {
    setValues((before) => ({ ...before, [name]: value }));
    setErrors((before) => ({ ...before, [name]: '' }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    for (const name of ['submitted_on', 'issued_on', 'decided_on'] as const) if (values[name] !== '' && values[name] > today) found[name] = t('visa.form.not_after_today');
    const days = stay === '' ? null : Number(stay);
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) found.max_stay_days = t('visa.form.stay_days_invalid');
    if (feeInvalid) found.fee_minor = t('common.field.invalid_amount');
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    // Only what changed: the server refuses anything but notes on a cancelled case.
    const body: CasePatch = {};
    for (const name of Object.keys(values) as Editable[]) {
      const value = name === 'notes' || name === 'application_ref' || name === 'visa_no' ? values[name].trim() : values[name];
      const stored = c[name] ?? '';
      if (value !== stored) body[name] = value === '' ? null : value;
    }
    if (days !== c.max_stay_days) body.max_stay_days = days;
    if (fee !== c.fee_minor) body.fee_minor = fee;
    if (Object.keys(body).length === 0) {
      toast.info(t('visa.case.nothing_changed'));
      return;
    }
    patch.mutate(body, {
      onSuccess: () => toast.success(t('common.saved')),
      onError: (error) => {
        const fields = error instanceof ApiError ? error.fieldErrors : {};
        if (Object.keys(fields).length > 0) setErrors(fields);
        else toast.error(say(error));
      },
    });
  };

  return (
    <Section title={t('visa.case.corrections')} description={t(closed ? 'visa.case.closed_hint' : 'visa.case.corrections_hint')}>
      <form className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          {!closed ? (
            <>
              <Field label={t('visa.field.application_ref')} error={errors.application_ref}>
                <Input value={values.application_ref} onValueChange={(value) => set('application_ref', value)} maxLength={100} dir="ltr" />
              </Field>
              <Field label={t('visa.field.submitted_on')} error={errors.submitted_on}>
                <DateInput value={values.submitted_on} onChange={(value) => set('submitted_on', value)} max={today} />
              </Field>
              <Field label={t('visa.field.visa_no')} error={errors.visa_no}>
                <Input value={values.visa_no} onValueChange={(value) => set('visa_no', value)} maxLength={100} dir="ltr" />
              </Field>
              <Field label={t('visa.field.issued_on')} error={errors.issued_on}>
                <DateInput value={values.issued_on} onChange={(value) => set('issued_on', value)} max={today} />
              </Field>
              <Field label={t('visa.field.decided_on')} error={errors.decided_on}>
                <DateInput value={values.decided_on} onChange={(value) => set('decided_on', value)} max={today} />
              </Field>
              <Field label={t('visa.field.enter_by')} error={errors.enter_by}>
                <DateInput value={values.enter_by} onChange={(value) => set('enter_by', value)} />
              </Field>
              <Field label={t('visa.field.max_stay_days')} error={errors.max_stay_days}>
                <Input value={stay} onValueChange={(value) => { setStay(value); setErrors((before) => ({ ...before, max_stay_days: '' })); }} inputMode="numeric" trailing={t('visa.unit.days')} />
              </Field>
              <Field label={t('visa.field.fee')} error={errors.fee_minor}>
                <MoneyInput value={fee} onChange={setFee} currency={c.fee_currency} onValidityChange={setFeeInvalid} />
              </Field>
            </>
          ) : null}
          <Field label={t('common.notes')} error={errors.notes} span="full">
            <Textarea value={values.notes} onValueChange={(value) => set('notes', value)} maxLength={2000} />
          </Field>
        </FormGrid>
        <div className="bv-row bv-row--end">
          <Button type="submit" icon="save" loading={patch.isPending}>
            {t('common.save')}
          </Button>
        </div>
      </form>
    </Section>
  );
}
