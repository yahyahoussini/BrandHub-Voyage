// Linking an authenticator app: shown instead of the application to an administrator who has none (a new
// account, the first administrator) or whose authenticator a colleague has reset.
import { useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, ApiError, Button, Card, Field, Input, Skeleton, useI18n, useToast } from '@voyage/ui';
import { QrCode } from '../../components/QrCode';
import { api } from '../api';
import { BareLayout } from '../BareLayout';
import { useSay } from '../errors';
import { codeDigits, copyText, isSixDigits } from '../forms';
import { useSession } from '../session';
import { usePageTitle } from '../title';

/** POST /console-api/auth/totp/start */
interface TotpStart {
  secret: string;
  /** otpauth://totp/… : what the QR code carries. */
  uri: string;
}

/** The key in groups of four, easier to type from one screen to another. */
function grouped(secret: string): string {
  return secret.replace(/(.{4})(?=.)/g, '$1 ');
}

export function EnrolPage() {
  const { t } = useI18n();
  const { admin, refresh, signOut } = useSession();
  const say = useSay();
  const toast = useToast();
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no');
  const codeRef = useRef<HTMLInputElement>(null);
  usePageTitle(t('console.enrol.title'));

  // Each start replaces the key on the server: asked once per visit of this page (a query is not repeated when
  // the page is drawn twice), and again only when the person asks for a new key.
  const start = useQuery({
    queryKey: ['session', 'totp-start', admin.id],
    queryFn: () => api.post<TotpStart>('/auth/totp/start'),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // Linked meanwhile (another tab): the session knows better than this page.
  const alreadyLinked = start.error instanceof ApiError && start.error.status === 409;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setFailure(null);
    if (!isSixDigits(code)) {
      setProblem('console.signin.code_required');
      codeRef.current?.focus();
      return;
    }
    setProblem(null);
    setBusy(true);
    try {
      await api.post('/auth/totp/enable', { code });
    } catch (error) {
      setBusy(false);
      if (error instanceof ApiError && error.code === 'bad_totp') {
        setCode('');
        setProblem('console.signin.code_wrong');
        codeRef.current?.focus();
      } else if (error instanceof ApiError && error.status === 409) {
        await refresh();
      } else {
        setFailure(error);
      }
      return;
    }
    toast.success(t('console.enrol.done'));
    try {
      await refresh();
    } catch (error) {
      setBusy(false);
      setFailure(error);
    }
  };

  return (
    <BareLayout wide>
      <Card>
        <form className="bv-stack" onSubmit={submit} noValidate>
          <div>
            <h1 className="bare__title">{t('console.enrol.title')}</h1>
            <p className="bv-muted">{t('console.enrol.text', { email: admin.email })}</p>
          </div>
          {failure !== null ? <Alert tone="danger">{say(failure)}</Alert> : null}

          {start.data ? (
            <>
              <p>{t('console.enrol.step_scan')}</p>
              <div className="con-enrol">
                <QrCode value={start.data.uri} label={t('console.enrol.qr_label')} />
                <div className="con-enrol__manual bv-stack bv-stack--sm">
                  <span className="con-enrol__label">{t('console.enrol.secret_label')}</span>
                  <code className="con-secret__value" dir="ltr" data-testid="totp-secret">
                    {grouped(start.data.secret)}
                  </code>
                  <span className="bv-muted">{t('console.enrol.secret_hint')}</span>
                  <div className="bv-row">
                    <Button
                      size="sm"
                      icon={copied === 'yes' ? 'check' : 'copy'}
                      onClick={() => {
                        const secret = start.data.secret;
                        void copyText(secret).then((done) => setCopied(done ? 'yes' : 'failed'));
                      }}
                    >
                      {t('console.enrol.copy_secret')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="refresh"
                      loading={start.isFetching}
                      onClick={() => {
                        setCopied('no');
                        void start.refetch();
                      }}
                    >
                      {t('console.enrol.new_secret')}
                    </Button>
                  </div>
                  <span className="bv-muted" role="status">
                    {copied === 'yes' ? t('console.secret.copied') : copied === 'failed' ? t('console.secret.copy_failed') : ''}
                  </span>
                </div>
              </div>
              <p>{t('console.enrol.step_code')}</p>
              <Field label={t('console.signin.code')} error={problem ? t(problem) : undefined} required>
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
                    setProblem(null);
                  }}
                />
              </Field>
            </>
          ) : start.isError && !alreadyLinked ? (
            <Alert
              tone="danger"
              title={t('console.enrol.start_failed')}
              actions={
                <Button size="sm" icon="refresh" loading={start.isFetching} onClick={() => void start.refetch()}>
                  {t('common.retry')}
                </Button>
              }
            >
              {say(start.error)}
            </Alert>
          ) : alreadyLinked ? (
            <Alert
              tone="info"
              actions={
                <Button size="sm" icon="refresh" onClick={() => void refresh()}>
                  {t('common.refresh')}
                </Button>
              }
            >
              {say(start.error)}
            </Alert>
          ) : (
            <div role="status" aria-label={t('common.loading')}>
              <Skeleton variant="block" height={216} width={216} />
            </div>
          )}

          <div className="bv-row bv-row--end">
            <Button variant="ghost" icon="sign-out" disabled={busy} onClick={() => void signOut()}>
              {t('console.user.sign_out')}
            </Button>
            <Button type="submit" variant="primary" icon="shield-check" loading={busy} disabled={!start.data}>
              {t('console.enrol.submit')}
            </Button>
          </div>
        </form>
      </Card>
    </BareLayout>
  );
}
