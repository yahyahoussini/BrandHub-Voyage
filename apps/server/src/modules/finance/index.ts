// Module "finance": the supplier side of money and what the agency earns.
// Exchange rates, the costs of a departure (budget and actual), supplier invoices and payments with their reversal,
// supplier statements and payables by age, and the profit reads (departure P&L, margin of a free file, profit report).
// Endpoints and rule codes are listed in README.md.
import type { FastifyInstance } from 'fastify';
import { registerCostRoutes } from './costs';
import { registerFxRoutes } from './fx';
import { registerProfitRoutes } from './profit';
import { registerSupplierRoutes } from './suppliers';

export default async function financeModule(app: FastifyInstance): Promise<void> {
  registerFxRoutes(app);
  registerCostRoutes(app);
  registerSupplierRoutes(app);
  registerProfitRoutes(app);
}
