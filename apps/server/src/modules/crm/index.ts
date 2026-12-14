// Module "crm": the people and organisations the agency deals with, and the prospects before there is a booking.
// Endpoints and rule codes are listed in README.md beside this file.
import type { FastifyInstance } from 'fastify';
import { registerDocumentRoutes } from './documents';
import { registerHistoryRoutes } from './history';
import { registerImportRoutes } from './import';
import { registerLeadRoutes } from './leads';
import { registerOrganisationRoutes } from './organisations';
import { registerPersonRoutes } from './persons';
import { registerRelationRoutes } from './relations';

export default async function crmModule(app: FastifyInstance): Promise<void> {
  registerPersonRoutes(app);
  registerDocumentRoutes(app);
  registerRelationRoutes(app);
  registerHistoryRoutes(app);
  registerOrganisationRoutes(app);
  registerLeadRoutes(app);
  registerImportRoutes(app);
}
