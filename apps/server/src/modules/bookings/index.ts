// Module "bookings": the booking file (dossier), one shape for five kinds of sale. `umrah` and `organised_tour` are
// seats on a departure priced from its grid; `alacarte`, `umrah_service` and `single_service` are made of free lines.
// Money never moves here: payments, refunds and the payment plan's endpoints belong to the money module.
// Endpoints and rule codes are listed in README.md.
import type { FastifyInstance } from 'fastify';
import { offerDepartureDesk } from '../../domain/hooks';
import { registerJob } from '../../domain/jobs';
import { departureDesk } from './desk';
import { registerDocumentRoutes } from './documents';
import { registerFileRoutes } from './file';
import { expireOptions, registerLifecycleRoutes } from './lifecycle';
import { registerLineRoutes } from './lines';
import { registerTicketRoutes } from './tickets';
import { registerTravellerRoutes } from './traveller-routes';

/** The work of the job `bookings.expire-options`, callable on its own (tests, a manual run). */
export { expireOptions };

export default async function bookingsModule(app: FastifyInstance): Promise<void> {
  registerFileRoutes(app);
  registerTravellerRoutes(app);
  registerLineRoutes(app);
  registerLifecycleRoutes(app);
  registerTicketRoutes(app);
  registerDocumentRoutes(app);

  // Other modules sell seats through this desk, never by reading the price grid themselves.
  offerDepartureDesk(departureDesk);

  registerJob('bookings.expire-options', 10, async (work) => {
    await expireOptions(work);
  });
}
