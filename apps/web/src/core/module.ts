// The contract between the shell and a screen module (docs/ENGINEERING.md, section 5).
// A module is apps/web/src/modules/<name>/index.tsx whose default export is defineModule({...}).
import { Suspense, createElement, lazy, type ComponentType } from 'react';
import type { IndexRouteObject, NonIndexRouteObject } from 'react-router-dom';
import type { Permission } from '@voyage/shared';
import type { Dictionaries, IconName } from '@voyage/ui';
import { PageLoading } from './PageLoading';

/** The sections of the navigation, in the order they are drawn. */
export const NAV_GROUPS = ['home', 'sales', 'operations', 'money', 'catalogue', 'quality', 'admin'] as const;
export type NavGroup = (typeof NAV_GROUPS)[number];

/** One permission, or several of which any one is enough. */
export type PermissionRule = Permission | readonly Permission[];

export interface NavItem {
  /** Where the entry leads: an absolute address inside the application ('/hotels'). */
  to: string;
  /** A dictionary key, declared in the module's own `i18n`. */
  label: string;
  icon: IconName;
  /** Who sees the entry. Left out: every signed-in user. */
  permission?: PermissionRule;
  group: NavGroup;
  /** Position inside the group, ascending. Default 100. */
  order?: number;
}

/**
 * A react-router route object. Paths are relative to '/' ({ path: 'hotels' }, { path: 'hotels/:id' }).
 * `permission` guards the route and everything under it: without it the user gets the "Accès refusé" page
 * instead of the element. Children may carry their own, stricter permission.
 */
export type ModuleRoute =
  | (IndexRouteObject & { permission?: PermissionRule })
  | (Omit<NonIndexRouteObject, 'children'> & { permission?: PermissionRule; children?: ModuleRoute[] });

/** A page outside the session: a path that names at least one fixed segment, and what to draw there. */
export type PublicRoute = Pick<NonIndexRouteObject, 'element' | 'Component' | 'lazy'> & { path: string };

export interface ModuleDefinition {
  /** Unique, and equal to the folder name. */
  id: string;
  /** Entries of the primary navigation. */
  nav?: NavItem[];
  /** Pages drawn inside the shell (header, navigation). */
  routes?: ModuleRoute[];
  /** Pages drawn without the shell, under /print/ ({ path: 'receipts/:id' } is /print/receipts/:id). */
  printRoutes?: ModuleRoute[];
  /**
   * Pages anyone opens without signing in, drawn without the shell ({ path: 'avis/:token' } is /avis/:token).
   * They carry no permission: whoever has the address sees the page, so a page here shows only what its own
   * public endpoint answers and never reads the session.
   */
  publicRoutes?: PublicRoute[];
  /** This module provides the page at '/': one of its routes is { index: true, element: … }. */
  home?: boolean;
  /** The module's texts: { fr: {...}, ar: {...}, en: {...} }. Keys start with the module id. */
  i18n?: Dictionaries;
}

/**
 * A page kept in a file of its own, fetched the first time it is opened: the application starts with the shell only.
 * `name` is the page's export in that file. The waiting state belongs to the page itself, not to the frame around it: the
 * router would otherwise keep the page being left on screen until the file is there, as if the click had done nothing.
 */
export function lazyPage<K extends string>(load: () => Promise<{ [name in K]: ComponentType }>, name: K): ComponentType {
  const Page = lazy(async () => ({ default: (await load())[name] }));
  return function LazyPage() {
    return createElement(Suspense, { fallback: createElement(PageLoading) }, createElement(Page));
  };
}

/** Declares a screen module. The shell finds it by itself: nothing else to register. */
export function defineModule(definition: ModuleDefinition): ModuleDefinition {
  return definition;
}
