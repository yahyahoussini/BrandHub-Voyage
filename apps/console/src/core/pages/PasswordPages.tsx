// Changing one's own password: from the account page, and as the only thing shown while the account still has a
// temporary password handed over by another administrator.
import { useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { Alert, ApiError, Button, Card, Field, PasswordInput, useI18n, useToast } from '@voyage/ui';
import { api } from '../api';
import { BareLayout } from '../BareLayout';
import { useSay } from '../errors';
import { PASSWORD_MAX, PASSWORD_MIN } from '../forms';
import { useSession } from '../session';
import { usePageTitle } from '../title';

type FieldName = 'current' | 'next' | 'confirm';
/** Dictionary keys, so a message follows a language switch made while it shows. */
type Problems = Partial<Record<FieldName, string>>;

export function ChangePasswordForm({ temporary = false, secondary }: { temporary?: boolean; secondary?: ReactNode }) {
  const { t } = useI18n();
  const { refresh } = useSession();
  const toast = useToast();
  const say = useSay();
  const [values, setValues] = useState<Record<FieldName, string>>({ current: '', next: '', confirm: '' });
  const [problems, setProblems] = useState<Problems>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const refs: Record<FieldName, RefObject<HTMLInputElement | null>> = { current: useRef(null), next: useRef(null), confirm: useRef(null) };

  const set = (name: FieldName) => (value: string) => {
    setValues((before) => ({ ...before, [name]: value }));
    setProblems((before) => ({ ...before, [name]: undefined }));
  };

  const check = (): Problems => {
    const found: Problems = {};
    if (values.current === '') found.current = 'console.password.current_required';
    if (values.next.length < PASSWORD_MIN) found.next = 'console.password.too_short';
    else if (values.next.length > PASSWORD_MAX) found.next = 'console.password.too_long';
    else if (values.next === values.current) found.next = 'console.password.same';
    if (values.confirm !== values.next) found.confirm = 'console.password.mismatch';
    return found;
  };

  const show = (found: Problems) => {
    setProblems(found);
    const first = (['current', 'next', 'confirm'] as const).find((name) => found[name]);
    if (first) refs[first].current?.focus();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = check();
    show(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      await api.post('/auth/change-password', { current_password: values.current, new_password: values.next });
    } catch (error) {
      setBusy(false);
      if (error instanceof ApiError && error.code === 'bad_credentials') show({ current: 'console.password.current_wrong' });
      else setFailure(error);
      return;
    }
    toast.success(t('console.password.done'));
    setValues({ current: '', next: '', confirm: '' });
    try {
      // The session learns that the password is no longer a temporary one: the forced page gives way.
      await refresh();
    } catch (error) {
      setFailure(error);
    }
    setBusy(false);
  };

  const text = (name: FieldName) => {
    const key = problems[name];
    return key ? t(key, { min: PASSWORD_MIN, max: PASSWORD_MAX }) : undefined;
  };

  return (
    <form className="bv-stack" onSubmit={submit} noValidate>
      {failure !== null ? <Alert tone="danger">{say(failure)}</Alert> : null}
      <Field label={t(temporary ? 'console.password.current_temporary' : 'console.password.current')} error={text('current')} required>
        <PasswordInput ref={refs.current} name="current_password" value={values.current} onValueChange={set('current')} autoComplete="current-password" maxLength={PASSWORD_MAX} autoFocus={temporary} />
      </Field>
      <Field label={t('console.password.new')} hint={t('console.password.rules', { min: PASSWORD_MIN, max: PASSWORD_MAX })} error={text('next')} required>
        <PasswordInput ref={refs.next} name="new_password" value={values.next} onValueChange={set('next')} autoComplete="new-password" maxLength={PASSWORD_MAX} />
      </Field>
      <Field label={t('console.password.confirm')} error={text('confirm')} required>
        <PasswordInput ref={refs.confirm} name="confirm_password" value={values.confirm} onValueChange={set('confirm')} autoComplete="new-password" maxLength={PASSWORD_MAX} />
      </Field>
      <div className="bv-row bv-row--end">
        {secondary}
        <Button type="submit" variant="primary" icon="key" loading={busy}>
          {t('console.password.submit')}
        </Button>
      </div>
    </form>
  );
}

/** Shown instead of the application while the account's password is a temporary one. */
export function ForcedPasswordPage() {
  const { t } = useI18n();
  const { signOut } = useSession();
  usePageTitle(t('console.password.forced_title'));
  return (
    <BareLayout>
      <Card>
        <div className="bv-stack">
          <div>
            <h1 className="bare__title">{t('console.password.forced_title')}</h1>
            <p className="bv-muted">{t('console.password.forced_text')}</p>
          </div>
          <ChangePasswordForm
            temporary
            secondary={
              <Button variant="ghost" icon="sign-out" onClick={() => void signOut()}>
                {t('console.user.sign_out')}
              </Button>
            }
          />
        </div>
      </Card>
    </BareLayout>
  );
}
