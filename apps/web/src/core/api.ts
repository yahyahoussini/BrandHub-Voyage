// The agencies' API: every address below is relative to /api (api.get('/hotels') calls GET /api/hotels).
import { createApi } from '@voyage/ui';

export const api = createApi({ prefix: '/api' });

export { ApiError, isApiError, newIdempotencyKey, saveBlob, type ListResult } from '@voyage/ui';
