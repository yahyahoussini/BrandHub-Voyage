import { useRef, useState, type FormEvent } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { Alert, Button, Card, Field, Input, PasswordInput, useErrorText, useI18n } from '@voyage/ui';
import { useAuthState } from '../auth';
import { BareLayout } from '../BareLayout';
import { safeNext } from '../guards';
import { usePageTitle } from '../title';

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Problems = { email?: string; password?: string };

export function SignInPage() {
  const { state, signIn } = useAuthState();
  const { t } = useI18n();
  const say = useErrorText();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [problems, setProblems] = useState<Problems>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  usePageTitle(t('shell.signin.title'));

  if (state.status === 'signed_in') return <Navigate to={safeNext(params.get('next'))} replace />;
  const reason = state.status === 'anonymous' ? state.reason : 'none';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const address = email.trim();
    const found: Problems = {};
    if (address === '') found.email = 'shell.signin.email_required';
    else if (!EMAIL_SHAPE.test(address)) found.email = 'shell.signin.email_invalid';
    if (password === '') found.password = 'shell.signin.password_required';
    setProblems(found);
    setFailure(null);
    if (found.email) {
      emailRef.current?.focus();
      return;
    }
    if (found.password) {
      passwordRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await signIn(address, password);
    } catch (error) {
      setFailure(error);
      setBusy(false);
      passwordRef.current?.focus();
      passwordRef.current?.select();
    }
  };

  return (
    <BareLayout>
      <Card>
        <form className="bv-stack" onSubmit={submit} noValidate>
          <div>
            <h1 className="bare__title">{t('shell.signin.title')}</h1>
            <p className="bv-muted">{t('shell.signin.subtitle')}</p>
          </div>
          {failure !== null ? (
            <Alert tone="danger">{say(failure)}</Alert>
          ) : reason === 'expired' ? (
            <Alert tone="info">{t('shell.signin.expired')}</Alert>
          ) : reason === 'signed_out' ? (
            <Alert tone="ok">{t('shell.signin.signed_out')}</Alert>
          ) : null}
          <Field label={t('shell.signin.email')} error={problems.email ? t(problems.email) : undefined} required>
            <Input
              ref={emailRef}
              type="email"
              name="email"
              dir="ltr"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={200}
              value={email}
              onValueChange={(value) => {
                setEmail(value);
                setProblems((before) => ({ ...before, email: undefined }));
              }}
              autoFocus
            />
          </Field>
          <Field label={t('shell.signin.password')} error={problems.password ? t(problems.password) : undefined} required>
            <PasswordInput
              ref={passwordRef}
              name="password"
              autoComplete="current-password"
              maxLength={200}
              value={password}
              onValueChange={(value) => {
                setPassword(value);
                setProblems((before) => ({ ...before, password: undefined }));
              }}
            />
          </Field>
          <Button type="submit" variant="primary" size="lg" block loading={busy} icon="sign-in">
            {t('shell.signin.submit')}
          </Button>
          <p className="bare__help">{t('shell.signin.help')}</p>
        </form>
      </Card>
    </BareLayout>
  );
}
