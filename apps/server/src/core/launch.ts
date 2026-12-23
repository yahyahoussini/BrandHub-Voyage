// The launch key, the server's side. The session cookie says which session; this second secret says that the
// application is still the one where the password was typed. It is given once, with the password, to a caller that asks
// for it, and the browser keeps it in memory only (packages/ui/src/lib/launch.ts): an application closed and opened
// again, a cookie brought back by the browser or copied from a disk, all meet the password first.
import type { FastifyRequest } from 'fastify';
import { AppError } from './errors';
import { newToken, sha256 } from './security';

export const LAUNCH_HEADER = 'x-voyage-launch';
const ASK = 'new';

function header(req: FastifyRequest): string {
  const value = req.headers[LAUNCH_HEADER];
  return typeof value === 'string' ? value : '';
}

/** The caller typed the password and wants this session tied to its launch. null: it did not ask (the program's own tools). */
export function newLaunch(req: FastifyRequest): { key: string; hash: string } | null {
  if (header(req) !== ASK) return null;
  const key = newToken();
  return { key, hash: sha256(key) };
}

/** The session is tied to a launch and the caller does not hold its key. */
export function launchMissing(req: FastifyRequest, launchHash: string | null): boolean {
  return launchHash !== null && sha256(header(req)) !== launchHash;
}

/** The same answer as a locked session: only the password opens it. `launch` tells the browser why. */
export const launchNeeded = () => new AppError(423, 'session_locked', 'Type your password to open the application.', { launch: true });
