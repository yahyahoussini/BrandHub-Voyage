// Module "buses": the coaches of a departure (next step 12 of the build). Buses for the whole trip or for one stay,
// who rides which and in which seat, automatic filling that keeps families together, and numbered printed bus lists
// issued from a frozen copy. Endpoints and rule codes are listed in README.md.
import type { FastifyInstance } from 'fastify';
import { registerBusRoutes } from './buses';
import { registerListRoutes } from './lists';

export default async function busesModule(app: FastifyInstance): Promise<void> {
  registerBusRoutes(app);
  registerListRoutes(app);
}
