import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../lib/cx';
import { Icon, type IconName } from './Icon';

export interface TabItem<V extends string = string> {
  id: V;
  label: string;
  icon?: IconName;
  /** A count or a small pill after the label. */
  badge?: ReactNode;
  disabled?: boolean;
}

export interface TabsProps<V extends string = string> {
  tabs: ReadonlyArray<TabItem<V>>;
  value: V;
  onChange: (id: V) => void;
  /** Names the set of tabs for screen readers. */
  'aria-label': string;
  /** Prefix shared with TabPanel so each tab points to its panel. Give the same value to both. */
  idBase?: string;
  className?: string;
}

/** The row of tabs. Arrow keys move between tabs (mirrored in Arabic), Home and End jump to the ends. */
export function Tabs<V extends string = string>({ tabs, value, onChange, idBase = 'tabs', className, ...aria }: TabsProps<V>) {
  const listRef = useRef<HTMLDivElement>(null);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const enabled = tabs.filter((tab) => !tab.disabled);
    const index = enabled.findIndex((tab) => tab.id === value);
    if (enabled.length === 0) return;
    const rtl = listRef.current ? getComputedStyle(listRef.current).direction === 'rtl' : false;
    let next = index;
    if (event.key === 'ArrowRight') next = index + (rtl ? -1 : 1);
    else if (event.key === 'ArrowLeft') next = index + (rtl ? 1 : -1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = enabled.length - 1;
    else return;
    event.preventDefault();
    const target = enabled[(next + enabled.length) % enabled.length];
    if (!target) return;
    onChange(target.id);
    listRef.current?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(target.id)}"]`)?.focus();
  };

  return (
    <div ref={listRef} role="tablist" aria-label={aria['aria-label']} className={cx('bv-tabs', className)} onKeyDown={onKeyDown}>
      {tabs.map((tab) => {
        const selected = tab.id === value;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`${idBase}-tab-${tab.id}`}
            data-tab={tab.id}
            aria-selected={selected}
            aria-controls={`${idBase}-panel-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            disabled={tab.disabled}
            className={cx('bv-tabs__tab', selected && 'is-selected')}
            onClick={() => onChange(tab.id)}
          >
            {tab.icon ? <Icon name={tab.icon} size={18} /> : null}
            <span>{tab.label}</span>
            {tab.badge !== undefined ? <span className="bv-tabs__badge">{tab.badge}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

export interface TabPanelProps {
  /** The tab this panel belongs to. */
  id: string;
  /** The selected tab: the panel renders only when it equals `id`. */
  value: string;
  idBase?: string;
  className?: string;
  children: ReactNode;
}

export function TabPanel({ id, value, idBase = 'tabs', className, children }: TabPanelProps) {
  if (id !== value) return null;
  return (
    <div role="tabpanel" id={`${idBase}-panel-${id}`} aria-labelledby={`${idBase}-tab-${id}`} tabIndex={0} className={cx('bv-tabs__panel', className)}>
      {children}
    </div>
  );
}
