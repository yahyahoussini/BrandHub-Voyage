// Module discovery. Every apps/web/src/modules/<name>/index.tsx present at build time is part of the application;
// with none, the shell still builds and runs (sign-in, profile, default home).
import type { Dictionaries } from '@voyage/ui';
import type { ModuleDefinition, ModuleRoute, NavItem, PublicRoute } from './module';
import { isAmong, publicRoutesOf } from './public';

const discovered = import.meta.glob<{ default?: ModuleDefinition }>('../modules/*/index.tsx', { eager: true });

function collect(): ModuleDefinition[] {
  const byId = new Map<string, ModuleDefinition>();
  for (const [file, exports] of Object.entries(discovered)) {
    const definition = exports.default;
    if (!definition || typeof definition.id !== 'string' || definition.id === '') {
      console.error(`[modules] ${file} has no default export made with defineModule({ id, … }); it is ignored.`);
      continue;
    }
    if (byId.has(definition.id)) {
      console.error(`[modules] ${file} declares the id "${definition.id}" a second time; it is ignored.`);
      continue;
    }
    byId.set(definition.id, definition);
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export const modules: readonly ModuleDefinition[] = collect();

export const moduleDictionaries: readonly Dictionaries[] = modules.flatMap((module) => (module.i18n ? [module.i18n] : []));

export const moduleNavItems: readonly NavItem[] = modules.flatMap((module) => module.nav ?? []);

/** The module that provides the page at '/', when one says so. The first by id wins if several do. */
export const homeModule: ModuleDefinition | undefined = modules.find((module) => module.home === true);

function isIndexRoute(route: ModuleRoute): boolean {
  return route.index === true || route.path === '' || route.path === '/';
}

/**
 * The routes drawn inside the shell. Only the home module may own '/': an index route declared by any other
 * module is left out, so two modules can never fight over the first page.
 */
export const shellRoutes: readonly ModuleRoute[] = modules.flatMap((module) => {
  const routes = module.routes ?? [];
  if (module === homeModule) return routes.map((route) => (isIndexRoute(route) && route.index !== true ? ({ ...route, path: undefined, index: true } as ModuleRoute) : route));
  return routes.filter((route) => {
    if (!isIndexRoute(route)) return true;
    console.error(`[modules] "${module.id}" declares a page at '/' without \`home: true\`; that route is ignored.`);
    return false;
  });
});

export const hasModuleHome: boolean = homeModule !== undefined && shellRoutes.some((route) => route.index === true);

export const printRoutes: readonly ModuleRoute[] = modules.flatMap((module) => module.printRoutes ?? []);

/** The pages open to anyone, without a session (core/public.ts says which paths are accepted). */
export const publicRoutes: readonly PublicRoute[] = publicRoutesOf(modules);

/** Whether an address of the browser is one of the public pages. */
export function isPublicAddress(pathname: string): boolean {
  return isAmong(publicRoutes, pathname);
}
