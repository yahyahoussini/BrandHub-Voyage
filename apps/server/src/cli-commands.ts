// Commands an operator runs on the server. None of them prints or stores a secret it was not just given or just created.
import { createPlatformAdmin } from './core/console';
import { withOwner } from './core/db';
import { migrate } from './core/migrate';
import { temporaryPassword } from './core/security';
import { provisionAgency } from './domain/provision';

const HELP = `BrandHub Voyage — commands

  serve                                   start the server (default)
  migrate                                 apply database migrations
  create-admin <email> "<full name>"      create a back-office administrator (prints a one-time password)
  create-agency <slug> "<name>" <owner-email> "<owner name>"
                                          create an agency and its owner (prints a one-time password)
  seed-demo                               load a fictional demo agency (never on a live database with real data)
  help                                    this text
`;

export async function runCli(args: string[]): Promise<number> {
  const [command, ...rest] = args;
  switch (command) {
    case 'migrate': {
      const applied = await migrate(undefined, (m) => console.log(m));
      console.log(applied.length ? `${applied.length} migration(s) applied` : 'Database is up to date');
      return 0;
    }
    case 'create-admin': {
      const [email, fullName] = rest;
      if (!email || !fullName) {
        console.error('Usage: create-admin <email> "<full name>"');
        return 2;
      }
      const password = temporaryPassword();
      await withOwner(async (db) => {
        const id = await createPlatformAdmin(db, { email, full_name: fullName, password });
        // This password was printed on a terminal: it must be replaced, and an authenticator linked, before any work.
        await db.exec('UPDATE platform_admin SET temporary_password_hash = password_hash, must_enrol_totp = true WHERE id = $1', [id]);
        await db.exec(`INSERT INTO platform_audit_log (admin_id, action, target_type, target_id, detail) VALUES (NULL, 'admin.created', 'platform_admin', $1, $2)`, [
          id,
          JSON.stringify({ by: 'command line' }),
        ]);
      });
      console.log(`Administrator created: ${email.toLowerCase()}`);
      console.log(`One-time password: ${password}`);
      console.log('Sign in to the back office, change this password and link an authenticator app.');
      return 0;
    }
    case 'create-agency': {
      const [slug, name, ownerEmail, ownerName] = rest;
      if (!slug || !name || !ownerEmail || !ownerName) {
        console.error('Usage: create-agency <slug> "<name>" <owner-email> "<owner name>"');
        return 2;
      }
      const password = temporaryPassword();
      const result = await withOwner((db) =>
        provisionAgency(db, { slug, legal_name: name, trade_name: name, owner: { email: ownerEmail, full_name: ownerName, password, must_change_password: true } }),
      );
      console.log(`Agency created: ${name} (${slug}) id=${result.agency_id}`);
      console.log(`Owner: ${ownerEmail.toLowerCase()}`);
      console.log(`One-time password: ${password}`);
      return 0;
    }
    case 'seed-demo': {
      const { seedDemo } = await import('./seed/demo');
      await seedDemo((m) => console.log(m));
      return 0;
    }
    case 'help':
    case undefined:
      console.log(HELP);
      return 0;
    default:
      console.error(`Unknown command: ${command}\n`);
      console.log(HELP);
      return 2;
  }
}
