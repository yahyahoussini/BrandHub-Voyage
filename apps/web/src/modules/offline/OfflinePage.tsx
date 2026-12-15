// /offline — what this device keeps for working without the connection: its state, the changes waiting to be sent,
// the ones the server did not accept (with both versions of a conflict, and who decides), and the recent history.
import { useState, type ReactNode } from 'react';
import { Alert, Badge, Button, Card, DescriptionList, EmptyState, Money, PageHeader, Section, formatDate, isApiError, useConfirm, useToast, type Tone } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { itemLabel, offline, useOffline, type ItemStatus, type QueueItem } from '../../core/offline';
import { usePageTitle } from '../../core/title';
import './offline.css';

const STATUS_TONE: Record<ItemStatus, Tone> = { waiting: 'info', sending: 'info', sent: 'ok', refused: 'danger', conflict: 'warn' };

/** Where the record of a sent change is opened. */
function recordLink(item: QueueItem): string | null {
  const id = typeof item.result?.id === 'string' ? item.result.id : null;
  if (item.kind === 'customer' || item.kind === 'customer_edit') return id ? `/customers/${id}` : null;
  if (item.kind === 'booking' || item.kind === 'booking_edit') return id ? `/bookings/${id}` : null;
  return null;
}

/** The fields an edit changed, with this device's value and the server's. */
function conflictRows(item: QueueItem): Array<{ field: string; mine: unknown; theirs: unknown }> {
  return Object.entries(item.body)
    .filter(([field]) => field !== 'version')
    .map(([field, mine]) => ({ field, mine, theirs: item.theirs?.[field] }));
}

