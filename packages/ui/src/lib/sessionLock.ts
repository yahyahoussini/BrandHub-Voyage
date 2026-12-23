// Quick lock, the browser's side, shared by the two applications. The lock itself is the server's: a locked session
// answers nothing. This file is what happens around it in the browser: the shortcut that locks, the watch that locks
// when nobody touches the application, the word passed to the other tabs, and what the tab shows while locked (a
// neutral name, no icon, an address that does not say which record was open).
import { useEffect, useRef } from 'react';

export type LockReason = 'manual' | 'idle';

/** 'open': someone is signed in and working. 'locked': the lock screen is up. 'off': nobody is signed in. */
export type SessionLockState = 'open' | 'locked' | 'off';

export interface SessionLockOptions {
  /** Keeps the two applications apart in the browser's storage: 'voyage' or 'voyage-console'. */
  name: string;
  state: SessionLockState;
  /** Lock after this many minutes without a key, a click or a move, counted over every tab. 0: never. */
  idleMinutes: number;
  /** What the tab is called while locked. */
  neutralTitle: string;
  /** The address shown while locked. */
  neutralPath: string;
  /** This tab decided to lock: the shortcut, or the idle time. */
  onLock: (reason: LockReason) => void;
  /** Another tab locked: this one must stop showing anything, now. */
  onLockedElsewhere: () => void;
  /** Another tab was unlocked: this one may ask the server again. */
  onUnlockedElsewhere: () => void;
  /** Someone was at the keyboard during the last minute: the server is told, so it does not lock by itself. */
  onAlive: () => void;
}

/** How often the idle time is checked. */
export const IDLE_CHECK_MS = 5_000;
/** How often, at most, the server hears that someone is at the keyboard. */
export const ALIVE_EVERY_MS = 60_000;
/** How often, at most, this tab writes its activity where the other tabs read it. */
const ACTIVITY_WRITE_MS = 5_000;

const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;

function lockKey(name: string): string {
  return `${name}.lock`;
}

function activityKey(name: string): string {
  return `${name}.activity`;
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage closed (private window, full disk): the other tabs learn of the lock at their next request instead.
  }
}

/** Tells the other tabs of this browser. The value carries the time so that two locks in a row are two changes. */
export function tellOtherTabs(name: string, what: 'locked' | 'unlocked'): void {
  write(lockKey(name), `${what}:${Date.now()}`);
}

/** Whether a tab of this browser last said "locked": a page loaded now starts on the lock screen, not on a flash of the application. */
export function lockedWhenLastSeen(name: string): boolean {
  return (read(lockKey(name)) ?? '').startsWith('locked:');
}

/**
 * Ctrl + Shift + L (Cmd + Shift + L on a Mac). The key is read by its place on the keyboard, so every layout has it
 * where L is printed. Alt + Space and Cmd + Space do the same wherever the system lets the page see them: Windows
 * may open the window's menu and macOS its search instead, so the first shortcut is the one to rely on.
 */
export function isLockShortcut(event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'code' | 'key'>): boolean {
  if ((event.code === 'Space' || (event.code === '' && event.key === ' ')) && !event.ctrlKey && !event.shiftKey && event.altKey !== event.metaKey) return true;
  if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) return false;
  return event.code === 'KeyL' || (event.code === '' && event.key.toLowerCase() === 'l');
}

function iconLinks(): HTMLLinkElement[] {
  return Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"], link[rel="apple-touch-icon"]'));
}

/** An icon with nothing in it. */
const NO_ICON = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

export function useSessionLock(options: SessionLockOptions): void {
  const latest = useRef(options);
  latest.current = options;
  const { name, state, idleMinutes, neutralTitle, neutralPath } = options;

  // The shortcut.
  useEffect(() => {
    if (state !== 'open') return;
    const onKey = (event: KeyboardEvent) => {
      if (!isLockShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current.onLock('manual');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [state]);

  // The idle watch, and the sign of life sent to the server.
  useEffect(() => {
    if (state !== 'open') return;
    let lastActivity = Date.now();
    let lastWritten = 0;
    let lastAlive = Date.now();
    let activeSinceAlive = false;
    const seen = () => {
      lastActivity = Date.now();
      activeSinceAlive = true;
      if (lastActivity - lastWritten >= ACTIVITY_WRITE_MS) {
        lastWritten = lastActivity;
        write(activityKey(name), String(lastActivity));
      }
    };
    const check = () => {
      const now = Date.now();
      if (idleMinutes > 0) {
        // Work in another tab of the same application counts: the person is there.
        const elsewhere = Number(read(activityKey(name)) ?? 0) || 0;
        if (now - Math.max(lastActivity, elsewhere) >= idleMinutes * 60_000) {
          latest.current.onLock('idle');
          return;
        }
      }
      if (activeSinceAlive && now - lastAlive >= ALIVE_EVERY_MS) {
        lastAlive = now;
        activeSinceAlive = false;
        latest.current.onAlive();
      }
    };
    seen();
    for (const type of ACTIVITY_EVENTS) window.addEventListener(type, seen, { capture: true, passive: true });
    // A laptop that slept, a tab that was in the background: the timer did not run, so look the moment the page is back.
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    const timer = window.setInterval(check, IDLE_CHECK_MS);
    return () => {
      for (const type of ACTIVITY_EVENTS) window.removeEventListener(type, seen, { capture: true });
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
      window.clearInterval(timer);
    };
  }, [state, idleMinutes, name]);

  // What the other tabs say.
  useEffect(() => {
    if (state === 'off') return;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== lockKey(name) || event.newValue === null) return;
      if (event.newValue.startsWith('locked:') && state === 'open') latest.current.onLockedElsewhere();
      if (event.newValue.startsWith('unlocked:') && state === 'locked') latest.current.onUnlockedElsewhere();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [state, name]);

  // What the tab shows while locked: a neutral name, no icon, and an address that does not name the page.
  useEffect(() => {
    if (state !== 'locked') return;
    const title = document.title;
    const icons = iconLinks().map((link) => ({ link, href: link.getAttribute('href') }));
    const address = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;
    let hidden = address();
    const hide = () => {
      if (window.location.pathname !== neutralPath || window.location.search !== '' || window.location.hash !== '') {
        hidden = address();
        // The same history entry, renamed: the application's router keeps its place and nothing is added to "Back".
        window.history.replaceState(window.history.state, '', neutralPath);
      }
    };
    hide();
    // "Back" while locked moves the tab to an earlier page of the application: that address is hidden too, and it is
    // the page the person finds after unlocking, as "Back" would have shown it.
    window.addEventListener('popstate', hide);
    document.title = neutralTitle;
    for (const { link } of icons) link.setAttribute('href', NO_ICON);
    // A page that sets its own name while the lock is up (a late answer) does not get to show it.
    const keepTitle = new MutationObserver(() => {
      if (document.title !== neutralTitle) document.title = neutralTitle;
    });
    const titleNode = document.querySelector('title');
    if (titleNode) keepTitle.observe(titleNode, { childList: true, characterData: true, subtree: true });
    return () => {
      keepTitle.disconnect();
      window.removeEventListener('popstate', hide);
      if (window.location.pathname === neutralPath && window.location.search === '' && window.location.hash === '') {
        window.history.replaceState(window.history.state, '', hidden);
      }
      document.title = title;
      for (const { link, href } of icons) {
        if (href === null) link.removeAttribute('href');
        else link.setAttribute('href', href);
      }
    };
  }, [state, neutralTitle, neutralPath]);
}
