import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { AppLink } from './AppLink';
import { Icon } from './Icon';

export interface PageHeaderProps {
  /** The page's one <h1>. */
  title: ReactNode;
  subtitle?: ReactNode;
  /** A link back to the list this page belongs to. */
  back?: { to: string; label: string };
  /** Buttons at the end: one primary action at most. */
  actions?: ReactNode;
  /** Shown beside the title: a StatusPill, a reference. */
  meta?: ReactNode;
  /** A second row under the title: Tabs or filters. */
  children?: ReactNode;
  className?: string;
}

/** The top of every page: one per page, no breadcrumb. */
export function PageHeader({ title, subtitle, back, actions, meta, children, className }: PageHeaderProps) {
  return (
    <header className={cx('bv-page-header', className)}>
      {back ? (
        <AppLink to={back.to} className="bv-page-header__back">
          <Icon name="arrow-start" size={16} />
          <span>{back.label}</span>
        </AppLink>
      ) : null}
      <div className="bv-page-header__row">
        <div className="bv-page-header__titles">
          <div className="bv-page-header__heading">
            <h1 className="bv-page-header__title">{title}</h1>
            {meta !== undefined ? <div className="bv-page-header__meta">{meta}</div> : null}
          </div>
          {subtitle !== undefined ? <p className="bv-page-header__subtitle">{subtitle}</p> : null}
        </div>
        {actions !== undefined ? <div className="bv-page-header__actions">{actions}</div> : null}
      </div>
      {children !== undefined ? <div className="bv-page-header__extra">{children}</div> : null}
    </header>
  );
}