function shown(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function ItemCard({ item, children }: { item: QueueItem; children?: ReactNode }) {
  const { t, lang } = useI18n();
  const legal = typeof item.result?.receipt_no === 'string' ? item.result.receipt_no : null;
  const amount = typeof item.body.amount_minor === 'number' ? item.body.amount_minor : null;
  const link = recordLink(item);
  return (
    <article className="offline-item" aria-label={`${t(`offline.kind.${item.kind}`)} ${itemLabel(item)}`}>
      <div className="offline-item__head">
        <div className="offline-item__what">
          <p className="offline-item__kind">{t(`offline.kind.${item.kind}`)}</p>
          <p className="offline-item__label">
            {item.kind === 'payment' && amount !== null ? <Money minor={amount} currency={item.context?.currency ?? 'MAD'} /> : null}
            {item.kind === 'payment' ? ` · ${[item.context?.booking_ref, item.context?.customer_name].filter(Boolean).join(' · ')}` : itemLabel(item)}
          </p>
          <p className="offline-item__meta">{t('offline.made_at', { date: formatDate(item.createdAt, lang, 'datetime') })}</p>
          {item.receiptNo ? (
            <p className="offline-item__meta">
              <span dir="ltr">{t('offline.provisional', { no: item.receiptNo })}</span>
              {legal ? (
                <>
                  {' → '}
                  <span dir="ltr">{t('offline.legal', { no: legal })}</span>
                </>
              ) : null}
            </p>
          ) : null}
        </div>
        <Badge tone={STATUS_TONE[item.status]}>{t(`offline.status.${item.status}`)}</Badge>
      </div>
      {children}
      <div className="offline-item__actions">
        {item.kind === 'payment' && item.status !== 'sent' ? (
          <Button size="sm" icon="print" to={`/print/offline-receipts/${item.id}`}>
            {t('offline.print_provisional')}
          </Button>
        ) : null}
        {item.kind === 'payment' && item.status === 'sent' && typeof item.result?.id === 'string' ? (
          <Button size="sm" icon="print" to={`/print/receipts/${item.result.id}`}>
            {t('offline.print_legal')}
          </Button>
        ) : null}
        {item.status === 'sent' && link ? (
          <Button size="sm" variant="ghost" to={link}>
            {t('offline.open_record')}
          </Button>
        ) : null}
      </div>
    </article>
  );
}

function ReviewItem({ item }: { item: QueueItem }) {
  const { t } = useI18n();
  const confirm = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  // The server's refusal in the application's words, with its figures; its own message when no wording exists.
  const refusal = (error: NonNullable<QueueItem['lastError']>): string => {
    const key = `error.${error.code}`;
    const text = t(key, error.details);
    return text === key || /\{[a-z_]+\}/.test(text) ? error.message : text;
  };
  // The engine's own refusals carry a code like the server's: the words are the application's.
  const say = (error: unknown): string => {
    const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : '';
    const known = code ? t(`error.${code}`) : '';
    if (known && known !== `error.${code}`) return known;
    return isApiError(error) || error instanceof Error ? error.message : t('common.error.unexpected');
  };

  const run = async (work: () => Promise<void>, done?: string) => {
    setBusy(true);
    try {
      await work();
      if (done) toast.success(done);
    } catch (error) {
      toast.error(say(error));
    } finally {
      setBusy(false);
    }
  };

  const giveUp = async () => {
    const ok = await confirm({
      title: t('offline.discard_title'),
      message: item.receiptNo ? t('offline.discard_payment_text', { no: item.receiptNo }) : t('offline.discard_text'),
      confirmLabel: t('offline.discard_confirm'),
      tone: 'danger',
    });
    if (!ok) return;
    await run(() => offline.discard(item.id, t('offline.discard_reason', { message: item.lastError ? refusal(item.lastError) : '' })), t('offline.discarded'));
  };

  return (
    <ItemCard item={item}>
      {item.status === 'refused' && item.lastError ? (
        <Alert tone="danger">{t('offline.refusal', { message: refusal(item.lastError) })}</Alert>
      ) : null}
      {item.status === 'conflict' ? (
        <>
          <Alert tone="warn">{t('offline.conflict_text')}</Alert>
          <table className="offline-conflict">
            <caption className="bv-sr-only">{t('offline.conflict_text')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('offline.conflict.field')}</th>
                <th scope="col">{t('offline.conflict.mine')}</th>
                <th scope="col">{t('offline.conflict.theirs')}</th>
              </tr>
            </thead>
            <tbody>
              {conflictRows(item).map((row) => (
                <tr key={row.field} className={shown(row.mine) === shown(row.theirs) ? undefined : 'offline-conflict__diff'}>
                  <th scope="row">{row.field}</th>
                  <td>{shown(row.mine)}</td>
                  <td>{shown(row.theirs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
      <div className="offline-item__actions">
        {item.status === 'refused' ? (
          <Button size="sm" icon="send" disabled={busy} onClick={() => void run(() => offline.retry(item.id))}>
            {t('offline.retry')}
          </Button>
        ) : null}
        {item.status === 'conflict' ? (
          <>
            <Button size="sm" variant="primary" disabled={busy} onClick={() => void run(() => offline.resolve(item.id, 'mine'))}>
              {t('offline.keep_mine')}
            </Button>
            <Button size="sm" disabled={busy} onClick={() => void run(() => offline.resolve(item.id, 'theirs'), t('offline.kept_theirs'))}>
              {t('offline.keep_theirs')}
            </Button>
          </>
        ) : (
          <Button size="sm" variant="danger" icon="delete" disabled={busy} onClick={() => void giveUp()}>
            {t('offline.discard')}
          </Button>
        )}
      </div>
    </ItemCard>
  );
}

export function OfflinePage() {
  const { t, lang } = useI18n();
  const state = useOffline();
  const toast = useToast();
  usePageTitle(t('offline.title'));
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const review = state.items.filter((item) => item.status === 'refused' || item.status === 'conflict');
  const waiting = state.items.filter((item) => item.status === 'waiting' || item.status === 'sending');
  const sent = state.items.filter((item) => item.status === 'sent').reverse();

  const saveForOffline = async () => {
    setProgress({ done: 0, total: 1 });
    try {
      const result = await offline.saveForOffline((done, total) => setProgress({ done, total }));
      if (result.failed > 0) toast.info(t('offline.saved_some', result));
      else toast.success(t('offline.saved', result));
    } finally {
      setProgress(null);
    }
  };

  const devicesLink = (
    <Button size="sm" variant="ghost" icon="users" to="/offline/devices">
      {t('offline.devices')}
    </Button>
  );

  if (!state.ready) {
    return (
      <>
        <PageHeader title={t('offline.title')} subtitle={t('offline.subtitle')} actions={devicesLink} />
        <EmptyState icon="offline" title={t('offline.not_ready')} description={t('offline.not_ready_text')} />
      </>
    );
  }

  return (
    <>
      <PageHeader title={t('offline.title')} subtitle={t('offline.subtitle')} actions={devicesLink} />

      <Card>
        <div className="offline-state">
          <Badge tone={state.online ? 'ok' : 'warn'}>{t(state.online ? 'offline.state.online' : 'offline.state.offline')}</Badge>
          <DescriptionList
            items={[
              { label: t('offline.device_code'), value: <span dir="ltr">{state.device?.code ?? '—'}</span> },
              { label: t('offline.last_sync'), value: state.lastSyncAt ? formatDate(state.lastSyncAt, lang, 'datetime') : t('offline.never') },
            ]}
          />
        </div>
        <div className="offline-item__actions">
          <Button icon="send" disabled={state.waiting === 0 || state.sending} onClick={() => void offline.replay()}>
            {t('offline.send_now')}
          </Button>
          <Button icon="offline" variant="ghost" disabled={!state.online || progress !== null} onClick={() => void saveForOffline()}>
            {progress ? t('offline.saving', progress) : t('offline.save')}
          </Button>
        </div>
        <p className="offline-hint">{t('offline.save_hint')}</p>
      </Card>

      <Section aria-label={t('offline.section.review')} title={t('offline.section.review')} description={t('offline.section.review_hint')}>
        {review.length === 0 ? <p className="offline-hint">{t('offline.empty.review')}</p> : review.map((item) => <ReviewItem key={item.id} item={item} />)}
      </Section>

      <Section aria-label={t('offline.section.waiting')} title={t('offline.section.waiting')} description={t('offline.section.waiting_hint')}>
        {waiting.length === 0 ? <p className="offline-hint">{t('offline.empty.waiting')}</p> : waiting.map((item) => <ItemCard key={item.id} item={item} />)}
      </Section>

      <Section aria-label={t('offline.section.sent')} title={t('offline.section.sent')}>
        {sent.length === 0 ? <p className="offline-hint">{t('offline.empty.sent')}</p> : sent.map((item) => <ItemCard key={item.id} item={item} />)}
      </Section>

      <Alert tone="info" title={t('offline.online_only_title')}>
        {t('offline.online_only_text')}
      </Alert>
    </>
  );
}
