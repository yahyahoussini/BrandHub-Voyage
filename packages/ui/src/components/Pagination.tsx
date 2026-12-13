import { useI18n } from '../i18n/I18nProvider';
import { formatNumber } from '../i18n/format';
import { cx } from '../lib/cx';
import { IconButton } from './Button';
import { Select } from './Select';

export interface PaginationProps {
  /** The `total` of the list answer. */
  total: number;
  /** Page size sent to the API. */
  limit: number;
  /** Rows skipped, as sent to the API. */
  offset: number;
  /** Receives the offset of the page to load. */
  onChange: (offset: number) => void;
  /** With pageSizes: receives the new limit (go back to offset 0 yourself). */
  onLimitChange?: (limit: number) => void;
  /** Choices for the page size, e.g. [25, 50, 100]. */
  pageSizes?: ReadonlyArray<number>;
  className?: string;
}

/** "1–50 sur 312" with previous / next, matching the API's limit and offset. Draws nothing when everything fits on one page. */
export function Pagination({ total, limit, offset, onChange, onLimitChange, pageSizes, className }: PaginationProps) {
  const { t, lang } = useI18n();
  if (total <= 0) return null;
  const sizeChoice = pageSizes && onLimitChange ? pageSizes : null;
  if (total <= limit && offset === 0 && !sizeChoice) return null;
  const from = Math.min(offset + 1, total);
  const to = Math.min(offset + limit, total);
  return (
    <nav className={cx('bv-pagination', className)} aria-label={t('common.pagination')}>
      {sizeChoice && onLimitChange ? (
        <Select
          size="sm"
          className="bv-pagination__size"
          aria-label={t('common.page.size')}
          value={String(limit)}
          options={sizeChoice.map((size) => ({ value: String(size), label: t('common.page.per_page', { count: size }) }))}
          onChange={(value) => {
            if (value !== '') onLimitChange(Number(value));
          }}
        />
      ) : null}
      <p className="bv-pagination__range bv-num" aria-live="polite">
        {t('common.range', { from: formatNumber(from, lang), to: formatNumber(to, lang), total: formatNumber(total, lang) })}
      </p>
      <IconButton icon="chevron-start" label={t('common.page.previous')} variant="secondary" disabled={offset <= 0} onClick={() => onChange(Math.max(0, offset - limit))} />
      <IconButton icon="chevron-end" label={t('common.page.next')} variant="secondary" disabled={offset + limit >= total} onClick={() => onChange(offset + limit)} />
    </nav>
  );
}
