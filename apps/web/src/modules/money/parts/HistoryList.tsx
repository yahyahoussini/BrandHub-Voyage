import { DateText } from '@voyage/ui';
import { useI18n } from '../../../core/i18n';
import type { HistoryLine } from '../data/common';

/** The journal of a record (a receipt, a refund): who did what, when. The summaries are the server's own sentences. */
export function HistoryList({ lines }: { lines: HistoryLine[] }) {
  const { t } = useI18n();
  if (lines.length === 0) return null;
  return (
    <section className="bv-stack bv-stack--sm">
      <h3 className="money-heading">{t('money.history')}</h3>
      <ul className="money-list">
        {lines.map((line, index) => (
          <li key={`${line.at}-${index}`} className="money-list__item">
            <span>
              {line.summary ?? line.action}
              <span className="money-sub">{line.user_name ?? '—'}</span>
            </span>
            <DateText value={line.at} format="datetime" />
          </li>
        ))}
      </ul>
    </section>
  );
}
