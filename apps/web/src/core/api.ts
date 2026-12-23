// The agencies' API: every address below is relative to /api (api.get('/hotels') calls GET /api/hotels).
// Requests go through the offline engine (core/offline): connected, it only keeps copies of what passes; without
// the connection it answers from those copies and keeps the changes that may wait.
import { createApi, createLaunch } from '@voyage/ui';
import { createOfflineEngine } from './offline/engine';

/** The key of this launch: in the memory of the open tabs only, so a closed application asks the password again. */
export const launch = createLaunch('voyage');

export const offline = createOfflineEngine({ prefix: '/api', network: () => launch.fetch, launch });

export const api = createApi({ prefix: '/api', fetch: offline.fetch });

export { ApiError, isApiError, newIdempotencyKey, saveBlob, type ListResult } from '@voyage/ui';
