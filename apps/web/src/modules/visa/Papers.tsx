// The visa papers of one case or one traveller, drawn inside the case panel: the e-visa file, the travel insurance
// with its certificate, and the appointments at a visa centre. Server: evisa.ts, insurance.ts, appointments.ts.
import { useState, type FormEvent } from 'react';
import {
  Alert,
  Button,
  DateInput,
  DateText,
  DescriptionList,
  Field,
  FileButton,
  FormGrid,
  Input,
  Menu,
  Modal,
  MoneyInput,
  QueryState,
  Section,
  Select,
  StatusPill,
  Textarea,
  formatDate,
  saveBlob,
  todayIso,
  useConfirm,
  useI18n,
  useToast,
  type MenuItem,
} from '@voyage/ui';
import { ApiError } from '../../core/api';
import { useAuth } from '../../core/auth';
import {
  MAX_VISA_FILE_BYTES,
  VISA_FILE_ACCEPT,
  downloadCertificate,
  downloadEvisa,
  useAppointmentOutcome,
  useAppointments,
  useBookAppointment,
  usePatchAppointment,
  useRemoveCertificate,
  useRemoveEvisa,
  useRemoveInsurance,
  useSaveInsurance,
  useTravellerInsurance,
  useUploadCertificate,
  useUploadEvisa,
  type Appointment,
  type AppointmentInput,
  type AppointmentOutcome,
  type InsuranceLine,
  type StoredFile,
  type VisaCase,
} from './data';
import { fileSize, useSay } from './lib';

/** The case statuses under which an e-visa is kept (assertMayHoldEvisa in evisa.ts). */
const EVISA_STATUSES = new Set(['submitted', 'approved']);

function FileLine({ file, onDownload }: { file: StoredFile; onDownload: () => void }) {
  const { t, lang } = useI18n();
  return (
    <p className="visa-file">
      <span className="bv-grow">
        <span className="visa-file__name" dir="auto">
          {file.file_name}
        </span>
        <span className="bv-muted">
          {' '}
          · {fileSize(file.size_bytes, t)} · {t('visa.file.added_on', { date: formatDate(file.uploaded_at.slice(0, 10), lang) })}
        </span>
      </span>
      <Button size="sm" variant="ghost" icon="download" onClick={onDownload}>
        {t('visa.file.download')}
      </Button>
    </p>
  );
}

function useDownload() {
  const toast = useToast();
  const say = useSay();
  return (run: () => Promise<{ blob: Blob; filename: string | null }>, fallback: string) =>
    run().then(
      ({ blob, filename }) => saveBlob(blob, filename ?? fallback),
      (error) => toast.error(say(error)),
    );
}

