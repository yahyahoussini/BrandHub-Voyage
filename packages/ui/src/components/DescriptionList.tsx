import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

export interface DescriptionItem {
  label: ReactNode;
  /** null, undefined and '' are drawn as "—". */
  value: ReactNode;
  /** Takes the full width (an address, notes). */
  wide?: boolean;
  /** Leaves the pair out. */
  hidden?: boolean;
}

export interface DescriptionListProps {
  items: ReadonlyArray<DescriptionItem>;
  /** Pairs side by side on wide screens. One column on phones. Default 2. */
  columns?: 1 | 2 | 3;
  /** 'stacked': label above value (default). 'inline': label and value on one line, value at the end (totals, summaries). */
  layout?: 'stacked' | 'inline';
  className?: string;
}

/** The facts of a record as label / value pairs. */
export function DescriptionList({ items, columns = 2, layout = 'stacked', className }: DescriptionListProps) {
  return (
    <dl className={cx('bv-dl', `bv-dl--${columns}`, `bv-dl--${layout}`, className)}>
      {items
        .filter((item) => !item.hidden)
        .map((item, index) => (
          <div key={index} className={cx('bv-dl__item', item.wide && 'bv-dl__item--wide')}>
            <dt className="bv-dl__label">{item.label}</dt>
            <dd className="bv-dl__value">{item.value === null || item.value === undefined || item.value === '' ? '—' : item.value}</dd>
          </div>
        ))}
    </dl>
  );
}
