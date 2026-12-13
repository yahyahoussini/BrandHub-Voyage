import { useI18n } from '../i18n/I18nProvider';
import { formatDate, parseDateValue, type DateFormat, type DateValue } from '../i18n/format';
import { cx } from '../lib/cx';

export interface DateTextProps {
  /** 'YYYY-MM-DD' (a calendar day), an ISO instant, a Date or a timestamp. Empty values are drawn as "—". */
  value: DateValue;
  /** date "10 fév. 2027" (default) · long "mercredi 10 février 2027" · short "10/02/2027" · datetime · time · month · weekday */
  format?: DateFormat;
  className?: string;
}

/** A date or a moment in the reader's language. Arabic keeps Western digits. */
export function DateText({ value, format = 'date', className }: DateTextProps) {
  const { lang } = useI18n();
  const date = parseDateValue(value);
  if (!date) return <span className={cx('bv-date', className)}>—</span>;
  const machine = typeof value === 'string' ? value : date.toISOString();
  return (
    <time dateTime={machine} className={cx('bv-date', 'bv-num', className)}>
      {formatDate(value, lang, format)}
    </time>
  );
}
