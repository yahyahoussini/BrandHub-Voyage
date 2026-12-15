// Module "visa": the paper chain of a trip. Which documents each traveller owes and where each one stands, the visa
// cases up to the traveller's entry and exit, the passports the agency holds, and the manifests handed to hotels and airlines.
// Endpoints and rule codes are listed in README.md.
import type { FastifyInstance } from 'fastify';
import { onBookingEvent } from '../../domain/hooks';
import { registerJob } from '../../domain/jobs';
import { refreshTripAlerts } from './alerts';
import { registerAppointmentRoutes } from './appointments';
import { registerCaseRoutes } from './cases';
import { registerCheckRoutes } from './checks';
import { registerEvisaRoutes } from './evisa';
import { registerInsuranceRoutes } from './insurance';
import { registerManifestRoutes } from './manifest';
import { registerNusukRoutes } from './nusuk';
import { registerPassportRoutes } from './passports';
import { registerProgressRoutes } from './progress';
import { registerRequirementRoutes } from './requirements';
import { onBookingChanged, registerSyncRoutes } from './sync';
import { registerTravelRoutes } from './travel';

export default async function visaModule(app: FastifyInstance): Promise<void> {
  onBookingEvent('visa', onBookingChanged);
  registerJob('visa.alerts', 60, refreshTripAlerts);
  registerRequirementRoutes(app);
  registerSyncRoutes(app);
  registerCheckRoutes(app);
  registerCaseRoutes(app);
  registerProgressRoutes(app);
  registerTravelRoutes(app);
  registerPassportRoutes(app);
  registerManifestRoutes(app);
  registerEvisaRoutes(app);
  registerInsuranceRoutes(app);
  registerAppointmentRoutes(app);
  registerNusukRoutes(app);
}
