// Modal and Drawer share one overlay: drawn in a portal over a dimmed page, focus kept inside, Escape and a press
// on the dimmed area close it, focus goes back where it was. Several can be stacked (a confirmation over a form).
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n/I18nProvider';
import { cx } from '../lib/cx';
import { focusableIn, isTopOverlay, popOverlay, pushOverlay } from '../lib/dom';
import { IconButton } from './Button';

interface OverlayProps {
  open: boolean;
  onClose: () => void;
  /** false: only the buttons inside close it (a step that must be answered, a running save). */
  dismissable: boolean;
  role: 'dialog' | 'alertdialog';
  overlayClassName: string;
  panelClassName: string;
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  initialFocus?: RefObject<HTMLElement | null>;
  children?: ReactNode;
}

function Overlay({ open, onClose, dismissable, role, overlayClassName, panelClassName, title, description, footer, initialFocus, children }: OverlayProps) {
  const { t } = useI18n();
  const auto = useId();
  const titleId = `${auto}-title`;
  const descriptionId = `${auto}-description`;
  const panelRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const latest = useRef({ onClose, dismissable });
  latest.current = { onClose, dismissable };

  useEffect(() => {
    if (!open) return;
    const token = Symbol('overlay');
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pushOverlay(token);

    const panel = panelRef.current;
    const wanted = initialFocus?.current ?? panel?.querySelector<HTMLElement>('[data-autofocus]') ?? (bodyRef.current ? focusableIn(bodyRef.current)[0] : undefined) ?? panel;
    wanted?.focus();

    const onKey = (event: globalThis.KeyboardEvent) => {
      // A control inside (picker, menu) that used Escape for itself has marked the event as handled.
      if (event.key !== 'Escape' || event.defaultPrevented || !isTopOverlay(token)) return;
      if (latest.current.dismissable) {
        event.preventDefault();
        latest.current.onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      popOverlay(token);
      if (previous && document.contains(previous)) previous.focus();
    };
  }, [open, initialFocus]);

  if (!open) return null;

  const trapTab = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const panel = panelRef.current;
    if (!panel) return;
    const current = document.activeElement;
    // Focus sitting in a popover that belongs to this dialog (drawn in its own portal) is that popover's business.
    if (current instanceof HTMLElement && current !== panel && !panel.contains(current)) return;
    const stops = focusableIn(panel);
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (!first || !last) {
      event.preventDefault();
      return;
    }
    if (event.shiftKey && (current === first || current === panel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && current === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    <div
      className={cx('bv-overlay', overlayClassName)}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && dismissable) onClose();
      }}
    >
      <div
        ref={panelRef}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={panelClassName}
        onKeyDown={trapTab}
      >
        <header className="bv-dialog__header">
          <div className="bv-dialog__titles">
            <h2 id={titleId} className="bv-dialog__title">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="bv-dialog__description">
                {description}
              </p>
            ) : null}
          </div>
          {dismissable ? <IconButton icon="close" label={t('common.close')} onClick={onClose} className="bv-dialog__close" /> : null}
        </header>
        {children !== undefined && children !== null && children !== false ? (
          <div ref={bodyRef} className="bv-dialog__body">
            {children}
          </div>
        ) : null}
        {footer ? <footer className="bv-dialog__footer">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl';

export interface ModalProps {
  open: boolean;
  /** Called by the close button, Escape and a press outside. */
  onClose: () => void;
  title: ReactNode;
  /** One quieter line under the title. */
  description?: ReactNode;
  /** sm 420px (questions), md 560px (short forms, default), lg 760px, xl 1000px. Full width on phones. */
  size?: ModalSize;
  /** The action row, usually <Button>Annuler</Button><Button variant="primary">Enregistrer</Button>. */
  footer?: ReactNode;
  /** false while closing would lose work: Escape, the outside press and the close button are switched off. Default true. */
  dismissable?: boolean;
  /** Gets focus on opening. Default: the element marked data-autofocus, else the first control of the body. */
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
  children: ReactNode;
}

export function Modal({ open, onClose, title, description, size = 'md', footer, dismissable = true, initialFocus, className, children }: ModalProps) {
  return (
    <Overlay
      open={open}
      onClose={onClose}
      dismissable={dismissable}
      role="dialog"
      overlayClassName="bv-overlay--modal"
      panelClassName={cx('bv-dialog', 'bv-modal', `bv-modal--${size}`, className)}
      title={title}
      description={description}
      footer={footer}
      initialFocus={initialFocus}
    >
      {children}
    </Overlay>
  );
}

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  /** The edge it slides from, in reading direction. Default 'end'. */
  side?: 'start' | 'end';
  /** sm 320px, md 440px (default), lg 640px. Never wider than the screen. */
  size?: 'sm' | 'md' | 'lg';
  footer?: ReactNode;
  dismissable?: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
  children: ReactNode;
}

/** A panel on the side for something read or edited next to the page (a record's detail, filters, the navigation on phones). */
export function Drawer({ open, onClose, title, description, side = 'end', size = 'md', footer, dismissable = true, initialFocus, className, children }: DrawerProps) {
  return (
    <Overlay
      open={open}
      onClose={onClose}
      dismissable={dismissable}
      role="dialog"
      overlayClassName={cx('bv-overlay--drawer', `bv-overlay--${side}`)}
      panelClassName={cx('bv-dialog', 'bv-drawer', `bv-drawer--${size}`, `bv-drawer--${side}`, className)}
      title={title}
      description={description}
      footer={footer}
      initialFocus={initialFocus}
    >
      {children}
    </Overlay>
  );
}

export interface AlertDialogProps extends Omit<ModalProps, 'size' | 'children'> {
  children?: ReactNode;
}

/** The overlay of ConfirmDialog: announced as a question that waits for an answer. */
export function AlertDialogFrame({ open, onClose, title, description, footer, dismissable = true, initialFocus, className, children }: AlertDialogProps) {
  return (
    <Overlay
      open={open}
      onClose={onClose}
      dismissable={dismissable}
      role="alertdialog"
      overlayClassName="bv-overlay--modal"
      panelClassName={cx('bv-dialog', 'bv-modal', 'bv-modal--sm', className)}
      title={title}
      description={description}
      footer={footer}
      initialFocus={initialFocus}
    >
      {children}
    </Overlay>
  );
}
