// Module "quality": what travellers say after the trip (invitations by one-time link, the public form, moderation
// of the reviews shown publicly), what went wrong during it (incidents) and how suppliers performed.
// Endpoints and rule codes are listed in README.md.
import type { FastifyInstance } from 'fastify';
import { registerFeedbackRoutes } from './feedback';
import { registerIncidentRoutes } from './incidents';
import { registerInvitationRoutes } from './invitations';
import { registerPublicRoutes } from './public';
import { registerSupplierReviewRoutes } from './supplier-reviews';

export default async function qualityModule(app: FastifyInstance): Promise<void> {
  registerInvitationRoutes(app);
  registerPublicRoutes(app);
  registerFeedbackRoutes(app);
  registerIncidentRoutes(app);
  registerSupplierReviewRoutes(app);
}
