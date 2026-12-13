import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from '../lib/cx';

export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  /** A heading inside the card. */
  title?: ReactNode;
  /** A quieter line under the title. */
  subtitle?: ReactNode;
  /** Buttons at the end of the heading row. */
  actions?: ReactNode;
  /** Inner spacing. 'none' for a card that holds a Table edge to edge. Default 'md'. */
  padding?: 'none' | 'sm' | 'md';
  /** A soft blue ground: a panel that summarises or highlights. */
  soft?: boolean;
  footer?: ReactNode;
  children?: ReactNode;
}

/** A white surface with a 14px radius and a 1px line. */
export function Card({ title, subtitle, actions, padding = 'md', soft = false, footer, className, children, ...rest }: CardProps) {
  const hasHeader = title !== undefined || actions !== undefined;
  return (
    <section {...rest} className={cx('bv-card', `bv-card--pad-${padding}`, soft && 'bv-card--soft', className)}>
      {hasHeader ? (
        <header className="bv-card__header">
          <div className="bv-card__titles">
            {title !== undefined ? <h3 className="bv-card__title">{title}</h3> : null}
            {subtitle !== undefined ? <p className="bv-card__subtitle">{subtitle}</p> : null}
          </div>
          {actions !== undefined ? <div className="bv-card__actions">{actions}</div> : null}
        </header>
      ) : null}
      {children !== undefined ? <div className="bv-card__body">{children}</div> : null}
      {footer !== undefined ? <footer className="bv-card__footer">{footer}</footer> : null}
    </section>
  );
}

export interface SectionProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}

/** A titled part of a page, without a surface of its own: the heading, then cards, a table or a form. */
export function Section({ title, description, actions, className, children, ...rest }: SectionProps) {
  return (
    <section {...rest} className={cx('bv-section', className)}>
      <header className="bv-section__header">
        <div className="bv-section__titles">
          <h2 className="bv-section__title">{title}</h2>
          {description !== undefined ? <p className="bv-section__description">{description}</p> : null}
        </div>
        {actions !== undefined ? <div className="bv-section__actions">{actions}</div> : null}
      </header>
      {children}
    </section>
  );
}
