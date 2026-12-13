import type { KeyboardEvent, ReactNode } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { cx } from '../lib/cx';
import { EmptyState, Skeleton } from './Feedback';

export interface Column<T> {
  /** Unique among the columns. Also the property read from the row when `render` is not given. */
  key: string;
  /** The column title, already translated. Under 720px it becomes the label written before each value. */
  header: string;
  /** What to draw in the cell. Default: the row's property named by `key`, as text. */
  render?: (row: T, index: number) => ReactNode;
  /** Amounts and counts: aligned to the end, tabular figures. */
  numeric?: boolean;
  align?: 'start' | 'center' | 'end';
  /** A CSS width for the column ('120px', '20%'). */
  width?: string;
  /** The value that names the row: under 720px it is drawn first and larger, as the card's title. */
  primary?: boolean;
  /** Under 720px, leave the column out of the card (secondary facts that crowd a phone). */
  hideOnNarrow?: boolean;
  /** Under 720px, draw the value without its label (a row of action buttons). */
  hideLabelOnNarrow?: boolean;
}

export interface TableProps<T> {
  columns: ReadonlyArray<Column<T>>;
  /** undefined while the first load runs. */
  rows: ReadonlyArray<T> | undefined;
  rowKey: (row: T, index: number) => string | number;
  /** Makes each row a target: click, Enter or Space opens it. */
  onRowClick?: (row: T, index: number) => void;
  /** With no rows: placeholder lines. With rows: the old rows stay, dimmed, while the new ones load. */
  loading?: boolean;
  /** Shown when there are no rows. Default: "Aucun élément à afficher". */
  empty?: ReactNode;
  /** Describes the table to screen readers ("Liste des hôtels"). */
  caption?: string;
  /** Highlights one row (the open record). */
  selectedKey?: string | number | null;
  /** Tighter rows for long, dense lists (rooming, manifests). */
  dense?: boolean;
  /** A last row under the body: totals. Give <tr><td>…</td></tr> elements. */
  footer?: ReactNode;
  className?: string;
}

function cellValue<T>(row: T, column: Column<T>, index: number): ReactNode {
  if (column.render) return column.render(row, index);
  const value = (row as Record<string, unknown>)[column.key];
  if (value === null || value === undefined || value === '') return '—';
  return typeof value === 'string' || typeof value === 'number' ? value : String(value);
}

/** Rows and columns on wide screens; under 720px each row becomes a card with "label: value" lines. */
export function Table<T>({ columns, rows, rowKey, onRowClick, loading = false, empty, caption, selectedKey, dense = false, footer, className }: TableProps<T>) {
  const { t } = useI18n();
  const firstLoad = loading && (rows === undefined || rows.length === 0);
  const list = rows ?? [];
  const isEmpty = !loading && list.length === 0;

  const cellClass = (column: Column<T>) =>
    cx(
      'bv-table__cell',
      (column.numeric || column.align === 'end') && 'bv-table__cell--end',
      column.align === 'center' && 'bv-table__cell--center',
      column.numeric && 'bv-num',
      column.primary && 'bv-table__cell--primary',
      column.hideOnNarrow && 'bv-table__cell--wide-only',
      column.hideLabelOnNarrow && 'bv-table__cell--bare',
    );

  const onRowKey = (event: KeyboardEvent<HTMLTableRowElement>, row: T, index: number) => {
    // Only when the row itself has the focus: Enter on a button inside the row belongs to that button.
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onRowClick?.(row, index);
    }
  };

  return (
    <div className={cx('bv-table-wrap', className)}>
      {/* The ARIA roles keep the table a table for screen readers when the narrow layout turns its parts into blocks. */}
      <table role="table" className={cx('bv-table', dense && 'bv-table--dense', onRowClick && 'bv-table--clickable')} aria-busy={loading || undefined}>
        {caption ? <caption className="bv-sr-only">{caption}</caption> : null}
        <thead role="rowgroup">
          <tr role="row">
            {columns.map((column) => (
              <th key={column.key} role="columnheader" scope="col" className={cellClass(column)} style={column.width ? { inlineSize: column.width } : undefined}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className={cx(loading && !firstLoad && 'is-stale')}>
          {firstLoad
            ? Array.from({ length: 5 }, (_, index) => (
                <tr key={`loading-${index}`} role="row" className="bv-table__row bv-table__row--placeholder">
                  {columns.map((column) => (
                    <td key={column.key} role="cell" className={cellClass(column)} data-label={column.header}>
                      <Skeleton width={column.primary ? '70%' : '50%'} />
                    </td>
                  ))}
                </tr>
              ))
            : list.map((row, index) => {
                const key = rowKey(row, index);
                return (
                  <tr
                    key={key}
                    role="row"
                    className={cx('bv-table__row', selectedKey !== undefined && selectedKey !== null && key === selectedKey && 'is-selected')}
                    aria-selected={selectedKey !== undefined && selectedKey !== null ? key === selectedKey : undefined}
                    {...(onRowClick ? { tabIndex: 0, onClick: () => onRowClick(row, index), onKeyDown: (event: KeyboardEvent<HTMLTableRowElement>) => onRowKey(event, row, index) } : {})}
                  >
                    {columns.map((column) => (
                      <td key={column.key} role="cell" className={cellClass(column)} data-label={column.header}>
                        {cellValue(row, column, index)}
                      </td>
                    ))}
                  </tr>
                );
              })}
          {isEmpty ? (
            <tr role="row" className="bv-table__row bv-table__row--empty">
              <td role="cell" colSpan={columns.length} className="bv-table__cell bv-table__cell--bare">
                {empty ?? <EmptyState compact title={t('common.empty')} />}
              </td>
            </tr>
          ) : null}
        </tbody>
        {footer ? (
          <tfoot role="rowgroup" className="bv-table__foot">
            {footer}
          </tfoot>
        ) : null}
      </table>
      {firstLoad ? (
        <span className="bv-sr-only" role="status">
          {t('common.loading')}
        </span>
      ) : null}
    </div>
  );
}
