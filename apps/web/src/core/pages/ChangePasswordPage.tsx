// Changing one's own password: from the user menu, and as the only thing shown while the account still has a
// password chosen by somebody else.
import { useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, ApiError, Button, Card, Field, PageHeader, PasswordInput, useErrorText, useI18n, useToast } from '@voyage/ui';
import { api } from '../api';
import { useAuth } from '../auth';
import { BareLayout } from '../BareLayout';
import { usePageTitle } from '../title';

// The server's rule (apps/server/src/core/security.ts); it checks again.
const PASSWORD_MIN = 10;
const PASSWORD_MAX = 200;

type FieldName = 'current' | 'next' | 'confirm';
/** Dictionary keys, so a message follows a language switch made while it shows. */
type Problems = Partial<Record<FieldName, string>>;

function ChangePasswordForm({ onDone, secondary }: { onDone: () => void; secondary: ReactNode }) {
  const { t } = useI18n();
  const { refresh, updateUser } = useAuth();
  const toast = useToast();
  const say = useErrorText();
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
    if (values.current === '') found.current = 'shell.password.current_required';
    if (values.next.length < PASSWORD_MIN) found.next = 'shell.password.too_short';
    else if (values.next.length > PASSWORD_MAX) found.next = 'shell.password.too_long';
    else if (values.next === values.current) found.next = 'shell.password.same';
    if (values.confirm !== values.next) found.confirm = 'shell.password.mismatch';
    return found;
  };

  const focusFirst = (found: Problems) => {
    const first = (['current', 'next', 'confirm'] as const).find((name) => found[name]);
    if (first) refs[first].current?.focus();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = check();
    setProblems(found);
    setFailure(null);
    if (Object.keys(found).length > 0) {
      focusFirst(found);
      return;
    }
    setBusy(true);
    try {
      await api.post('/auth/change-password', { current_password: values.current, new_password: values.next });
    } catch (error) {
      setBusy(false);
      if (error instanceof ApiError && error.code === 'bad_credentials') {
        const wrong: Problems = { current: 'shell.password.current_wrong' };
        setProblems(wrong);
        focusFirst(wrong);
      } else {
        setFailure(error);
      }
      return;
    }
    toast.success(t('shell.password.done'));
    try {
      await refresh();
    } catch {
      // The password is changed; only the reload of the profile failed. The flag is known to be cleared.
      updateUser({ must_change_password: false });
    }
    onDone();
  };

  const text = (name: FieldName) => {
    const key = problems[name];
    return key ? t(key, { min: PASSWORD_MIN }) : undefined;
  };

  return (
    <form className="bv-stack" onSubmit={submit} noValidate>
      {failure !== null ? <Alert tone="danger">{say(failure)}</Alert> : null}
      <Field label={t('shell.password.current')} error={text('current')} required>
        <PasswordInput ref={refs.current} value={values.current} onValueChange={set('current')} autoComplete="current-password" maxLength={PASSWORD_MAX} autoFocus />
      </Field>
      <Field label={t('shell.password.new')} hint={t('shell.password.hint', { min: PASSWORD_MIN })} error={text('next')} required>
        <PasswordInput ref={refs.next} value={values.next} onValueChange={set('next')} autoComplete="new-password" maxLength={PASSWORD_MAX} />
      </Field>
      <Field label={t('shell.password.confirm')} error={text('confirm')} required>
        <PasswordInput ref={refs.confirm} value={values.confirm} onValueChange={set('confirm')} autoComplete="new-password" maxLength={PASSWORD_MAX} />
      </Field>
      <div className="bv-row bv-row--end">
        {secondary}
        <Button type="submit" variant="primary" loading={busy}>
          {t('shell.password.submit')}
        </Button>
      </div>
    </form>
  );
}

/** /change-password, inside the shell. */
export function ChangePasswordPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  usePageTitle(t('shell.password.title'));
  return (
    <div className="app-narrow">
      <PageHeader title={t('shell.password.title')} subtitle={t('shell.password.subtitle')} back={{ to: '/profile', label: t('shell.profile.title') }} />
      <Card>
        <ChangePasswordForm
          onDone={() => navigate('/profile')}
          secondary={
            <Button variant="ghost" to="/profile">
              {t('common.cancel')}
            </Button>
          }
        />
      </Card>
    </div>
  );
}

/** Shown instead of the application while the account's password must be replaced. */
export function ForcedPasswordPage() {
  const { t } = useI18n();
  const { signOut } = useAuth();
  usePageTitle(t('shell.password.forced_title'));
  return (
    <BareLayout>
      <Card>
        <div className="bv-stack">
          <div>
            <h1 className="bare__title">{t('shell.password.forced_title')}</h1>
            <p className="bv-muted">{t('shell.password.forced_text')}</p>
          </div>
          <ChangePasswordForm
            // Nothing to do: once the profile says the password is replaced, the guard draws the application.
            onDone={() => undefined}
            secondary={
              <Button variant="ghost" icon="sign-out" onClick={() => void signOut()}>
                {t('shell.user.sign_out')}
              </Button>
            }
          />
        </div>
      </Card>
    </BareLayout>
  );
}
