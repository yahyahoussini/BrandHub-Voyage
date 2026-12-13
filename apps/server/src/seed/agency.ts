// Area 1 — the agency itself: its legal profile and rules, the Rabat branch, and four accounts beside the owner.
import { type SeedContext, type SeedUser, nextPhone } from './context';

interface NewUser {
  role: string;
  email: string;
  full_name: string;
  /** Home branch, by the seed's key. */
  branch: 'casablanca' | 'rabat';
  /** true: the role only applies in the home branch, so the account sees that branch's files only. */
  limited: boolean;
}

const USERS: NewUser[] = [
  { role: 'sales_agent', email: 'salma.bennani@al-manar.example.test', full_name: 'Salma Bennani', branch: 'casablanca', limited: false },
  { role: 'cashier', email: 'youssef.elidrissi@al-manar.example.test', full_name: 'Youssef El Idrissi', branch: 'casablanca', limited: false },
  { role: 'accountant', email: 'nadia.tazi@al-manar.example.test', full_name: 'Nadia Tazi', branch: 'casablanca', limited: false },
  { role: 'branch_manager', email: 'karim.ouazzani@al-manar.example.test', full_name: 'Karim Ouazzani', branch: 'rabat', limited: true },
];

export async function seedAgency(ctx: SeedContext, signInAs: (email: string, password: string) => Promise<SeedUser['api']>): Promise<void> {
  const { api, ids } = ctx;

  await api.patch('/agency', {
    licence_type: 'ODV',
    licence_no: 'ODV-DEMO-0000',
    ice: '000000000000000',
    rc: 'DEMO-000000',
    if_no: '00000000',
    patente: '00000000',
    cnss: '0000000',
    address: '12 boulevard de la Démonstration, Maârif',
    city: 'Casablanca',
    phone: nextPhone(ctx),
    email: 'contact@al-manar.example.test',
    website: 'https://al-manar.example.test',
    settings: {
      document_footer: 'Al Manar Voyages est une agence fictive : ce document de démonstration ne vaut ni reçu ni contrat.',
      quote_valid_days: 10,
    },
  });

  const branches = await api.get('/branches');
  const head = branches.items.find((b: any) => b.is_head_office);
  if (!head) throw new Error('Seed: the new agency has no head office');
  await api.patch(`/branches/${head.id}`, { name: 'Siège Casablanca', address: '12 boulevard de la Démonstration, Maârif', phone: nextPhone(ctx) });
  ids.set('branch', 'casablanca', head.id);
  const rabat = await api.post('/branches', { code: 'RABAT', name: 'Agence Rabat Agdal', city: 'Rabat', address: '5 avenue de la Démonstration, Agdal', phone: nextPhone(ctx) });
  ids.set('branch', 'rabat', rabat.id);

  const roles = await api.get('/roles');
  const roleId = (code: string): string => {
    const role = roles.items.find((r: any) => r.code === code);
    if (!role) throw new Error(`Seed: the standard role "${code}" is missing from GET /roles`);
    return role.id as string;
  };

  for (const u of USERS) {
    const branchId = ids.get('branch', u.branch);
    // This endpoint refuses an Idempotency-Key: its answer carries the one-time password.
    const created = await api.post(
      '/users',
      { email: u.email, full_name: u.full_name, phone: nextPhone(ctx), branch_id: branchId, roles: [{ role_id: roleId(u.role), branch_id: u.limited ? branchId : null }] },
      { idempotencyKey: false },
    );
    ids.set('user', u.role, created.id);
    ctx.users[u.role] = { id: created.id, email: created.email, full_name: created.full_name, role: u.role, api: await signInAs(created.email, created.temporary_password) };
  }

  ctx.log(`Agence : profil complété, ${ids.count('branch')} agences (Casablanca, Rabat), ${ids.count('user')} comptes en plus du propriétaire.`);
}
