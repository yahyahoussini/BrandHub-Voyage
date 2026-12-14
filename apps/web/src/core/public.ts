// Which pages are open to people who are not signed in. Kept apart from the registry so the rule can be checked
// without loading every module.
import type { ModuleDefinition, PublicRoute } from './module';

/** Addresses the shell keeps for itself: a public page can never take the place of the sign-in or of the print pages. */
const RESERVED_FIRST_SEGMENTS = new Set(['sign-in', 'print', 'api', 'console-api', 'assets', 'profile', 'change-password']);

const firstSegment = (path: string): string => path.replace(/^\/+/, '').split('/')[0] ?? '';

/**
 * The public pages of a set of modules. A path must start with a fixed word of its own ('avis/:token'): one that
 * would answer '/', the sign-in, a print page or every address ('*', ':anything') is left out, so no module can open
 * the application itself to people who are not signed in.
 */
export function publicRoutesOf(modules: readonly ModuleDefinition[]): PublicRoute[] {
  return modules.flatMap((module) =>
    (module.publicRoutes ?? []).filter((route) => {
      const first = firstSegment(route.path);
      if (/^[a-z0-9][a-z0-9-]*$/.test(first) && !RESERVED_FIRST_SEGMENTS.has(first)) return true;
      console.error(`[modules] "${module.id}" declares the public page "${route.path}", which does not start with a word of its own; it is ignored.`);
      return false;
    }),
  );
}

/** Whether an address of the browser belongs to one of these pages (its first word is enough: the router does the rest). */
export function isAmong(routes: readonly PublicRoute[], pathname: string): boolean {
  const first = firstSegment(pathname);
  return first !== '' && routes.some((route) => firstSegment(route.path) === first);
}
