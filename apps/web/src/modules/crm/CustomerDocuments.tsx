// The papers of a person: passports and other documents, each with its scan, and the server's verdict on the
// passport for a given travel date (GET /persons/:id/passport-check).
import { useId, useRef, useState, type FormEvent } from 'react';
import { PERSON_DOCUMENT_KINDS, type PersonDocumentKind } from '@voyage/shared';
import {
  Alert,
  ApiError,
  Badge,
  Button,
  Card,
  Checkbox,
  DateInput,
  DateText,
  EmptyState,
  Field,
  FileButton,
  FormGrid,
  Input,
  Menu,
  Modal,
  Select,
  StatusPill,
  Table,
  Textarea,
  enumKey,
  formatDate,
  newIdempotencyKey,
  saveBlob,
  todayIso,
  useConfirm,
  useErrorText,
  useToast,
  type Column,
  type Tone,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import {
  MAX_SCAN_BYTES,
  downloadAttachment,
  useAttachScan,
  useDeleteDocument,
  usePassportCheck,
  useRemoveScan,
  useSaveDocument,
  useUpdatePerson,
  type DocumentInput,
  type PassportCheck,
  type PassportCheckReason,
  type PersonDetail,
  type PersonDocument,
  type PersonInput,
} from './data';
import { compactMrz, compactNumber, fieldErrorsOf, isIdentityNumber, personName, textOrNull } from './format';
import { sameStripName, type MrzReading } from './mrz';
import { CountrySelect, Ltr, countryName } from './parts';
import { StripFromPhoto } from './StripFromPhoto';
import { StripReading, readStrip } from './StripReading';

const REASON_TONE: Record<PassportCheckReason, Tone> = { no_passport: 'danger', no_expiry_date: 'warn', expired: 'danger', expires_too_soon: 'warn' };

function Verdict({ check }: { check: PassportCheck }) {
  const { t } = useI18n();
  if (check.reason === null) {
    return (
      <StatusPill tone="ok" icon="check">
        {t('crm.passport.ok')}
      </StatusPill>
    );
  }
  return (
    <StatusPill tone={REASON_TONE[check.reason]} icon="warning">
      {t(`crm.passport.reason.${check.reason}`)}
    </StatusPill>
  );
}

export function CustomerDocuments({ person }: { person: PersonDetail }) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const mayWrite = can('crm.write');
  const [travelDate, setTravelDate] = useState('');
  const [editing, setEditing] = useState<PersonDocument | 'new' | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const check = usePassportCheck(person.id, travelDate);
  const attach = useAttachScan(person.id);
  const removeScan = useRemoveScan(person.id);
  const remove = useDeleteDocument(person.id);
  // One hidden picker serves every row: the row asks, the picker answers for that row.
  const picker = useRef<HTMLInputElement>(null);
  const pickedFor = useRef<PersonDocument | null>(null);

  const pickScan = (document: PersonDocument) => {
    pickedFor.current = document;
    picker.current?.click();
  };

  const onPicked = (file: File | undefined) => {
    const document = pickedFor.current;
    pickedFor.current = null;
    if (!file || !document) return;
    if (file.size > MAX_SCAN_BYTES) {
      toast.error(t('error.file_too_large'));
      return;
    }
    attach.mutate({ document, file }, { onSuccess: () => toast.success(t('crm.document.scan_saved')), onError: (error) => toast.error(error) });
  };

  const download = async (document: PersonDocument) => {
    if (!document.attachment_id) return;
    setDownloading(document.id);
    try {
      const { blob, filename } = await downloadAttachment(document.attachment_id);
      saveBlob(blob, filename ?? `${document.kind}-${document.number ?? document.id}`);
    } catch (error) {
      toast.error(error);
    } finally {
      setDownloading(null);
    }
  };

  const dropScan = async (document: PersonDocument) => {
    if (!(await confirm({ title: t('crm.document.remove_scan_title'), message: t('crm.document.remove_scan_text'), confirmLabel: t('crm.document.remove_scan'), tone: 'danger', confirmIcon: 'delete' }))) return;
    removeScan.mutate(document, { onSuccess: () => toast.success(t('crm.document.scan_removed')), onError: (error) => toast.error(error) });
  };

  const drop = async (document: PersonDocument) => {
    const label = `${t(enumKey('person_document_kind', document.kind))}${document.number ? ` ${document.number}` : ''}`;
    if (!(await confirm({ title: t('crm.document.delete_title', { document: label }), message: t('crm.document.delete_text'), confirmLabel: t('common.delete'), tone: 'danger', confirmIcon: 'delete' }))) return;
    remove.mutate(document, { onSuccess: () => toast.success(t('common.deleted')), onError: (error) => toast.error(error) });
  };

  const verdict = check.data;
  const columns: Column<PersonDocument>[] = [
    {
      key: 'kind',
      header: t('crm.document.kind'),
      primary: true,
      render: (document) => (
        <span className="crm-inline">
          {t(enumKey('person_document_kind', document.kind))}
          {document.is_primary ? <Badge tone="info">{t('crm.document.primary')}</Badge> : null}
        </span>
      ),
    },
    { key: 'number', header: t('crm.document.number'), render: (document) => <Ltr>{document.number}</Ltr> },
    { key: 'issuing_country', header: t('crm.field.issuing_country'), hideOnNarrow: true, render: (document) => document.issuing_country?.trim() || '—' },
    { key: 'issued_on', header: t('crm.field.issued_on'), hideOnNarrow: true, render: (document) => <DateText value={document.issued_on} format="short" /> },
    {
      key: 'expires_on',
      header: t('crm.field.expires_on'),
      render: (document) => (
        <span className="crm-cell-stack">
          <DateText value={document.expires_on} format="short" />
          {verdict && verdict.passport?.id === document.id ? <Verdict check={verdict} /> : null}
        </span>
      ),
    },
    {
      key: 'scan',
      header: t('crm.document.scan'),
      render: (document) =>
        document.attachment_id ? (
          <Button size="sm" icon="download" loading={downloading === document.id} onClick={() => void download(document)}>
            {t('common.download')}
          </Button>
        ) : mayWrite ? (
          <Button size="sm" variant="ghost" icon="scan" loading={attach.isPending && attach.variables?.document.id === document.id} onClick={() => pickScan(document)}>
            {t('crm.document.attach_scan')}
          </Button>
        ) : (
          <span className="bv-muted">{t('crm.document.no_scan')}</span>
        ),
    },
    ...(mayWrite
      ? [
          {
            key: 'actions',
            header: t('common.actions'),
            align: 'end',
            hideLabelOnNarrow: true,
            render: (document) => (
              <Menu
                label={t('crm.document.actions', { document: t(enumKey('person_document_kind', document.kind)) })}
                items={[
                  { id: 'edit', label: t('common.edit'), icon: 'edit', onSelect: () => setEditing(document) },
                  { id: 'replace', label: t('crm.document.replace_scan'), icon: 'scan', onSelect: () => pickScan(document), hidden: !document.attachment_id },
                  { id: 'unscan', label: t('crm.document.remove_scan'), icon: 'remove', onSelect: () => void dropScan(document), hidden: !document.attachment_id },
                  { type: 'separator' },
                  { id: 'delete', label: t('common.delete'), icon: 'delete', tone: 'danger', onSelect: () => void drop(document) },
                ]}
              />
            ),
          } satisfies Column<PersonDocument>,
        ]
      : []),
  ];

  return (
    <Card
      padding="none"
      title={t('crm.customer.tab.documents')}
      actions={
        mayWrite ? (
          <Button size="sm" icon="add" onClick={() => setEditing('new')}>
            {t('crm.document.add')}
          </Button>
        ) : undefined
      }
    >
      <div className="crm-check">
        <div className="crm-check__date">
          <Field label={t('crm.passport.travel_date')} hint={t('crm.passport.travel_date_hint')}>
            <DateInput value={travelDate} onChange={setTravelDate} />
          </Field>
        </div>
        <div className="crm-check__verdict" aria-live="polite">
          {verdict ? (
            <>
              <Verdict check={verdict} />
              <span className="bv-muted">
                {t('crm.passport.rule', { count: verdict.months, months: verdict.months, date: formatDate(verdict.required_until, lang), on: formatDate(verdict.on, lang) })}
              </span>
            </>
          ) : check.isError ? (
            <Alert tone="danger">{t('crm.passport.check_failed')}</Alert>
          ) : (
            <span className="bv-muted">{t('common.loading')}</span>
          )}
        </div>
      </div>

      <Table
        caption={t('crm.customer.tab.documents')}
        columns={columns}
        rows={person.documents}
        rowKey={(document) => document.id}
        empty={<EmptyState compact icon="passport" title={t('crm.document.empty')} description={mayWrite ? t('crm.document.empty_hint') : undefined} />}
      />

      <input
        ref={picker}
        type="file"
        hidden
        tabIndex={-1}
        accept="application/pdf,image/jpeg,image/png,image/webp"
        aria-label={t('crm.document.attach_scan')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Emptied so that picking the same file again is still a change.
          event.target.value = '';
          onPicked(file);
        }}
      />

      {editing !== null ? <DocumentDialog person={person} document={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </Card>
  );
}

interface DocumentValues {
  kind: PersonDocumentKind;
  number: string;
  issuing_country: string;
  issued_on: string;
  expires_on: string;
  surname_latin: string;
  given_names_latin: string;
  mrz_line1: string;
  mrz_line2: string;
  is_primary: boolean;
  notes: string;
}

type DocumentErrors = Partial<Record<keyof DocumentValues, string>>;

/** What the strip says of the person that their record does not: an empty field to fill, or a value that differs. */
interface RecordGap {
  field: 'birth_date' | 'sex' | 'nationality';
  onRecord: string | null;
  onStrip: string;
}

function recordGaps(person: PersonDetail, reading: MrzReading): RecordGap[] {
  const gaps: RecordGap[] = [];
  if (reading.birth_date && reading.checks.birth_date && person.birth_date !== reading.birth_date) gaps.push({ field: 'birth_date', onRecord: person.birth_date, onStrip: reading.birth_date });
  if (reading.sex && person.sex !== reading.sex) gaps.push({ field: 'sex', onRecord: person.sex, onStrip: reading.sex });
  const nationality = person.nationality?.trim() || null;
  if (/^[A-Z]{3}$/.test(reading.nationality) && nationality !== reading.nationality) gaps.push({ field: 'nationality', onRecord: nationality, onStrip: reading.nationality });
  return gaps;
}

function DocumentDialog({ person, document, onClose }: { person: PersonDetail; document: PersonDocument | null; onClose: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const say = useErrorText();
  const formId = useId();
  const save = useSaveDocument(person.id, document?.id);
  const updatePerson = useUpdatePerson(person.id);
  const [idempotencyKey] = useState(newIdempotencyKey);
  const firstPassport = !person.documents.some((existing) => existing.kind === 'passport');
  const [values, setValues] = useState<DocumentValues>({
    kind: document?.kind ?? 'passport',
    number: document?.number ?? '',
    issuing_country: document ? (document.issuing_country?.trim() ?? '') : (person.nationality?.trim() ?? ''),
    issued_on: document?.issued_on ?? '',
    expires_on: document?.expires_on ?? '',
    surname_latin: document?.surname_latin ?? '',
    given_names_latin: document?.given_names_latin ?? '',
    mrz_line1: document?.mrz_line1 ?? '',
    mrz_line2: document?.mrz_line2 ?? '',
    is_primary: document?.is_primary ?? firstPassport,
    notes: document?.notes ?? '',
  });
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<DocumentErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  // Whether the record follows the strip: undefined until the user says, then their word.
  const [followStrip, setFollowStrip] = useState<boolean | undefined>(undefined);
  const isPassport = values.kind === 'passport';
  const reading = isPassport ? readStrip(values.mrz_line1, values.mrz_line2) : undefined;
  const gaps = reading?.valid ? recordGaps(person, reading) : [];
  // Filling an empty field is offered ticked; replacing what the record says is the user's move.
  const updatesRecord = gaps.length > 0 && (followStrip ?? gaps.every((gap) => gap.onRecord === null));
  const wording = (gap: RecordGap, value: string | null): string => {
    if (value === null) return t('crm.strip.record_empty');
    if (gap.field === 'birth_date') return formatDate(value, lang, 'short');
    if (gap.field === 'sex') return t(`crm.sex.${value}`);
    return countryName(value, lang);
  };

  const fillFromStrip = (read: MrzReading) => {
    setValues((before) => ({
      ...before,
      number: read.number,
      expires_on: read.expires_on ?? before.expires_on,
      issuing_country: /^[A-Z]{3}$/.test(read.issuing_country) ? read.issuing_country : before.issuing_country,
      surname_latin: read.surname,
      given_names_latin: read.given_names,
    }));
    setErrors({});
    toast.info(t('crm.strip.filled'));
  };

  const set = <K extends keyof DocumentValues>(name: K, value: DocumentValues[K]) => {
    setValues((before) => ({ ...before, [name]: value }));
    setErrors((before) => ({ ...before, [name]: undefined }));
  };

  const check = (): DocumentErrors => {
    const found: DocumentErrors = {};
    if (values.number.trim() !== '' && !isIdentityNumber(values.number)) found.number = t('crm.error.identity_number');
    if (isPassport && values.number.trim() === '') found.number = t('crm.error.passport_number_required');
    if (isPassport && values.expires_on === '') found.expires_on = t('crm.error.passport_expiry_required');
    if (values.issued_on !== '' && values.expires_on !== '' && values.expires_on <= values.issued_on) found.expires_on = t('crm.error.expiry_after_issue');
    if (values.issuing_country !== '' && !/^[A-Z]{3}$/.test(values.issuing_country)) found.issuing_country = t('crm.error.country');
    if (isPassport) {
      for (const name of ['mrz_line1', 'mrz_line2'] as const) {
        const line = compactMrz(values[name]);
        if (line !== '' && !/^[A-Z0-9<]{44}$/.test(line)) found[name] = t('crm.error.mrz');
      }
    }
    return found;
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = check();
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;

    const input: DocumentInput = {
      kind: values.kind,
      number: values.number.trim() === '' ? null : compactNumber(values.number),
      issuing_country: values.issuing_country === '' ? null : values.issuing_country,
      issued_on: values.issued_on === '' ? null : values.issued_on,
      expires_on: values.expires_on === '' ? null : values.expires_on,
      is_primary: values.is_primary,
      notes: textOrNull(values.notes),
      // The passport's own lines are only asked for a passport; another document keeps whatever it holds.
      ...(isPassport
        ? {
            surname_latin: textOrNull(values.surname_latin),
            given_names_latin: textOrNull(values.given_names_latin),
            mrz_line1: compactMrz(values.mrz_line1) || null,
            mrz_line2: compactMrz(values.mrz_line2) || null,
          }
        : {}),
    };

    save.mutate(
      { input, file, idempotencyKey },
      {
        onSuccess: ({ scanError }) => {
          toast.success(t(document ? 'common.saved' : 'crm.document.added'));
          if (scanError) {
            toast.error(scanError);
            toast.warning(t('crm.document.saved_without_scan'));
          }
          if (updatesRecord) {
            const patch: Partial<PersonInput> = {};
            for (const gap of gaps) {
              if (gap.field === 'sex') patch.sex = gap.onStrip as PersonInput['sex'];
              else patch[gap.field] = gap.onStrip;
            }
            // The passport is saved either way; a record the server refuses to change is said, not hidden.
            // The dialog closes now, so the answer is awaited as a promise: a closed dialog hears no mutation callback.
            updatePerson.mutateAsync(patch).then(
              () => toast.success(t('crm.strip.record_updated')),
              (error: unknown) => toast.error(error),
            );
          }
          onClose();
        },
        onError: (error) => {
          if (error instanceof ApiError && error.code === 'duplicate') {
            setErrors({ number: t('crm.document.duplicate') });
            return;
          }
          const fields = fieldErrorsOf(error, t);
          const mapped: DocumentErrors = {};
          for (const [path, message] of Object.entries(fields)) if (path in values) mapped[path as keyof DocumentValues] = message;
          setErrors(mapped);
          setFailure(say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      dismissable={!save.isPending}
      title={t(document ? 'crm.document.edit_title' : 'crm.document.add_title', { name: personName(person) })}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id={formId} className="bv-stack" onSubmit={submit} noValidate>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
        <FormGrid columns={2}>
          <Field label={t('crm.document.kind')} error={errors.kind} required>
            <Select<PersonDocumentKind>
              data-autofocus
              value={values.kind}
              onChange={(kind) => kind !== '' && set('kind', kind)}
              options={PERSON_DOCUMENT_KINDS.map((value) => ({ value, label: t(enumKey('person_document_kind', value)) }))}
            />
          </Field>
          <Field label={t('crm.document.number')} error={errors.number} required={isPassport}>
            <Input name="number" dir="ltr" value={values.number} onValueChange={(value) => set('number', value)} maxLength={40} autoComplete="off" autoCapitalize="characters" />
          </Field>
          <Field label={t('crm.field.issuing_country')} error={errors.issuing_country}>
            <CountrySelect optional value={values.issuing_country} onChange={(code) => set('issuing_country', code)} />
          </Field>
          <Field label={t('crm.field.issued_on')} error={errors.issued_on}>
            <DateInput name="issued_on" value={values.issued_on} onChange={(day) => set('issued_on', day)} max={todayIso()} />
          </Field>
          <Field label={t('crm.field.expires_on')} error={errors.expires_on} required={isPassport}>
            <DateInput name="expires_on" value={values.expires_on} onChange={(day) => set('expires_on', day)} />
          </Field>
          <Field label={t('crm.document.primary')} group>
            <Checkbox checked={values.is_primary} onChange={(checked) => set('is_primary', checked)} label={t('crm.document.primary_label')} description={t('crm.document.primary_hint')} />
          </Field>
          {isPassport ? (
            <>
              <Field label={t('crm.document.surname_latin')} error={errors.surname_latin}>
                <Input name="surname_latin" dir="ltr" value={values.surname_latin} onValueChange={(value) => set('surname_latin', value)} maxLength={100} autoCapitalize="characters" />
              </Field>
              <Field label={t('crm.document.given_names_latin')} error={errors.given_names_latin}>
                <Input name="given_names_latin" dir="ltr" value={values.given_names_latin} onValueChange={(value) => set('given_names_latin', value)} maxLength={100} autoCapitalize="characters" />
              </Field>
              <div className="bv-span-full">
                <StripFromPhoto
                  onRead={(line1, line2) => {
                    set('mrz_line1', line1);
                    set('mrz_line2', line2);
                  }}
                />
              </div>
              <Field label={t('crm.document.mrz_line1')} error={errors.mrz_line1} hint={t('crm.document.mrz_hint')} span="full">
                <Input name="mrz_line1" dir="ltr" value={values.mrz_line1} onValueChange={(value) => set('mrz_line1', value.toUpperCase())} maxLength={60} autoComplete="off" spellCheck={false} />
              </Field>
              <Field label={t('crm.document.mrz_line2')} error={errors.mrz_line2} span="full">
                <Input name="mrz_line2" dir="ltr" value={values.mrz_line2} onValueChange={(value) => set('mrz_line2', value.toUpperCase())} maxLength={60} autoComplete="off" spellCheck={false} />
              </Field>
              {reading !== undefined ? (
                <div className="bv-span-full">
                  <StripReading line1={values.mrz_line1} line2={values.mrz_line2} onFill={fillFromStrip}>
                    {(read) => (
                      <>
                        {sameStripName(read.surname, person.last_name) && sameStripName(read.given_names, person.first_name) ? null : (
                          <Alert tone="info">{t('crm.strip.name_differs', { strip: `${read.surname} ${read.given_names}`.trim(), record: `${person.last_name} ${person.first_name}`.trim() })}</Alert>
                        )}
                        {gaps.length > 0 ? (
                          <div className="crm-strip__record">
                            <ul className="crm-strip__failed">
                              {gaps.map((gap) => (
                                <li key={gap.field}>{t('crm.strip.gap', { field: t(`crm.field.${gap.field}`), record: wording(gap, gap.onRecord), strip: wording(gap, gap.onStrip) })}</li>
                              ))}
                            </ul>
                            <Checkbox checked={updatesRecord} onChange={setFollowStrip} label={t('crm.strip.update_record')} description={t('crm.strip.update_record_hint')} />
                          </div>
                        ) : null}
                      </>
                    )}
                  </StripReading>
                </div>
              ) : null}
            </>
          ) : null}
          <Field label={t('common.notes')} error={errors.notes} span="full">
            <Textarea name="notes" value={values.notes} onValueChange={(value) => set('notes', value)} maxLength={1000} rows={2} />
          </Field>
          <Field label={t('crm.document.scan')} hint={file ? undefined : t(document?.attachment_id ? 'crm.document.scan_replace_hint' : 'crm.document.scan_hint')} group span="full">
            <div className="crm-inline">
              <FileButton icon="scan" maxBytes={MAX_SCAN_BYTES} onFile={setFile} onReject={() => toast.error(t('error.file_too_large'))} disabled={save.isPending}>
                {t(file || document?.attachment_id ? 'crm.document.replace_scan' : 'crm.document.attach_scan')}
              </FileButton>
              {file ? (
                <>
                  <Ltr>{file.name}</Ltr>
                  <Button size="sm" variant="ghost" icon="close" onClick={() => setFile(null)}>
                    {t('common.remove')}
                  </Button>
                </>
              ) : null}
            </div>
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}
