// Module "catalogue": what the agency buys and resells. Suppliers and their contracts, hotels, and the price list of single services.
// Endpoints and rule codes are listed in README.md.
import type { FastifyInstance } from 'fastify';
import { registerContractRoutes } from './contracts';
import { registerHotelRoutes } from './hotels';
import { registerServiceRoutes } from './services';
import { registerSupplierRoutes } from './suppliers';

export default async function catalogueModule(app: FastifyInstance): Promise<void> {
  registerSupplierRoutes(app);
  registerContractRoutes(app);
  registerHotelRoutes(app);
  registerServiceRoutes(app);
}
