// A button that opens a short list of actions (the "⋮" of a table row, "Actions" of a page, the user menu).
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../lib/cx';
import { useOutsidePress, usePopoverPosition } from '../lib/dom';
import { AppLink } from './AppLink';
import type { ButtonSize, ButtonVariant } from './Button';
import { Icon, type IconName } from './Icon';

export interface MenuAction {
  type?: 'action';
  id: string;
  label: string;
  icon?: IconName;
  /** Called when chosen. The menu closes first. */
  onSelect?: () => void;
  /** Navigates instead (through LinkProvider). */
  to?: string;
  /** danger: an action that destroys or cancels. */
  tone?: 'default' | 'danger';
  disabled?: boolean;
  /** Draws a check mark: the current choice among several (language). */
  checked?: boolean;
  /** Leaves the line out (an action the user may not do). */
  hidden?: boolean;
}

export interface MenuSeparator {
  type: 'separator';
}

export interface MenuHeading {
  type: 'heading';
  label: string;
}

export type MenuItem = MenuAction | MenuSeparator | MenuHeading;

export interface MenuProps {
  items: ReadonlyArray<MenuItem>;
  /** Names the button: its text, or its accessible name when only an icon shows. */
  label: string;
  /** Default 'more-vertical' when the label is hidden. */
  icon?: IconName;
  /** true (default): only the icon shows. false: icon + label, like a Button. */
  iconOnly?: boolean;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Which edge of the button the list lines up with, in reading direction. Default 'end'. */
  align?: 'start' | 'end';
  /** Replaces the inside of the button (an avatar and a name). `label` stays the accessible name. */
  trigger?: ReactNode;
  disabled?: boolean;
  className?: string;
}

function isAction(item: MenuItem): item is MenuAction {
  return item.type === undefined || item.type === 'action';
}

export function Menu({ items, label, icon, iconOnly = true, variant = 'ghost', size = 'md', align = 'end', trigger, disabled = false, className }: MenuProps) {
  const auto = useId();
  const menuId = `${auto}-menu`;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const focusLast = useRef(false);
  const position = usePopoverPosition(buttonRef, open, { align, maxHeight: 420 });

  const visible = items.filter((item) => !isAction(item) || !item.hidden);
  const hasActions = visible.some(isAction);

  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  };
  useOutsidePress([buttonRef, listRef], open, () => close(false));

  const stops = () => Array.from(listRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])') ?? []);

  // Once the list is placed, focus moves into it: first line, or last when opened with ArrowUp.
  const placed = position !== null;
  useEffect(() => {
    if (!open || !placed) return;
    const list = stops();
    (focusLast.current ? list[list.length - 1] : list[0])?.focus();
  }, [open, placed]);

  const onListKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = stops();
    const index = list.indexOf(document.activeElement as HTMLElement);
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        list[(index + 1) % list.length]?.focus();
        break;
      case 'ArrowUp':
        event.preventDefault();
        list[index <= 0 ? list.length - 1 : index - 1]?.focus();
        break;
      case 'Home':
        event.preventDefault();
        list[0]?.focus();
        break;
      case 'End':
        event.preventDefault();
        list[list.length - 1]?.focus();
        break;
      case 'Escape':
        // Handled here: a surrounding Modal must stay open.
        event.preventDefault();
        event.stopPropagation();
        close(true);
        break;
      case 'Tab':
        event.preventDefault();
        close(true);
        break;
      default:
        break;
    }
  };

  const openWith = (last: boolean) => {
    focusLast.current = last;
    setOpen(true);
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        id={`${auto}-button`}
        className={cx('bv-btn', `bv-btn--${variant}`, `bv-btn--${size}`, iconOnly && !trigger && 'bv-btn--icon', trigger !== undefined && 'bv-btn--custom', className)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={iconOnly || trigger !== undefined ? label : undefined}
        title={iconOnly && trigger === undefined ? label : undefined}
        disabled={disabled || !hasActions}
        onClick={() => (open ? close(false) : openWith(false))}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            openWith(event.key === 'ArrowUp');
          }
        }}
      >
        {trigger !== undefined ? (
          trigger
        ) : (
          <>
            <Icon name={icon ?? (iconOnly ? 'more-vertical' : 'chevron-down')} size={size === 'sm' ? 18 : 20} />
            {iconOnly ? null : <span className="bv-btn__label">{label}</span>}
          </>
        )}
      </button>
      {open && position
        ? createPortal(
            <div ref={listRef} id={menuId} role="menu" aria-labelledby={`${auto}-button`} className="bv-popover bv-menu" style={position} onKeyDown={onListKey}>
              {visible.map((item, index) => {
                if (item.type === 'separator') return <div key={`separator-${index}`} role="separator" className="bv-menu__separator" />;
                if (item.type === 'heading') {
                  return (
                    <div key={`heading-${index}`} role="presentation" className="bv-menu__heading">
                      {item.label}
                    </div>
                  );
                }
                const content = (
                  <>
                    {item.icon ? <Icon name={item.icon} size={18} /> : null}
                    <span className="bv-menu__label">{item.label}</span>
                    {item.checked ? <Icon name="check" size={16} /> : null}
                  </>
                );
                const itemClass = cx('bv-menu__item', item.tone === 'danger' && 'bv-menu__item--danger');
                const role = item.checked !== undefined ? 'menuitemradio' : 'menuitem';
                if (item.to !== undefined && !item.disabled) {
                  return (
                    <AppLink
                      key={item.id}
                      to={item.to}
                      role={role}
                      tabIndex={-1}
                      className={itemClass}
                      aria-checked={item.checked}
                      onClick={() => {
                        setOpen(false);
                        item.onSelect?.();
                      }}
                    >
                      {content}
                    </AppLink>
                  );
                }
                return (
                  <button
                    key={item.id}
                    type="button"
                    role={role}
                    tabIndex={-1}
                    className={itemClass}
                    aria-checked={item.checked}
                    aria-disabled={item.disabled || undefined}
                    onClick={() => {
                      if (item.disabled) return;
                      close(true);
                      item.onSelect?.();
                    }}
                  >
                    {content}
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
