// Module "field": the departure day and the guide on the phone (next step 13 of the build). Meetings before the trip
// and who came, items handed to each traveller, roll calls at the airport, on a bus or at a hotel, and each pilgrim's
// Nusuk permit slots, beside the room numbers, buses and passport holder the guide needs. Endpoints and rule codes are
// listed in README.md.
import type { FastifyInstance } from 'fastify';
import { registerFieldRoutes } from './field';
import { registerRollCallRoutes } from './rollcalls';

export default async function fieldModule(app: FastifyInstance): Promise<void> {
  registerFieldRoutes(app);
  registerRollCallRoutes(app);
}
