// Module "pack": the pilgrim's pack of a departure (next step 10 of the build). Groups with their guide, the programme
// day by day, numbered packs issued from a frozen copy (badges, luggage tags, booklet), and the public contact page
// a badge's QR code opens. Endpoints and rule codes are listed in README.md.
import type { FastifyInstance } from 'fastify';
import { registerDayRoutes } from './days';
import { registerGroupRoutes } from './groups';
import { registerPackRoutes } from './packs';
import { registerContactRoutes } from './public';

export default async function packModule(app: FastifyInstance): Promise<void> {
  registerGroupRoutes(app);
  registerDayRoutes(app);
  registerPackRoutes(app);
  registerContactRoutes(app);
}
