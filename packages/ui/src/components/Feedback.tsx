import type { CSSProperties, ReactNode } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { cx } from '../lib/cx';
import { Icon, type IconName } from './Icon';

export interface SpinnerProps {
  /** px. Default 20. */
  size?: number;
  /** Read by screen readers. Default "Chargement…". Pass '' when a visible text beside it already says so. */
  label?: string;
  className?: string;
}

export function Spinner({ size = 20, label, className }: SpinnerProps) {
  const { t } = useI18n();
  const text = label ?? t('common.loading');
  return (
    <span className={cx('bv-spinner', className)} role={text ? 'status' : undefined}>
      <Icon name="loading" size={size} />
      {text ? <span className="bv-sr-only">{text}</span> : null}
    </span>
  );
}

export interface SkeletonProps {
  /** 'text': lines of text · 'block': one rectangle (a card, a tile). Default 'text'. */
  variant?: 'text' | 'block';
  /** Number of text lines. Default 1. */
  lines?: number;
  /** CSS size, e.g. '60%' or 240. */
  width?: number | string;
  height?: number | string;
  className?: string;
}

/** A grey placeholder with the shape of what is loading. Hidden from screen readers: pair it with a status text when alone. */
export function Skeleton({ variant = 'text', lines = 1, width, height, className }: SkeletonProps) {
  const style: CSSProperties = { inlineSize: width, blockSize: height };
  if (variant === 'block') return <span className={cx('bv-skeleton', 'bv-skeleton--block', className)} style={style} aria-hidden="true" />;
  return (
    <span className={cx('bv-skeleton-lines', className)} aria-hidden="true">
      {Array.from({ length: Math.max(1, lines) }, (_, index) => (
        // The last of several lines is shorter, like the end of a paragraph.
        <span key={index} className="bv-skeleton bv-skeleton--text" style={lines > 1 && index === lines - 1 ? { ...style, inlineSize: '60%' } : style} />
      ))}
    </span>
  );
}

export interface EmptyStateProps {
  /** What is missing, in a few words: "Aucun hôtel pour l'instant". */
  title: ReactNode;
  /** What to do about it. */
  description?: ReactNode;
  icon?: IconName;
  /** Usually one Button that creates the first item. */
  action?: ReactNode;
  /** Less padding, for use inside a card or a table. */
  compact?: boolean;
  className?: string;
}

export function EmptyState({ title, description, icon = 'inbox', action, compact = false, className }: EmptyStateProps) {
  return (
    <div className={cx('bv-empty', compact && 'bv-empty--compact', className)}>
      <span className="bv-empty__icon">
        <Icon name={icon} size={compact ? 24 : 32} />
      </span>
      <p className="bv-empty__title">{title}</p>
      {description !== undefined ? <p className="bv-empty__description">{description}</p> : null}
      {action !== undefined ? <div className="bv-empty__action">{action}</div> : null}
    </div>
  );
}

export type AlertTone = 'info' | 'ok' | 'warn' | 'danger';

export interface AlertProps {
  tone?: AlertTone;
  /** A bold first line. */
  title?: ReactNode;
  children?: ReactNode;
  /** Buttons under the text ("Réessayer"). */
  actions?: ReactNode;
  /** Shows a close button. */
  onDismiss?: () => void;
  className?: string;
}

const ALERT_ICON: Record<AlertTone, IconName> = { info: 'info', ok: 'success', warn: 'warning', danger: 'alert' };

/** A message that stays in the page: a rule to know, a problem with the record, a failed load. danger and warn are announced at once. */
export function Alert({ tone = 'info', title, children, actions, onDismiss, className }: AlertProps) {
  const { t } = useI18n();
  return (
    <div className={cx('bv-alert', `bv-tone-${tone}`, className)} role={tone === 'danger' || tone === 'warn' ? 'alert' : 'status'}>
      <span className="bv-alert__icon">
        <Icon name={ALERT_ICON[tone]} size={20} />
      </span>
      <div className="bv-alert__body">
        {title !== undefined ? <p className="bv-alert__title">{title}</p> : null}
        {children !== undefined ? <div className="bv-alert__text">{children}</div> : null}
        {actions !== undefined ? <div className="bv-alert__actions">{actions}</div> : null}
      </div>
      {onDismiss ? (
        <button type="button" className="bv-alert__close" aria-label={t('common.close')} onClick={onDismiss}>
          <Icon name="close" size={16} />
        </button>
      ) : null}
    </div>
  );
}
