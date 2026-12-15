// Module "offline": the devices that keep working when the internet drops (next step 14 of the build). The work itself
// travels through the usual endpoints with the headers read in core/offline.ts; this module registers the devices,
// hands each its key, revokes them, and records what a device could not send. Endpoints are listed in README.md.
import type { FastifyInstance } from 'fastify';
import { registerDeviceRoutes } from './devices';

export default async function offlineModule(app: FastifyInstance): Promise<void> {
  registerDeviceRoutes(app);
}
