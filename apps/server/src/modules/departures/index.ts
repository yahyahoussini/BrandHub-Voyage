// Module "departures": the dated group products the agency sells (Umrah groups, organised trips) and everything they are
// made of: tiers, stays, flights, the price grid, extras, room inventory, staff, and their status from draft to completed.
// Endpoints and rule codes are listed in README.md.
import type { FastifyInstance } from 'fastify';
import { registerDepartureRoutes } from './departures';
import { registerDuplicateRoutes } from './duplicate';
import { registerExtraRoutes } from './extras';
import { registerFlightRoutes } from './flights';
import { registerInventoryRoutes } from './inventory';
import { registerPriceRoutes } from './prices';
import { registerStaffRoutes } from './staff';
import { registerStatusRoutes } from './status';
import { registerStayRoutes } from './stays';
import { registerTierRoutes } from './tiers';

export default async function departuresModule(app: FastifyInstance): Promise<void> {
  registerDepartureRoutes(app);
  registerTierRoutes(app);
  registerStayRoutes(app);
  registerFlightRoutes(app);
  registerPriceRoutes(app);
  registerExtraRoutes(app);
  registerInventoryRoutes(app);
  registerStaffRoutes(app);
  registerStatusRoutes(app);
  registerDuplicateRoutes(app);
}
