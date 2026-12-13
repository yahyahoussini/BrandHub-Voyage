// The windows of an agency's page: the account's decisions (each says what it does before it does it), the
// owner's password reset, and the identity form.
import { useRef, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Alert, ApiError, Button, ConfirmDialog, Field, FormGrid, Input, Modal, Select, Textarea, useI18n, useToast, type IconName } from '@voyage/ui';
import type { OneTimeSecretValue } from '../../components/OneTimeSecret';
import { api } from '../../core/api';
import { useChanged } from '../../core/changed';
import { conflictField, useSay } from '../../core/errors';
import { EMAIL_SHAPE, REASON_MAX, REASON_MIN } from '../../core/forms';
import { LICENCE_TYPES, type Agency, type AgencyDetail, type LicenceType, type OwnerPasswordReset } from './data';
import { SLUG_SHAPE } from './identity';

export type AccountAction = 'activate' | 'suspend' | 'reactivate' | 'close';

const ACTIONS: Record<AccountAction, { needsReason: boolean; tone: 'primary' | 'danger'; icon: IconName }> = {
  activate: { needsReason: false, tone: 'primary', icon: 'verified' },
  suspend: { needsReason: true, tone: 'danger', icon: 'block' },
  reactivate: { needsReason: false, tone: 'primary', icon: 'undo' },
  close: { needsReason: true, tone: 'danger', icon: 'archive' },
};

/**
 * One decision about the account. The window says what will happen, asks for the reason where the server keeps
 * one (suspension, closure), and stays open with the refusal when the server says no.
 */
