// Module "rooming": who sleeps with whom. One plan per hotel stay of a departure, in versions; rooms of 1 to 6 beds;
// the six rules of db/migrations/0007_rooming.sql checked by rules.ts on every placement; an automatic proposal;
// publishing, sending to the hotel, and the rooming list. Endpoints and rule codes are listed in README.md.
import type { FastifyInstance } from 'fastify';
import { registerAssignmentRoutes } from './assignments';
import { registerAutoRoutes } from './auto';
import { registerListRoutes } from './list';
import { registerPlanRoutes } from './plans';
import { registerShareRequestRoutes } from './requests';
import { registerRoomRoutes } from './rooms';
import { registerBookingHook, registerSyncRoutes, syncDeparture } from './sync';

/** What the bookings hook does, callable on its own (tests, a manual run). */
export { syncDeparture };

export default async function roomingModule(app: FastifyInstance): Promise<void> {
  registerPlanRoutes(app);
  registerRoomRoutes(app);
  registerAssignmentRoutes(app);
  registerAutoRoutes(app);
  registerShareRequestRoutes(app);
  registerListRoutes(app);
  registerSyncRoutes(app);
  registerBookingHook();
}
