// Fictional demo data: one agency, "Al Manar Voyages (démonstration)", filled through the real API.
//
// The seed never writes a row itself. It creates the agency and its owner with provisionAgency (what the console and
// the command line do), signs in, and from there does what a person at the agency would do, request by request.
// A refused request stops it with the address, what was sent and what came back: that is two modules disagreeing.
//
// One function per area, called in order, each receiving the shared context. A module that arrives later adds its
// section as one more function in SECTIONS.
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app';
import { withOwner } from '../core/db';
import { temporaryPassword } from '../core/security';
import { provisionAgency } from '../domain/provision';
import { seedAfterSales } from './aftersales';
import { seedAgency } from './agency';
import { seedBookings } from './bookings';
import { seedCatalogue } from './catalogue';
import { KeyRing, markOneTimePasswords, signIn } from './client';
import { Registry, type SeedContext } from './context';
import { seedCustomers } from './customers';
import { seedDepartures } from './departures';
import { seedMoney } from './money';

export const DEMO_SLUG = 'demo';
export const DEMO_OWNER_EMAIL = 'direction@al-manar.example.test';
const DEMO_NAME = 'Al Manar Voyages (démonstration)';

type Section = (ctx: SeedContext) => Promise<void>;

/** The areas after the agency itself, in the order they depend on each other. */
const SECTIONS: Section[] = [seedCatalogue, seedDepartures, seedCustomers, seedBookings, seedMoney, seedAfterSales];

function dayIn(timezone: string, instant: Date): string {
  // en-CA writes a date as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
}

export async function seedDemo(log: (line: string) => void): Promise<void> {
  if (process.env.NODE_ENV === 'production' && process.env.SEED_DEMO_ALLOW !== '1') {
    throw new Error('The demo data is not loaded on a production server. Set SEED_DEMO_ALLOW=1 to load it on purpose.');
  }

  const existing = await withOwner((db) => db.maybeOne<{ id: string; trade_name: string; created_at: Date }>('SELECT id, trade_name, created_at FROM agency WHERE slug = $1', [DEMO_SLUG]));
  if (existing) {
    log(`The demo agency "${existing.trade_name}" (${DEMO_SLUG}) already exists since ${new Date(existing.created_at).toISOString().slice(0, 10)}: nothing was changed.`);
    return;
  }

  const password = temporaryPassword();
  const provisioned = await withOwner((db) =>
    provisionAgency(db, {
      slug: DEMO_SLUG,
      legal_name: 'Al Manar Voyages SARL (démonstration)',
      trade_name: DEMO_NAME,
      city: 'Casablanca',
      status: 'active',
      owner: { email: DEMO_OWNER_EMAIL, full_name: 'Abdelhak Mansouri', password, must_change_password: true },
    }),
  );

  let app: FastifyInstance | null = null;
  try {
    app = await buildApp();
    await app.ready();
    const server = app;
    const keys = new KeyRing(`demo-${provisioned.agency_id.slice(0, 8)}`);
    const api = await signIn(server, keys, DEMO_OWNER_EMAIL, password);
    const me = await api.get('/auth/me');

    const ctx: SeedContext = {
      log,
      api,
      users: {},
      agencyId: provisioned.agency_id,
      ownerId: provisioned.owner_user_id,
      today: dayIn(me.agency.timezone, new Date(me.server_time)),
      currency: me.agency.default_currency,
      ids: new Registry(),
      next: { phone: 0, cin: 0, passport: 0 },
    };
    ctx.ids.set('cash_desk', 'casablanca', provisioned.cash_desk_id);

    log(`Agence de démonstration créée : ${DEMO_NAME} (${DEMO_SLUG}), jour de l'agence ${ctx.today}.`);
    await seedAgency(ctx, (email, oneTimePassword) => signIn(server, keys, email, oneTimePassword));
    for (const section of SECTIONS) await section(ctx);

    await markOneTimePasswords(provisioned.agency_id);
    log(`Terminé : ${keys.used} requêtes POST passées par l'API avec leur clé d'idempotence ; en base, seul le drapeau « mot de passe à changer » est posé.`);
    log(`Propriétaire : ${DEMO_OWNER_EMAIL}`);
    log(`Mot de passe à usage unique : ${password}`);
    log('Les quatre autres comptes ont reçu un mot de passe à usage unique : le propriétaire les réinitialise depuis Paramètres > Utilisateurs.');
  } catch (err) {
    log(`The demo agency "${DEMO_SLUG}" is only partly loaded: remove it before running the seed again.`);
    throw err;
  } finally {
    if (app) await app.close();
  }
}
