// The back office's API: every address below is relative to /console-api (api.get('/agencies') calls GET /console-api/agencies).
import { createApi } from '@voyage/ui';

export const api = createApi({ prefix: '/console-api' });

export { ApiError, isApiError, type ListResult } from '@voyage/ui';
