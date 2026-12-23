// The back office's API: every address below is relative to /console-api (api.get('/agencies') calls GET /console-api/agencies).
import { createApi, createLaunch } from '@voyage/ui';

/** The key of this launch: in the memory of the open tabs only, so a closed back office asks the password again. */
export const launch = createLaunch('voyage-console');

export const api = createApi({ prefix: '/console-api', fetch: launch.fetch });

export { ApiError, isApiError, type ListResult } from '@voyage/ui';
