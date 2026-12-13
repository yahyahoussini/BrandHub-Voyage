// Small DOM helpers shared by the overlays (Modal, Drawer, Menu, AsyncSelect).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** What Tab can reach inside an element, in order. */
export function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.hasAttribute('inert') && el.getClientRects().length > 0);
}

// Open overlays, the last one on top. Escape and the page scroll lock belong to the stack, not to one overlay.
const overlayStack: symbol[] = [];

export function pushOverlay(id: symbol): void {
  overlayStack.push(id);
  if (overlayStack.length === 1) document.body.style.overflow = 'hidden';
}

export function popOverlay(id: symbol): void {
  const index = overlayStack.lastIndexOf(id);
  if (index >= 0) overlayStack.splice(index, 1);
  if (overlayStack.length === 0) document.body.style.overflow = '';
}

export function isTopOverlay(id: symbol): boolean {
  return overlayStack[overlayStack.length - 1] === id;
}

export interface PopoverOptions {
  /** Which edge of the anchor the popover lines up with. */
  align?: 'start' | 'end';
  /** Give the popover the anchor's width (pickers). */
  matchWidth?: boolean;
  /** Tallest the popover may be, in px. */
  maxHeight?: number;
}

const GAP = 4;
const EDGE = 8;

/**
 * Where to draw a popover that lives in a portal: fixed to the viewport, under its anchor (above when there is
 * no room), following scroll and resize. Returns null until the first measure.
 */
export function usePopoverPosition(anchor: RefObject<HTMLElement | null>, open: boolean, options: PopoverOptions = {}): CSSProperties | null {
  const { align = 'start', matchWidth = false, maxHeight = 320 } = options;
  const [style, setStyle] = useState<CSSProperties | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setStyle(null);
      return;
    }
    const measure = () => {
      const el = anchor.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const viewportW = document.documentElement.clientWidth;
      const viewportH = window.innerHeight;
      const below = viewportH - rect.bottom - GAP - EDGE;
      const above = rect.top - GAP - EDGE;
      const placeBelow = below >= Math.min(maxHeight, 200) || below >= above;
      const rtl = getComputedStyle(el).direction === 'rtl';
      // "start" is the left edge in French and English, the right edge in Arabic.
      const alignLeft = (align === 'start') !== rtl;
      const next: CSSProperties = {
        position: 'fixed',
        maxBlockSize: Math.max(120, Math.min(maxHeight, placeBelow ? below : above)),
        maxInlineSize: viewportW - EDGE * 2,
      };
      if (placeBelow) next.top = rect.bottom + GAP;
      else next.bottom = viewportH - rect.top + GAP;
      if (alignLeft) next.left = Math.max(EDGE, Math.min(rect.left, viewportW - EDGE - (matchWidth ? rect.width : 0)));
      else next.right = Math.max(EDGE, viewportW - rect.right);
      if (matchWidth) next.inlineSize = rect.width;
      setStyle(next);
    };
    measure();
    window.addEventListener('resize', measure);
    // Capture: the anchor may sit in any scrolling ancestor, not only the page.
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [anchor, open, align, matchWidth, maxHeight]);

  return style;
}

/** Calls onOutside for a press that lands outside every given element, while active. */
export function useOutsidePress(refs: ReadonlyArray<RefObject<HTMLElement | null>>, active: boolean, onOutside: () => void): void {
  // Callers pass a fresh array and callback on every render; reading them through a ref keeps one subscription.
  const latest = useRef({ refs, onOutside });
  latest.current = { refs, onOutside };
  useEffect(() => {
    if (!active) return;
    const handler = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (latest.current.refs.some((ref) => ref.current?.contains(target))) return;
      latest.current.onOutside();
    };
    document.addEventListener('pointerdown', handler, true);
    return () => document.removeEventListener('pointerdown', handler, true);
  }, [active]);
}

/** The value, a little later: the last one given once it has stayed the same for `delay` ms. */
export function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
