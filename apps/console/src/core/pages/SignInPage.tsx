// Sign-in in two steps: e-mail and password, then the 6-digit authenticator code when the server asks for it.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { Alert, ApiError, Button, Card, Field, Input, PasswordInput, useI18n } from '@voyage/ui';
import { BareLayout } from '../BareLayout';
import { useSay } from '../errors';
import { EMAIL_SHAPE, codeDigits, isSixDigits } from '../forms';
import { safeNext } from '../guards';
import { useSessionState } from '../session';
import { usePageTitle } from '../title';

type Problems = { email?: string; password?: string; code?: string };

export function SignInPage() {
  const { state, signIn } = useSessionState();
  const { t } = useI18n();
  const say = useSay();
  const [params] = useSearchParams();
  const [step, setStep] = useState<'credentials' | 'code'>('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  /** Dictionary keys, so a message follows a language switch made while it shows. */
  const [problems, setProblems] = useState<Problems>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  usePageTitle(t(step === 'code' ? 'console.signin.code_title' : 'console.signin.title'));

  useEffect(() => {
    if (step === 'code') codeRef.current?.focus();
  }, [step]);

  if (state.status === 'signed_in') return <Navigate to={safeNext(params.get('next'))} replace />;
  const reason = state.status === 'anonymous' ? state.reason : 'none';

  const backToCredentials = (error: unknown) => {
    setStep('credentials');
    setCode('');
    setFailure(error);
  };

  /** What a refusal means on this page. Returns false when the page has dealt with it. */
  const refused = (error: unknown): boolean => {
    if (!(error instanceof ApiError)) return true;
    if (error.code === 'totp_required') {
      setStep('code');
      setProblems({});
      return false;
    }
    if (error.code === 'bad_totp') {
      setStep('code');
      setCode('');
      setProblems({ code: 'console.signin.code_wrong' });
      codeRef.current?.focus();
      return false;
    }
    return true;
  };

  const submitCredentials = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const address = email.trim();
    const found: Problems = {};
    if (address === '') found.email = 'console.email_required';
    else if (!EMAIL_SHAPE.test(address)) found.email = 'console.email_invalid';
    if (password === '') found.password = 'console.signin.password_required';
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
      if (refused(error)) {
        setFailure(error);
        passwordRef.current?.focus();
        passwordRef.current?.select();
      }
    } finally {
      setBusy(false);
    }
  };

  const submitCode = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setFailure(null);
    if (!isSixDigits(code)) {
      setProblems({ code: 'console.signin.code_required' });
      codeRef.current?.focus();
      return;
    }
    setProblems({});
    setBusy(true);
    try {
      await signIn(email.trim(), password, code);
    } catch (error) {
      if (refused(error)) {
        // The password is no longer accepted (changed meanwhile, account switched off): start again. Too many tries stay here.
        if (error instanceof ApiError && error.code === 'bad_credentials') backToCredentials(error);
        else setFailure(error);
      }
    } finally {
      setBusy(false);
    }
  };

  // The server answers a host or an IP address it does not accept with a bare 404, whatever was asked.
  const failureText = failure instanceof ApiError && failure.status === 404 ? t('console.signin.not_allowed') : failure !== null ? say(failure) : null;

  if (step === 'code') {
    return (
      <BareLayout>
        <Card>
          <form className="bv-stack" onSubmit={submitCode} noValidate>
            <div>
              <h1 className="bare__title">{t('console.signin.code_title')}</h1>
              <p className="bv-muted">{t('console.signin.code_text', { email: email.trim() })}</p>
            </div>
            {failureText !== null ? <Alert tone="danger">{failureText}</Alert> : null}
            <Field label={t('console.signin.code')} error={problems.code ? t(problems.code) : undefined} required>
              <Input
                ref={codeRef}
                className="con-code"
                name="totp"
                dir="ltr"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={7}
                value={code}
                onValueChange={(value) => {
                  setCode(codeDigits(value));
                  setProblems({});
                }}
              />
            </Field>
            <Button type="submit" variant="primary" size="lg" block loading={busy} icon="shield-check">
              {t('console.signin.code_submit')}
            </Button>
            <Button variant="ghost" block disabled={busy} onClick={() => backToCredentials(null)}>
              {t('console.signin.code_back')}
            </Button>
          </form>
        </Card>
      </BareLayout>
    );
  }

  return (
    <BareLayout>
      <Card>
        <form className="bv-stack" onSubmit={submitCredentials} noValidate>
          <div>
            <h1 className="bare__title">{t('console.signin.title')}</h1>
            <p className="bv-muted">{t('console.signin.subtitle')}</p>
          </div>
          {failureText !== null ? (
            <Alert tone="danger">{failureText}</Alert>
          ) : reason === 'expired' ? (
            <Alert tone="info">{t('console.signin.expired')}</Alert>
          ) : reason === 'signed_out' ? (
            <Alert tone="ok">{t('console.signin.signed_out')}</Alert>
          ) : reason === 'setup_done' ? (
            <Alert tone="ok">{t('console.signin.setup_done')}</Alert>
          ) : null}
          <Field label={t('console.signin.email')} error={problems.email ? t(problems.email) : undefined} required>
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
          <Field label={t('console.signin.password')} error={problems.password ? t(problems.password) : undefined} required>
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
            {t('console.signin.submit')}
          </Button>
          <p className="bare__help">{t('console.signin.help')}</p>
        </form>
      </Card>
    </BareLayout>
  );
}
