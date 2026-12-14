// Module "dashboard": the first screen of the day (figures and the "À traiter" list), the to-do items themselves,
// the search box of the top bar and the reports. It owns no business table: it reads the other modules' tables and
// views, and writes only work_item. Endpoints and rule codes are listed in README.md.
import type { FastifyInstance } from 'fastify';
import { registerBalanceRoutes } from './balances';
import { registerHomeRoutes } from './home';
import { registerReportRoutes } from './reports';
import { registerSearchRoutes } from './search';
import { registerWorkItemRoutes } from './work-items';

export default async function dashboardModule(app: FastifyInstance): Promise<void> {
  registerHomeRoutes(app);
  registerWorkItemRoutes(app);
  registerSearchRoutes(app);
  registerReportRoutes(app);
  registerBalanceRoutes(app);
}