export function AccountActionDialog({ action, agency, onClose }: { action: AccountAction; agency: Agency; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const changed = useChanged();
  const { needsReason, tone, icon } = ACTIONS[action];
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  const run = useMutation({
    mutationFn: () => api.post<Agency>(`/agencies/${agency.id}/${action}`, needsReason ? { reason: reason.trim() } : undefined),
    onSuccess: () => {
      changed();
      toast.success(t(`agencies.${action}.done`));
      onClose();
    },
    // The account changed meanwhile (a colleague acted first): the page behind shows it as it is now.
    onError: changed,
  });

  const confirm = () => {
    const length = reason.trim().length;
    if (needsReason && (length < REASON_MIN || length > REASON_MAX)) {
      setProblem(true);
      reasonRef.current?.focus();
      return;
    }
    run.mutate();
  };

  return (
    <ConfirmDialog
      open
      title={t(`agencies.${action}.title`, { name: agency.trade_name })}
      message={t(`agencies.${action}.text`)}
      confirmLabel={t(`agencies.${action}.confirm`)}
      confirmIcon={icon}
      tone={tone}
      busy={run.isPending}
      onConfirm={confirm}
      onCancel={onClose}
    >
      <div className="bv-stack">
        {action === 'reactivate' && agency.suspended_reason ? <Alert tone="info">{t('agencies.detail.reason', { reason: agency.suspended_reason })}</Alert> : null}
        {needsReason ? (
          <Field label={t('console.reason')} hint={t('agencies.suspend.reason_hint')} error={problem ? t('console.reason_invalid') : undefined} required>
            <Textarea
              ref={reasonRef}
              name="reason"
              rows={3}
              maxLength={REASON_MAX}
              value={reason}
              onValueChange={(value) => {
                setReason(value);
                setProblem(false);
              }}
              data-autofocus
            />
          </Field>
        ) : null}
        {run.isError ? <Alert tone="danger">{say(run.error)}</Alert> : null}
      </div>
    </ConfirmDialog>
  );
}

/** A new temporary password for the owner (the one to choose when the agency has several). */
export function ResetOwnerDialog({ agency, onClose, onSecret }: { agency: AgencyDetail; onClose: () => void; onSecret: (secret: OneTimeSecretValue) => void }) {
  const { t } = useI18n();
  const say = useSay();
  const changed = useChanged();
  const owners = agency.users.filter((user) => user.is_owner && user.is_active);
  const [ownerId, setOwnerId] = useState(owners.length === 1 ? (owners[0]?.id ?? '') : '');
  const [problem, setProblem] = useState(false);
  const only = owners.length === 1 ? owners[0] : undefined;

  const run = useMutation({
    mutationFn: () => api.post<OwnerPasswordReset>(`/agencies/${agency.id}/reset-owner-password`, ownerId === '' ? {} : { user_id: ownerId }),
    onSuccess: (answer) => {
      changed();
      onSecret({ name: answer.user.full_name, email: answer.user.email, password: answer.temporary_password, signInUrl: answer.sign_in_url });
      onClose();
    },
    onError: changed,
  });

  const confirm = () => {
    if (owners.length > 1 && ownerId === '') {
      setProblem(true);
      return;
    }
    run.mutate();
  };

  return (
    <ConfirmDialog
      open
      title={t('agencies.reset_owner.title')}
      message={t('agencies.reset_owner.text')}
      confirmLabel={t('agencies.reset_owner.confirm')}
      confirmIcon="key"
      busy={run.isPending}
      onConfirm={confirm}
      onCancel={onClose}
    >
      <div className="bv-stack">
        {only ? <p>{t('agencies.reset_owner.for', { name: only.full_name, email: only.email })}</p> : null}
        {owners.length > 1 ? (
          <Field label={t('agencies.reset_owner.who')} error={problem ? t('agencies.reset_owner.choose') : undefined} required>
            <Select<string>
              name="user_id"
              value={ownerId}
              onChange={(value) => {
                setOwnerId(value);
                setProblem(false);
              }}
              placeholder={t('common.select')}
              options={owners.map((owner) => ({ value: owner.id, label: `${owner.full_name} (${owner.email})` }))}
            />
          </Field>
        ) : null}
        {run.isError ? <Alert tone="danger">{say(run.error)}</Alert> : null}
      </div>
    </ConfirmDialog>
  );
}

const TEXT_FIELDS = ['trade_name', 'legal_name', 'slug', 'licence_no', 'ice', 'rc', 'if_no', 'patente', 'cnss', 'city', 'address', 'phone', 'email', 'website'] as const;
type TextField = (typeof TEXT_FIELDS)[number];
type Problems = Partial<Record<TextField, string>>;

/** The account's identity: the names, the legal identifiers printed on documents, the contact details. */
export function IdentityDialog({ agency, onClose }: { agency: Agency; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const changed = useChanged();
  const [values, setValues] = useState<Record<TextField, string>>(() => {
    const start = {} as Record<TextField, string>;
    for (const name of TEXT_FIELDS) start[name] = agency[name] ?? '';
    return start;
  });
  const [licenceType, setLicenceType] = useState<LicenceType | ''>(agency.licence_type ?? '');
  const [problems, setProblems] = useState<Problems>({});
  /** A refusal that is not about one field. */
  const [failure, setFailure] = useState<unknown>(null);
  const form = useRef<HTMLFormElement>(null);

  const save = useMutation({
    mutationFn: (patch: Record<string, string | null>) => api.patch<Agency>(`/agencies/${agency.id}`, patch),
    onSuccess: () => {
      changed();
      toast.success(t('agencies.edit.done'));
      onClose();
    },
    onError: (error) => {
      const fromServer: Problems = {};
      if (conflictField(error) === 'slug') fromServer.slug = 'agencies.error.slug_taken';
      else if (error instanceof ApiError && error.fieldErrors) {
        for (const name of TEXT_FIELDS) if (error.fieldErrors[name]) fromServer[name] = error.fieldErrors[name];
      }
      if (Object.keys(fromServer).length > 0) show(fromServer);
      else setFailure(error);
    },
  });

  const set = (name: TextField) => (value: string) => {
    setValues((before) => ({ ...before, [name]: value }));
    setProblems((before) => ({ ...before, [name]: undefined }));
  };

  const show = (found: Problems) => {
    setProblems(found);
    const first = TEXT_FIELDS.find((name) => found[name]);
    if (first) form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const found: Problems = {};
    if (values.trade_name.trim() === '') found.trade_name = 'agencies.error.trade_name';
    if (values.legal_name.trim() === '') found.legal_name = 'agencies.error.legal_name';
    if (!SLUG_SHAPE.test(values.slug.trim())) found.slug = 'agencies.error.slug';
    if (values.email.trim() !== '' && !EMAIL_SHAPE.test(values.email.trim())) found.email = 'console.email_invalid';
    show(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;

    // Only what changed is sent: a field left alone is not rewritten over a colleague's change.
    const patch: Record<string, string | null> = {};
    for (const name of TEXT_FIELDS) {
      const next = values[name].trim();
      if (next !== (agency[name] ?? '')) patch[name] = next === '' ? null : next;
    }
    if (licenceType !== (agency.licence_type ?? '')) patch.licence_type = licenceType === '' ? null : licenceType;
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    save.mutate(patch);
  };

  const text = (name: TextField) => {
    const problem = problems[name];
    return problem ? t(problem) : undefined;
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('agencies.edit.title', { name: agency.trade_name })}
      size="lg"
      dismissable={!save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="save" loading={save.isPending} onClick={() => form.current?.requestSubmit()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form ref={form} className="bv-stack" onSubmit={submit} noValidate>
        {failure !== null ? <Alert tone="danger">{say(failure)}</Alert> : null}
        <FormGrid columns={2}>
          <Field label={t('agencies.field.trade_name')} error={text('trade_name')} required>
            <Input name="trade_name" maxLength={200} value={values.trade_name} onValueChange={set('trade_name')} />
          </Field>
          <Field label={t('agencies.field.legal_name')} error={text('legal_name')} required>
            <Input name="legal_name" maxLength={200} value={values.legal_name} onValueChange={set('legal_name')} />
          </Field>
          <Field label={t('agencies.field.slug')} hint={t('agencies.field.slug_hint')} error={text('slug')} required span="full">
            <Input name="slug" dir="ltr" autoCapitalize="none" spellCheck={false} maxLength={50} value={values.slug} onValueChange={(value) => set('slug')(value.toLowerCase())} />
          </Field>
          <Field label={t('agencies.field.licence_type')}>
            <Select<LicenceType>
              name="licence_type"
              value={licenceType}
              onChange={setLicenceType}
              placeholder={t('agencies.field.licence_none')}
              options={LICENCE_TYPES.map((value) => ({ value, label: t(`agencies.field.licence.${value}`) }))}
            />
          </Field>
          <Field label={t('agencies.field.licence_no')} error={text('licence_no')}>
            <Input name="licence_no" dir="ltr" maxLength={60} value={values.licence_no} onValueChange={set('licence_no')} />
          </Field>
          <Field label={t('agencies.field.ice')} error={text('ice')}>
            <Input name="ice" dir="ltr" maxLength={40} value={values.ice} onValueChange={set('ice')} />
          </Field>
          <Field label={t('agencies.field.rc')} error={text('rc')}>
            <Input name="rc" dir="ltr" maxLength={40} value={values.rc} onValueChange={set('rc')} />
          </Field>
          <Field label={t('agencies.field.if_no')} error={text('if_no')}>
            <Input name="if_no" dir="ltr" maxLength={40} value={values.if_no} onValueChange={set('if_no')} />
          </Field>
          <Field label={t('agencies.field.patente')} error={text('patente')}>
            <Input name="patente" dir="ltr" maxLength={40} value={values.patente} onValueChange={set('patente')} />
          </Field>
          <Field label={t('agencies.field.cnss')} error={text('cnss')}>
            <Input name="cnss" dir="ltr" maxLength={40} value={values.cnss} onValueChange={set('cnss')} />
          </Field>
          <Field label={t('common.city')} error={text('city')}>
            <Input name="city" maxLength={120} value={values.city} onValueChange={set('city')} />
          </Field>
          <Field label={t('common.address')} error={text('address')} span="full">
            <Input name="address" maxLength={300} value={values.address} onValueChange={set('address')} />
          </Field>
          <Field label={t('common.phone')} error={text('phone')}>
            <Input name="phone" type="tel" dir="ltr" maxLength={40} value={values.phone} onValueChange={set('phone')} />
          </Field>
          <Field label={t('agencies.field.agency_email')} error={text('email')}>
            <Input name="email" type="email" dir="ltr" autoCapitalize="none" spellCheck={false} maxLength={200} value={values.email} onValueChange={set('email')} />
          </Field>
          <Field label={t('agencies.field.website')} error={text('website')} span="full">
            <Input name="website" dir="ltr" autoCapitalize="none" spellCheck={false} maxLength={200} value={values.website} onValueChange={set('website')} />
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}
