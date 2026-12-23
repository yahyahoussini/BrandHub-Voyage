// Journal lines in words: who did what, when, from where, and what the line carries beside its action.
// Used by the journal page and by an agency's page (its last lines).
import type { ReactNode } from 'react';
import { AGENCY_STATUSES, formatMoney } from '@voyage/shared';
import { AppLink, DateText, Table, enumKey, formatDate, formatNumber, useI18n, type Column } from '@voyage/ui';
import type { JournalLine } from '../pages/journal/data';
import { SUBSCRIPTION_STATUSES, subscriptionStatusKey } from './status';

type Translate = ReturnType<typeof useI18n>['t'];
type Detail = Record<string, unknown>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === 'string' && (list as readonly string[]).includes(value);

/** The action as the dictionary names it, else as the server does (an action added later still shows). */
export function actionLabel(action: string, t: Translate, has: (key: string) => boolean): string {
  const key = `journal.action.${action}`;
  return has(key) ? t(key) : action;
}

/** The agency a line is about, when it says so: the target itself, or the agency of a subscription. */
export function agencyOf(line: JournalLine): string | null {
  if (line.target_type === 'agency' && line.target_id) return line.target_id;
  const id = line.detail.agency_id;
  return typeof id === 'string' ? id : null;
}

/** What came through the shared back office's door has no administrator here: the line carries that door's name. */
function doorOf(line: JournalLine): string | null {
  return line.admin_id === null && typeof line.detail?.by === 'string' ? line.detail.by : null;
}

function useDetailWords(line: JournalLine) {
  const { t, lang, has } = useI18n();
  const ofSubscription = line.action.startsWith('subscription.');

  const keyWord = (key: string): string => (has(`journal.key.${key}`) ? t(`journal.key.${key}`) : key);

  const valueWord = (key: string, value: unknown, currency: string): string => {
    if (value === null || value === undefined || value === '') return t('journal.empty_value');
    if (typeof value === 'boolean') return t(value ? 'common.yes' : 'common.no');
    if (key === 'price_minor' && typeof value === 'number') return formatMoney(value, currency);
    if (typeof value === 'number') return formatNumber(value, lang);
    if (Array.isArray(value)) return formatNumber(value.length, lang);
    if (typeof value === 'object') return JSON.stringify(value);
    const text = String(value);
    if (DAY.test(text)) return formatDate(text, lang);
    if (key === 'status' || key === 'previous_status') {
      if (ofSubscription && isOneOf(SUBSCRIPTION_STATUSES, text)) return t(subscriptionStatusKey(text));
      if (isOneOf(AGENCY_STATUSES, text)) return t(enumKey('agency_status', text));
    }
    if (key === 'billing_period' || key === 'reason') {
      const word = `journal.value.${text}`;
      if (has(word)) return t(word);
    }
    return text;
  };

  return { t, keyWord, valueWord };
}

/** What the line carries: the reason, what changed from what to what, the counts. Technical ids are left out. */
export function JournalDetail({ line }: { line: JournalLine }) {
  const { t, keyWord, valueWord } = useDetailWords(line);
  const detail: Detail = line.detail ?? {};
  const currency = typeof detail.currency === 'string' ? detail.currency : 'MAD';
  const items: ReactNode[] = [];

  for (const [key, value] of Object.entries(detail)) {
    if (key.endsWith('_id') || key.endsWith('_ids') || key === 'changes' || (key === 'by' && doorOf(line) !== null)) continue;
    // The currency is written with the price it belongs to.
    if (key === 'currency' && 'price_minor' in detail) continue;
    items.push(<li key={key}>{t('journal.pair', { key: keyWord(key), value: valueWord(key, value, currency) })}</li>);
  }

  const changes = detail.changes;
  if (typeof changes === 'object' && changes !== null) {
    const changed = changes as Record<string, { from?: unknown; to?: unknown }>;
    const changedCurrency = typeof changed.currency?.to === 'string' ? changed.currency.to : currency;
    for (const [field, change] of Object.entries(changed)) {
      items.push(
        <li key={`changes.${field}`}>
          {t('journal.change', { key: keyWord(field), from: valueWord(field, change?.from, changedCurrency), to: valueWord(field, change?.to, changedCurrency) })}
        </li>,
      );
    }
  }

  if (items.length === 0) return null;
  return <ul className="con-detail">{items}</ul>;
}

export function JournalTable({ lines, loading, empty, showAgencyLink = true }: { lines: JournalLine[] | undefined; loading?: boolean; empty?: ReactNode; showAgencyLink?: boolean }) {
  const { t, has } = useI18n();
  const columns: Column<JournalLine>[] = [
    { key: 'at', header: t('journal.col.at'), render: (line) => <DateText value={line.at} format="datetime" />, width: '11rem' },
    {
      key: 'admin',
      header: t('journal.col.admin'),
      render: (line) => line.admin_full_name ?? doorOf(line) ?? (line.admin_email ? <span dir="ltr">{line.admin_email}</span> : <span className="bv-muted">{t('journal.no_admin')}</span>),
    },
    { key: 'action', header: t('journal.col.action'), primary: true, render: (line) => actionLabel(line.action, t, has) },
    {
      key: 'detail',
      header: t('journal.col.detail'),
      render: (line) => {
        const agencyId = showAgencyLink ? agencyOf(line) : null;
        return (
          <div className="bv-stack bv-stack--sm">
            <JournalDetail line={line} />
            {agencyId ? <AppLink to={`/agencies/${agencyId}`}>{t('journal.open_agency')}</AppLink> : null}
          </div>
        );
      },
    },
    { key: 'ip', header: t('journal.col.ip'), hideOnNarrow: true, render: (line) => (line.ip ? <span dir="ltr">{line.ip}</span> : null) },
  ];
  return <Table columns={columns} rows={lines} rowKey={(line) => line.id} loading={loading} empty={empty} caption={t('journal.title')} />;
}