// ── The e-visa of a case ──
export function EvisaSection({ visaCase: c }: { visaCase: VisaCase }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const confirm = useConfirm();
  const download = useDownload();
  const upload = useUploadEvisa(c.id);
  const remove = useRemoveEvisa(c.id);
  const mayWrite = can('visa.write') && c.status !== 'cancelled' && c.traveller.is_live;
  const expected = EVISA_STATUSES.has(c.status);
  if (!expected && !c.evisa) return null;

  const send = (file: File) =>
    upload.mutate(file, {
      onSuccess: () => toast.success(t(c.evisa ? 'visa.evisa.replaced' : 'visa.evisa.attached')),
      onError: (error) => toast.error(say(error)),
    });
  const drop = async () => {
    const ok = await confirm({ title: t('visa.evisa.remove_title'), message: t('visa.evisa.remove_text'), confirmLabel: t('visa.evisa.remove'), tone: 'danger' });
    if (ok) remove.mutate(undefined, { onSuccess: () => toast.success(t('visa.evisa.removed')), onError: (error) => toast.error(say(error)) });
  };
  const tooLarge = () => toast.error(t('visa.file.too_large'));

  return (
    <Section title={t('visa.evisa.title')} description={t('visa.evisa.hint')}>
      {c.evisa ? (
        <FileLine file={c.evisa} onDownload={() => void download(() => downloadEvisa(c.id), 'e-visa')} />
      ) : (
        <p className="bv-muted">{t(c.status === 'approved' ? 'visa.evisa.none_approved' : 'visa.evisa.none')}</p>
      )}
      {mayWrite && expected ? (
        <div className="bv-row">
          <FileButton icon="upload" size="sm" accept={VISA_FILE_ACCEPT} maxBytes={MAX_VISA_FILE_BYTES} onReject={tooLarge} onFile={send} loading={upload.isPending}>
            {t(c.evisa ? 'visa.evisa.replace' : 'visa.evisa.add')}
          </FileButton>
          {c.evisa ? (
            <Button size="sm" variant="ghost" icon="delete" loading={remove.isPending} onClick={() => void drop()}>
              {t('visa.evisa.remove')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </Section>
  );
}

// ── Travel insurance of a traveller ──
const CURRENCIES = ['EUR', 'MAD', 'USD', 'SAR', 'GBP'] as const;

export function insuranceWarningText(code: string, line: InsuranceLine, t: (key: string, vars?: Record<string, string | number>) => string, lang: 'fr' | 'ar' | 'en'): string {
  const day = (value: string | null | undefined) => (value ? formatDate(value, lang) : '—');
  return t(`visa.insurance.warning.${code}`, { departs_on: day(line.travel_start), returns_on: day(line.travel_end) });
}

export function InsuranceSection({ travellerId, live }: { travellerId: string; live: boolean }) {
  const { t } = useI18n();
  const insurance = useTravellerInsurance(travellerId);
  return (
    <Section title={t('visa.insurance.title')} description={t('visa.insurance.hint')}>
      <QueryState query={insurance}>{(line) => <InsuranceBody key={line.insurance?.updated_at ?? 'none'} line={line} live={live} />}</QueryState>
    </Section>
  );
}

export function InsuranceBody({ line, live }: { line: InsuranceLine; live: boolean }) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const confirm = useConfirm();
  const download = useDownload();
  const remove = useRemoveInsurance(line.traveller_id);
  const upload = useUploadCertificate(line.traveller_id);
  const removeCertificate = useRemoveCertificate(line.traveller_id);
  const [editing, setEditing] = useState(false);
  const mayWrite = can('visa.write');
  const ins = line.insurance;

  const dropAll = async () => {
    const ok = await confirm({ title: t('visa.insurance.remove_title'), message: t('visa.insurance.remove_text'), confirmLabel: t('visa.insurance.remove'), tone: 'danger' });
    if (ok) remove.mutate(undefined, { onSuccess: () => toast.success(t('visa.insurance.removed')), onError: (error) => toast.error(say(error)) });
  };
  const dropCertificate = async () => {
    const ok = await confirm({ title: t('visa.insurance.certificate_remove_title'), confirmLabel: t('visa.insurance.certificate_remove'), tone: 'danger' });
    if (ok) removeCertificate.mutate(undefined, { onSuccess: () => toast.success(t('visa.insurance.certificate_removed')), onError: (error) => toast.error(say(error)) });
  };
  const send = (file: File) =>
    upload.mutate(file, { onSuccess: () => toast.success(t('visa.insurance.certificate_attached')), onError: (error) => toast.error(say(error)) });

  if (!ins) {
    return (
      <div className="bv-stack bv-stack--sm">
        <p className="bv-muted">{t(line.schengen ? 'visa.insurance.none_schengen' : 'visa.insurance.none')}</p>
        {mayWrite && live ? (
          <div className="bv-row">
            <Button size="sm" icon="add" onClick={() => setEditing(true)}>
              {t('visa.insurance.add')}
            </Button>
          </div>
        ) : null}
        {editing ? <InsuranceDialog line={line} onClose={() => setEditing(false)} /> : null}
      </div>
    );
  }

  return (
    <div className="bv-stack bv-stack--sm">
      {line.warnings.length > 0 ? (
        <Alert tone="warn">
          <ul className="visa-warnings">
            {line.warnings.map((code) => (
              <li key={code}>{insuranceWarningText(code, line, t, lang)}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      <DescriptionList
        columns={2}
        items={[
          { label: t('visa.insurance.insurer'), value: ins.insurer },
          { label: t('visa.insurance.policy_no'), value: <span dir="ltr">{ins.policy_no}</span> },
          { label: t('visa.insurance.cover_dates'), value: <><DateText value={ins.starts_on} /> → <DateText value={ins.ends_on} /></> },
          { label: t('visa.insurance.cover'), value: ins.cover_minor !== null && ins.cover_currency ? <MoneyText minor={ins.cover_minor} currency={ins.cover_currency} /> : null },
          { label: t('common.notes'), value: ins.notes, wide: true },
        ]}
      />
      {ins.certificate ? (
        <FileLine file={ins.certificate} onDownload={() => void download(() => downloadCertificate(line.traveller_id), 'assurance')} />
      ) : (
        <p className="bv-muted">{t('visa.insurance.no_certificate_yet')}</p>
      )}
      {mayWrite ? (
        <div className="bv-row">
          {live ? (
            <Button size="sm" icon="edit" onClick={() => setEditing(true)}>
              {t('visa.insurance.edit')}
            </Button>
          ) : null}
          <FileButton icon="upload" size="sm" accept={VISA_FILE_ACCEPT} maxBytes={MAX_VISA_FILE_BYTES} onReject={() => toast.error(t('visa.file.too_large'))} onFile={send} loading={upload.isPending}>
            {t(ins.certificate ? 'visa.insurance.certificate_replace' : 'visa.insurance.certificate_add')}
          </FileButton>
          {ins.certificate ? (
            <Button size="sm" variant="ghost" icon="delete" loading={removeCertificate.isPending} onClick={() => void dropCertificate()}>
              {t('visa.insurance.certificate_remove')}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" icon="delete" loading={remove.isPending} onClick={() => void dropAll()}>
            {t('visa.insurance.remove')}
          </Button>
        </div>
      ) : null}
      {editing ? <InsuranceDialog line={line} onClose={() => setEditing(false)} /> : null}
    </div>
  );
}

function MoneyText({ minor, currency }: { minor: number; currency: string }) {
  const { lang } = useI18n();
  const amount = new Intl.NumberFormat(lang === 'en' ? 'en-GB' : 'fr-FR', { maximumFractionDigits: 0 }).format(minor / 100);
  return (
    <span dir="ltr" className="bv-num">
      {amount} {currency}
    </span>
  );
}

function InsuranceDialog({ line, onClose }: { line: InsuranceLine; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const save = useSaveInsurance(line.traveller_id);
  const ins = line.insurance;
  const [insurer, setInsurer] = useState(ins?.insurer ?? '');
  const [policy, setPolicy] = useState(ins?.policy_no ?? '');
  const [starts, setStarts] = useState(ins?.starts_on ?? line.travel_start ?? '');
  const [ends, setEnds] = useState(ins?.ends_on ?? line.travel_end ?? '');
  const [cover, setCover] = useState<number | null>(ins?.cover_minor ?? null);
  const [currency, setCurrency] = useState<string>(ins?.cover_currency ?? 'EUR');
  const [coverInvalid, setCoverInvalid] = useState(false);
  const [notes, setNotes] = useState(ins?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (insurer.trim() === '') found.insurer = t('common.field.required');
    if (policy.trim() === '') found.policy_no = t('common.field.required');
    if (starts === '') found.starts_on = t('common.field.required');
    if (ends === '') found.ends_on = t('common.field.required');
    if (starts !== '' && ends !== '' && ends < starts) found.ends_on = t('visa.rule.dates_reversed');
    if (coverInvalid) found.cover_minor = t('common.field.invalid_amount');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    save.mutate(
      { insurer: insurer.trim(), policy_no: policy.trim(), starts_on: starts, ends_on: ends, cover_minor: cover, cover_currency: cover === null ? null : currency, notes: notes.trim() === '' ? null : notes.trim() },
      {
        onSuccess: () => {
          toast.success(t('common.saved'));
          onClose();
        },
        onError: (error) => {
          const fields = error instanceof ApiError ? error.fieldErrors : {};
          if (Object.keys(fields).length > 0) setErrors(fields);
          else toast.error(say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t(ins ? 'visa.insurance.edit' : 'visa.insurance.add')}
      description={line.schengen ? t('visa.insurance.schengen_hint') : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="save" type="submit" form="visa-insurance-form" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="visa-insurance-form" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('visa.insurance.insurer')} error={errors.insurer} required>
            <Input value={insurer} onValueChange={setInsurer} maxLength={120} />
          </Field>
          <Field label={t('visa.insurance.policy_no')} error={errors.policy_no} required>
            <Input value={policy} onValueChange={setPolicy} maxLength={80} dir="ltr" />
          </Field>
          <Field label={t('visa.insurance.starts_on')} error={errors.starts_on} required>
            <DateInput value={starts} onChange={setStarts} />
          </Field>
          <Field label={t('visa.insurance.ends_on')} error={errors.ends_on} required>
            <DateInput value={ends} onChange={setEnds} min={starts || undefined} />
          </Field>
          <Field label={t('visa.insurance.cover')} error={errors.cover_minor} hint={t('visa.insurance.cover_hint')}>
            <MoneyInput value={cover} onChange={setCover} currency={currency} onValidityChange={setCoverInvalid} />
          </Field>
          <Field label={t('visa.insurance.currency')}>
            <Select<string> value={currency} onChange={(value) => setCurrency(value || 'EUR')} options={CURRENCIES.map((value) => ({ value, label: value }))} aria-label={t('visa.insurance.currency')} />
          </Field>
          <Field label={t('common.notes')} span="full">
            <Textarea value={notes} onValueChange={setNotes} maxLength={2000} />
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}

// ── Appointments at a visa centre ──
const OUTCOME_TONE: Record<AppointmentOutcome, 'ok' | 'warn' | 'danger' | 'info' | 'neutral'> = { booked: 'info', attended: 'ok', missed: 'danger', cancelled: 'neutral' };
const OUTCOME_ICON = { booked: 'calendar-clock', attended: 'check', missed: 'warning', cancelled: 'block' } as const;

export function AppointmentsSection({ visaCase: c }: { visaCase: VisaCase }) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const list = useAppointments(c.id);
  const outcome = useAppointmentOutcome();
  const [form, setForm] = useState<Appointment | 'new' | null>(null);
  const [closing, setClosing] = useState<{ appointment: Appointment; to: 'attended' | 'missed' | 'cancelled' } | null>(null);
  const [note, setNote] = useState('');
  const mayWrite = can('visa.write');
  const open = c.status !== 'cancelled' && c.traveller.is_live;
  const today = todayIso();

  const record = () => {
    if (!closing) return;
    outcome.mutate(
      { id: closing.appointment.id, to: closing.to, note: note.trim() === '' ? null : note.trim() },
      {
        onSuccess: () => {
          toast.success(t(`visa.appointment.recorded.${closing.to}`));
          setClosing(null);
        },
        onError: (error) => toast.error(say(error)),
      },
    );
  };

  return (
    <Section title={t('visa.appointment.title')} description={t('visa.appointment.hint')}>
      <QueryState query={list}>
        {({ items }) => {
          const booked = items.some((a) => a.outcome === 'booked');
          return (
            <div className="bv-stack bv-stack--sm">
              {items.length === 0 ? <p className="bv-muted">{t('visa.appointment.none')}</p> : null}
              <ul className="visa-appointments">
                {items.map((a) => {
                  const menu: MenuItem[] = [];
                  if (mayWrite && a.outcome === 'booked') {
                    if (open) menu.push({ id: 'edit', label: t('visa.appointment.edit'), icon: 'edit', onSelect: () => setForm(a) });
                    if (a.on_date <= today) {
                      menu.push({ id: 'attended', label: t('visa.appointment.to.attended'), icon: 'check', onSelect: () => { setNote(''); setClosing({ appointment: a, to: 'attended' }); } });
                      menu.push({ id: 'missed', label: t('visa.appointment.to.missed'), icon: 'warning', onSelect: () => { setNote(''); setClosing({ appointment: a, to: 'missed' }); } });
                    }
                    menu.push({ id: 'cancelled', label: t('visa.appointment.to.cancelled'), icon: 'block', tone: 'danger', onSelect: () => { setNote(''); setClosing({ appointment: a, to: 'cancelled' }); } });
                  }
                  return (
                    <li key={a.id} className="visa-appointments__item">
                      <span className="bv-grow bv-stack bv-stack--sm">
                        <span className="visa-appointments__when">
                          {t('visa.appointment.when', { date: formatDate(a.on_date, lang), time: a.at_time })}
                        </span>
                        <span>
                          {a.centre}
                          {a.city ? ` · ${a.city}` : ''}
                        </span>
                        {a.documents.length > 0 ? <span className="bv-muted">{t('visa.appointment.bring', { list: a.documents.join(', ') })}</span> : null}
                        {a.notes ? <span className="bv-muted">{a.notes}</span> : null}
                        {a.outcome_note ? <span className="bv-muted">{a.outcome_note}</span> : null}
                      </span>
                      <StatusPill tone={OUTCOME_TONE[a.outcome]} icon={OUTCOME_ICON[a.outcome]}>
                        {t(`visa.appointment.outcome.${a.outcome}`)}
                      </StatusPill>
                      {menu.length > 0 ? <Menu label={t('visa.appointment.change', { date: formatDate(a.on_date, lang) })} items={menu} disabled={outcome.isPending} /> : null}
                    </li>
                  );
                })}
              </ul>
              {mayWrite && open && !booked ? (
                <div className="bv-row">
                  <Button size="sm" icon="calendar-add" onClick={() => setForm('new')}>
                    {t('visa.appointment.book')}
                  </Button>
                </div>
              ) : null}
            </div>
          );
        }}
      </QueryState>
      {form !== null ? <AppointmentDialog caseId={c.id} appointment={form === 'new' ? null : form} onClose={() => setForm(null)} /> : null}
      <Modal
        open={closing !== null}
        onClose={() => setClosing(null)}
        size="sm"
        title={closing ? t(`visa.appointment.confirm.${closing.to}`, { date: formatDate(closing.appointment.on_date, lang) }) : ''}
        footer={
          <>
            <Button variant="ghost" onClick={() => setClosing(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant={closing?.to === 'cancelled' ? 'danger' : 'primary'} loading={outcome.isPending} onClick={record}>
              {closing ? t(`visa.appointment.to.${closing.to}`) : ''}
            </Button>
          </>
        }
      >
        <Field label={t('visa.appointment.outcome_note')}>
          <Textarea value={note} onValueChange={setNote} maxLength={1000} />
        </Field>
      </Modal>
    </Section>
  );
}

function AppointmentDialog({ caseId, appointment, onClose }: { caseId: string; appointment: Appointment | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const book = useBookAppointment(caseId);
  const patch = usePatchAppointment();
  const [centre, setCentre] = useState(appointment?.centre ?? '');
  const [city, setCity] = useState(appointment?.city ?? '');
  const [onDate, setOnDate] = useState(appointment?.on_date ?? '');
  const [atTime, setAtTime] = useState(appointment?.at_time ?? '');
  const [documents, setDocuments] = useState((appointment?.documents ?? []).join('\n'));
  const [notes, setNotes] = useState(appointment?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const list = documents.split('\n').map((line) => line.trim()).filter((line) => line !== '');
    const found: Record<string, string> = {};
    if (centre.trim() === '') found.centre = t('common.field.required');
    if (onDate === '') found.on_date = t('common.field.required');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(atTime)) found.at_time = t('visa.appointment.time_invalid');
    if (list.length > 30) found.documents = t('visa.appointment.too_many_documents');
    if (list.some((line) => line.length > 200)) found.documents = t('visa.appointment.document_too_long');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const input: AppointmentInput = { centre: centre.trim(), city: city.trim() === '' ? null : city.trim(), on_date: onDate, at_time: atTime, documents: list, notes: notes.trim() === '' ? null : notes.trim() };
    const done = {
      onSuccess: () => {
        toast.success(t(appointment ? 'common.saved' : 'visa.appointment.booked'));
        onClose();
      },
      onError: (error: unknown) => {
        const fields = error instanceof ApiError ? error.fieldErrors : {};
        if (Object.keys(fields).length > 0) setErrors(fields);
        else toast.error(say(error));
      },
    };
    if (appointment) patch.mutate({ id: appointment.id, ...input }, done);
    else book.mutate(input, done);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t(appointment ? 'visa.appointment.edit' : 'visa.appointment.book')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="save" type="submit" form="visa-appointment-form" loading={book.isPending || patch.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="visa-appointment-form" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('visa.appointment.centre')} error={errors.centre} hint={t('visa.appointment.centre_hint')} required>
            <Input value={centre} onValueChange={setCentre} maxLength={120} />
          </Field>
          <Field label={t('visa.appointment.city')} error={errors.city}>
            <Input value={city} onValueChange={setCity} maxLength={80} />
          </Field>
          <Field label={t('visa.appointment.on_date')} error={errors.on_date} required>
            <DateInput value={onDate} onChange={setOnDate} />
          </Field>
          <Field label={t('visa.appointment.at_time')} error={errors.at_time} hint={t('visa.appointment.at_time_hint')} required>
            <Input value={atTime} onValueChange={setAtTime} maxLength={5} inputMode="numeric" placeholder="09:30" dir="ltr" />
          </Field>
          <Field label={t('visa.appointment.documents')} error={errors.documents} hint={t('visa.appointment.documents_hint')} span="full">
            <Textarea value={documents} onValueChange={setDocuments} rows={4} />
          </Field>
          <Field label={t('common.notes')} span="full">
            <Textarea value={notes} onValueChange={setNotes} maxLength={2000} />
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}
