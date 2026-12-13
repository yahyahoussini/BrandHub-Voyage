// Module "settings": the agency's own administration — its profile and rules, branches, users, roles, and the journal.
// Endpoints and rule codes are listed in README.md beside this file.
import type { FastifyInstance } from 'fastify';
import { registerAgencyRoutes } from './agency';
import { registerAuditRoutes } from './audit';
import { registerBranchRoutes } from './branches';
import { registerRoleRoutes } from './roles';
import { registerUserRoutes } from './users';

export default async function settingsModule(app: FastifyInstance): Promise<void> {
  registerAgencyRoutes(app);
  registerBranchRoutes(app);
  registerUserRoutes(app);
  registerRoleRoutes(app);
  registerAuditRoutes(app);
}
