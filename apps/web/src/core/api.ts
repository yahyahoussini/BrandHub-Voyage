// The agencies' API: every address below is relative to /api (api.get('/hotels') calls GET /api/hotels).
// Requests go through the offline engine (core/offline): connected, it only keeps copies of what passes; without
// the connection it answers from those copies and keeps the changes that may wait.
import { createApi } from '@voyage/ui';
import { createOfflineEngine } from './offline/engine';

export const offline = createOfflineEngine({ prefix: '/api' });

export const api = createApi({ prefix: '/api', fetch: offline.fetch });

export { ApiError, isApiError, newIdempotencyKey, saveBlob, type ListResult } from '@voyage/ui';
