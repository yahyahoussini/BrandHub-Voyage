// BrandHub's back office: agencies, plans, subscriptions, administrators, platform journal, platform numbers.
// Every query here runs on the owner connection with no tenant limit, so each one is written to show the
// platform team accounts, counts and dates, and never an agency's customers, bookings or money rows.
// Endpoints and error codes: README.md in this folder.
import type { FastifyInstance } from 'fastify';
import { registerAdminRoutes } from './admins';
import { registerAgencyRoutes } from './agencies';
import { registerAuditRoutes } from './audit';
import { registerPlanRoutes } from './plans';
import { registerStatsRoutes } from './stats';
import { registerSubscriptionRoutes } from './subscriptions';

export default async function consoleModule(app: FastifyInstance): Promise<void> {
  registerStatsRoutes(app);
  registerAgencyRoutes(app);
  registerPlanRoutes(app);
  registerSubscriptionRoutes(app);
  registerAdminRoutes(app);
  registerAuditRoutes(app);
}
