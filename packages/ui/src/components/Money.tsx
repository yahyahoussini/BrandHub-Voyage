import { formatMoney } from '@voyage/shared';
import { cx } from '../lib/cx';

export interface MoneyProps {
  /** The amount in minor units (centimes). null and undefined are drawn as "—". */
  minor: number | null | undefined;
  /** 3-letter code. 'MAD' is written "DH". Default 'MAD'. */
  currency?: string;
  /** false drops the centimes: "1 250 DH" (dashboards). Default true. */
  decimals?: boolean;
  /** Colours the amount: 'danger' for overdue or negative, 'ok' for paid, 'muted' for secondary amounts. */
  tone?: 'default' | 'ok' | 'warn' | 'danger' | 'muted';
  /** Writes a "+" before positive amounts (differences, movements). */
  signed?: boolean;
  /** Bold: the total of a document. */
  strong?: boolean;
  className?: string;
}

/** An amount as the product writes it everywhere: "1 250,00 DH", tabular figures, never broken over two lines. */
export function Money({ minor, currency = 'MAD', decimals = true, tone = 'default', signed = false, strong = false, className }: MoneyProps) {
  const text = formatMoney(minor, currency, { decimals });
  const plus = signed && typeof minor === 'number' && minor > 0 ? '+' : '';
  return (
    // dir="ltr": digits, separators and the currency keep their order inside Arabic text.
    <span dir="ltr" className={cx('bv-money', 'bv-num', tone !== 'default' && `bv-money--${tone}`, strong && 'bv-money--strong', className)}>
      {plus}
      {text}
    </span>
  );
}
