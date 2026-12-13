import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { Icon, type IconName } from './Icon';

/** ok: paid, confirmed, verified · warn: balance due, option, pending · danger: overdue, blocked, bounced, cancelled · info: neutral-positive facts · paper: cheques and LCN · supplier: suppliers, costs · neutral: drafts, closed things. */
export type Tone = 'ok' | 'warn' | 'danger' | 'info' | 'paper' | 'supplier' | 'neutral';

export interface StatusPillProps {
  tone: Tone;
  /** The status in words. Required: a colour never speaks alone. */
  children: ReactNode;
  icon?: IconName;
  /** A stronger, filled look for the one status that matters most on the screen. */
  solid?: boolean;
  className?: string;
}

/** A status as a fully round pill: a coloured dot (or icon) and always its word. */
export function StatusPill({ tone, children, icon, solid = false, className }: StatusPillProps) {
  return (
    <span className={cx('bv-pill', `bv-tone-${tone}`, solid && 'bv-pill--solid', className)}>
      {icon ? <Icon name={icon} size={14} /> : <span className="bv-pill__dot" aria-hidden="true" />}
      <span>{children}</span>
    </span>
  );
}

export interface BadgeProps {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}

/** A small label or count beside something else: "3", "Nouveau", "Siège". */
export function Badge({ tone = 'neutral', children, className }: BadgeProps) {
  return <span className={cx('bv-badge', `bv-tone-${tone}`, className)}>{children}</span>;
}
