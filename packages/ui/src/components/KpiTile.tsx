import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { AppLink } from './AppLink';
import type { Tone } from './Badge';
import { Icon, type IconName } from './Icon';

export interface KpiTileProps {
  /** What is measured: "Encaissé ce mois". */
  label: ReactNode;
  /** The figure: a <Money>, a count. */
  value: ReactNode;
  /** A line under the figure: the comparison, the period, "dont 3 en retard". */
  hint?: ReactNode;
  icon?: IconName;
  /** Colours the icon and the edge. The label still says what the number means. */
  tone?: Tone;
  /** Makes the whole tile a link to the list behind the number. */
  to?: string;
  loading?: boolean;
  className?: string;
}

/** One key figure of a dashboard. */
export function KpiTile({ label, value, hint, icon, tone = 'neutral', to, loading = false, className }: KpiTileProps) {
  const classes = cx('bv-kpi', `bv-tone-${tone}`, to !== undefined && 'bv-kpi--link', className);
  const content = (
    <>
      <div className="bv-kpi__top">
        <span className="bv-kpi__label">{label}</span>
        {icon ? (
          <span className="bv-kpi__icon">
            <Icon name={icon} size={18} />
          </span>
        ) : null}
      </div>
      <div className="bv-kpi__value bv-num" aria-busy={loading || undefined}>
        {loading ? <span className="bv-skeleton bv-skeleton--text" style={{ inlineSize: '60%' }} aria-hidden="true" /> : value}
      </div>
      {hint !== undefined ? <div className="bv-kpi__hint">{hint}</div> : null}
    </>
  );
  if (to !== undefined) {
    return (
      <AppLink to={to} className={classes}>
        {content}
      </AppLink>
    );
  }
  return <div className={classes}>{content}</div>;
}
