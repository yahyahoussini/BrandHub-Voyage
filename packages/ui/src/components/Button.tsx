import type { ButtonHTMLAttributes, MouseEvent, ReactNode, Ref } from 'react';
import { cx } from '../lib/cx';
import { AppLink } from './AppLink';
import { Icon, type IconName } from './Icon';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

const ICON_PX: Record<ButtonSize, number> = { sm: 16, md: 18, lg: 20 };

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  /** primary: the one main action of the screen. Default secondary. */
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner and refuses clicks while the action runs. */
  loading?: boolean;
  /** Leading icon. */
  icon?: IconName;
  trailingIcon?: IconName;
  /** Takes the full width of its container. */
  block?: boolean;
  /** Default 'button', so a button inside a form never submits it by accident. */
  type?: 'button' | 'submit' | 'reset';
  /** Renders a link (through LinkProvider) that looks like the button. */
  to?: string;
  ref?: Ref<HTMLButtonElement>;
  children?: ReactNode;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  icon,
  trailingIcon,
  block = false,
  type = 'button',
  to,
  className,
  disabled,
  children,
  ref,
  ...rest
}: ButtonProps) {
  const classes = cx('bv-btn', `bv-btn--${variant}`, `bv-btn--${size}`, block && 'bv-btn--block', loading && 'is-loading', className);
  const content = (
    <>
      {loading ? <Icon name="loading" size={ICON_PX[size]} /> : icon ? <Icon name={icon} size={ICON_PX[size]} /> : null}
      {children !== undefined && children !== null && children !== false ? <span className="bv-btn__label">{children}</span> : null}
      {trailingIcon ? <Icon name={trailingIcon} size={ICON_PX[size]} /> : null}
    </>
  );

  // A link cannot be disabled: while disabled or busy the same look is drawn as a real disabled button.
  if (to !== undefined && !disabled && !loading) {
    const { onClick, id, title, style, tabIndex } = rest;
    return (
      <AppLink
        to={to}
        className={classes}
        id={id}
        title={title}
        style={style}
        tabIndex={tabIndex}
        aria-label={rest['aria-label']}
        aria-current={rest['aria-current']}
        onClick={onClick as unknown as ((event: MouseEvent<HTMLAnchorElement>) => void) | undefined}
      >
        {content}
      </AppLink>
    );
  }

  return (
    <button {...rest} ref={ref} type={type} className={classes} disabled={disabled || loading} aria-busy={loading || undefined}>
      {content}
    </button>
  );
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'children' | 'aria-label'> {
  icon: IconName;
  /** What the button does: read by screen readers and shown as a tooltip. Required, since there is no visible text. */
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  type?: 'button' | 'submit' | 'reset';
  to?: string;
  ref?: Ref<HTMLButtonElement>;
}

export function IconButton({ icon, label, variant = 'ghost', size = 'md', loading = false, type = 'button', to, className, disabled, ref, ...rest }: IconButtonProps) {
  const classes = cx('bv-btn', 'bv-btn--icon', `bv-btn--${variant}`, `bv-btn--${size}`, loading && 'is-loading', className);
  const glyph = <Icon name={loading ? 'loading' : icon} size={size === 'sm' ? 18 : 20} />;

  if (to !== undefined && !disabled && !loading) {
    return (
      <AppLink to={to} className={classes} aria-label={label} title={rest.title ?? label} id={rest.id}>
        {glyph}
      </AppLink>
    );
  }

  return (
    <button {...rest} ref={ref} type={type} className={classes} disabled={disabled || loading} aria-busy={loading || undefined} aria-label={label} title={rest.title ?? label}>
      {glyph}
    </button>
  );
}
