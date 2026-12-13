// First run: no administrator exists yet. The first one is created with the setup code from the server's environment.
import { useRef, useState, type FormEvent, type RefObject } from 'react';
import { Alert, ApiError, Button, Card, EmptyState, Field, Input, PasswordInput, useI18n } from '@voyage/ui';
import { api } from '../api';
import { BareLayout } from '../BareLayout';
import { useSay } from '../errors';
import { EMAIL_SHAPE, NAME_MAX, NAME_MIN, PASSWORD_MAX, PASSWORD_MIN } from '../forms';
import { useSessionState } from '../session';
import { usePageTitle } from '../title';

type FieldName = 'setup_code' | 'email' | 'full_name' | 'password' | 'confirm';
const ORDER: readonly FieldName[] = ['setup_code', 'email', 'full_name', 'password', 'confirm'];
type Problems = Partial<Record<FieldName, string>>;

export function SetupPage({ setupEnabled }: { setupEnabled: boolean }) {
  const { t } = useI18n();
  const { setupDone, refresh } = useSessionState();
  const say = useSay();
  const [values, setValues] = useState<Record<FieldName, string>>({ setup_code: '', email: '', full_name: '', password: '', confirm: '' });
  const [problems, setProblems] = useState<Problems>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const refs: Record<FieldName, RefObject<HTMLInputElement | null>> = { setup_code: useRef(null), email: useRef(null), full_name: useRef(null), password: useRef(null), confirm: useRef(null) };
  usePageTitle(t('console.setup.title'));

  if (!setupEnabled) {
    return (
      <BareLayout>
        <Card>
          <EmptyState
            compact
            icon="shield-alert"
            title={t('console.setup.disabled_title')}
            description={t('console.setup.disabled_text')}
            action={
              <Button icon="refresh" onClick={() => void refresh()}>
                {t('common.retry')}
              </Button>
            }
          />
        </Card>
      </BareLayout>
    );
  }

  const set = (name: FieldName) => (value: string) => {
    setValues((before) => ({ ...before, [name]: value }));
    setProblems((before) => ({ ...before, [name]: undefined }));
  };

  const check = (): Problems => {
    const found: Problems = {};
    const email = values.email.trim();
    const name = values.full_name.trim();
    if (values.setup_code === '') found.setup_code = 'console.setup.code_required';
    if (email === '') found.email = 'console.email_required';
    else if (!EMAIL_SHAPE.test(email)) found.email = 'console.email_invalid';
    if (name.length < NAME_MIN || name.length > NAME_MAX) found.full_name = 'console.name_invalid';
    if (values.password.length < PASSWORD_MIN) found.password = 'console.password.too_short';
    else if (values.password.length > PASSWORD_MAX) found.password = 'console.password.too_long';
    if (values.confirm !== values.password) found.confirm = 'console.password.mismatch';
    return found;
  };

  const show = (found: Problems) => {
    setProblems(found);
    const first = ORDER.find((name) => found[name]);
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
      await api.post('/auth/setup', { setup_code: values.setup_code, email: values.email.trim(), full_name: values.full_name.trim(), password: values.password });
    } catch (error) {
      setBusy(false);
      if (error instanceof ApiError && error.code === 'bad_setup_code') show({ setup_code: 'console.setup.code_wrong' });
      // Somebody else finished the setup meanwhile: the sign-in page is the next step for everyone.
      else if (error instanceof ApiError && error.status === 409) await refresh();
      else setFailure(error);
      return;
    }
    setupDone();
  };

  const text = (name: FieldName) => {
    const key = problems[name];
    return key ? t(key, { min: PASSWORD_MIN, max: PASSWORD_MAX }) : undefined;
  };

  return (
    <BareLayout>
      <Card>
        <form className="bv-stack" onSubmit={submit} noValidate>
          <div>
            <h1 className="bare__title">{t('console.setup.title')}</h1>
            <p className="bv-muted">{t('console.setup.text')}</p>
          </div>
          {failure !== null ? <Alert tone="danger">{say(failure)}</Alert> : null}
          <Field label={t('console.setup.code')} hint={t('console.setup.code_hint')} error={text('setup_code')} required>
            <PasswordInput ref={refs.setup_code} name="setup_code" autoComplete="off" maxLength={200} value={values.setup_code} onValueChange={set('setup_code')} autoFocus />
          </Field>
          <Field label={t('console.setup.email')} error={text('email')} required>
            <Input ref={refs.email} type="email" name="email" dir="ltr" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={200} value={values.email} onValueChange={set('email')} />
          </Field>
          <Field label={t('console.setup.name')} error={text('full_name')} required>
            <Input ref={refs.full_name} name="full_name" autoComplete="name" maxLength={NAME_MAX} value={values.full_name} onValueChange={set('full_name')} />
          </Field>
          <Field label={t('console.setup.password')} hint={t('console.password.rules', { min: PASSWORD_MIN, max: PASSWORD_MAX })} error={text('password')} required>
            <PasswordInput ref={refs.password} name="password" autoComplete="new-password" maxLength={PASSWORD_MAX} value={values.password} onValueChange={set('password')} />
          </Field>
          <Field label={t('console.setup.confirm')} error={text('confirm')} required>
            <PasswordInput ref={refs.confirm} name="confirm" autoComplete="new-password" maxLength={PASSWORD_MAX} value={values.confirm} onValueChange={set('confirm')} />
          </Field>
          <Button type="submit" variant="primary" size="lg" block loading={busy} icon="user-add">
            {t('console.setup.submit')}
          </Button>
          <p className="bare__help">{t('console.setup.next_step')}</p>
        </form>
      </Card>
    </BareLayout>
  );
}
