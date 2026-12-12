// Creating an agency: its head office, the standard roles, its first user (the owner), a cash desk and the
// usual document checklist. Used by the console, the command line and the tests. Runs on the owner connection.
import { ROLE_PRESETS } from '@voyage/shared';
import type { Db } from '../core/db';
import { conflict } from '../core/errors';
import { hashPassword } from '../core/security';

export interface ProvisionInput {
  slug: string;
  legal_name: string;
  trade_name: string;
  city?: string | null;
  phone?: string | null;
  email?: string | null;
  licence_type?: 'ODV' | 'DV' | null;
  licence_no?: string | null;
  status?: 'trial' | 'active';
  plan_code?: string | null;
  owner: { email: string; full_name: string; password: string; must_change_password?: boolean };
}

export interface ProvisionResult {
  agency_id: string;
  branch_id: string;
  owner_user_id: string;
  cash_desk_id: string;
}

const DEFAULT_REQUIREMENTS: { booking_kind: string; code: string; label: string; label_ar: string; document_kind: string | null; applies_to: string; is_mandatory: boolean; min_validity_months: number | null }[] = [
  { booking_kind: 'umrah', code: 'passport', label: 'Passeport valable 6 mois après le retour', label_ar: 'جواز سفر صالح 6 أشهر بعد العودة', document_kind: 'passport', applies_to: 'all', is_mandatory: true, min_validity_months: 6 },
  { booking_kind: 'umrah', code: 'photo', label: "Photo d'identité fond blanc", label_ar: 'صورة شخصية بخلفية بيضاء', document_kind: 'photo', applies_to: 'all', is_mandatory: true, min_validity_months: null },
  { booking_kind: 'umrah', code: 'cin', label: 'Copie de la CIN', label_ar: 'نسخة من البطاقة الوطنية', document_kind: 'cin', applies_to: 'adult', is_mandatory: true, min_validity_months: null },
  { booking_kind: 'umrah', code: 'vaccination', label: 'Certificat de vaccination méningite ACYW', label_ar: 'شهادة التلقيح ضد التهاب السحايا', document_kind: 'vaccination', applies_to: 'all', is_mandatory: true, min_validity_months: null },
  { booking_kind: 'umrah', code: 'family_book', label: 'Livret de famille (familles, mineurs)', label_ar: 'دفتر الحالة المدنية', document_kind: 'family_book', applies_to: 'minor', is_mandatory: false, min_validity_months: null },
  { booking_kind: 'umrah', code: 'parental_authorisation', label: 'Autorisation parentale (mineur sans ses deux parents)', label_ar: 'إذن ولي الأمر', document_kind: 'parental_authorisation', applies_to: 'minor', is_mandatory: false, min_validity_months: null },
  { booking_kind: 'organised_tour', code: 'passport', label: 'Passeport valable 6 mois après le retour', label_ar: 'جواز سفر صالح 6 أشهر بعد العودة', document_kind: 'passport', applies_to: 'all', is_mandatory: true, min_validity_months: 6 },
  { booking_kind: 'organised_tour', code: 'photo', label: "Photo d'identité", label_ar: 'صورة شخصية', document_kind: 'photo', applies_to: 'all', is_mandatory: false, min_validity_months: null },
];

export async function provisionAgency(db: Db, input: ProvisionInput): Promise<ProvisionResult> {
  const email = input.owner.email.trim().toLowerCase();
  if (await db.maybeOne('SELECT 1 FROM agency WHERE slug = $1', [input.slug])) throw conflict('This agency address is already taken');
  if (await db.maybeOne('SELECT 1 FROM app_user WHERE email = $1', [email])) throw conflict('This email already signs in to an agency');

  const agency = await db.insert('agency', {
    slug: input.slug,
    legal_name: input.legal_name,
    trade_name: input.trade_name,
    city: input.city ?? null,
    phone: input.phone ?? null,
    email: input.email ?? null,
    licence_type: input.licence_type ?? null,
    licence_no: input.licence_no ?? null,
    status: input.status ?? 'trial',
  });
  const agencyId = agency.id as string;

  const branch = await db.insert('branch', { agency_id: agencyId, code: 'SIEGE', name: 'Siège', city: input.city ?? null, is_head_office: true });

  let ownerRoleId = '';
  for (const preset of ROLE_PRESETS) {
    const role = await db.insert('role', { agency_id: agencyId, code: preset.code, name: preset.name.fr, permissions: preset.permissions, is_system: true });
    if (preset.code === 'owner') ownerRoleId = role.id;
  }

  const owner = await db.insert('app_user', {
    agency_id: agencyId,
    branch_id: branch.id,
    email,
    full_name: input.owner.full_name,
    password_hash: await hashPassword(input.owner.password),
    must_change_password: input.owner.must_change_password ?? false,
  });
  await db.insert('user_role', { agency_id: agencyId, user_id: owner.id, role_id: ownerRoleId, branch_id: null });

  const desk = await db.insert('cash_desk', { agency_id: agencyId, branch_id: branch.id, name: 'Caisse principale' });

  let sort = 0;
  for (const req of DEFAULT_REQUIREMENTS) {
    await db.insert('document_requirement', { agency_id: agencyId, ...req, sort_order: sort++ });
  }

  if (input.plan_code) {
    const plan = await db.maybeOne('SELECT id, price_minor, currency FROM plan WHERE code = $1', [input.plan_code]);
    if (plan) {
      await db.insert('agency_subscription', {
        agency_id: agencyId,
        plan_id: plan.id,
        status: input.status === 'active' ? 'active' : 'trial',
        starts_on: new Date().toISOString().slice(0, 10),
        price_minor: plan.price_minor,
        currency: plan.currency,
      });
    }
  }

  return { agency_id: agencyId, branch_id: branch.id, owner_user_id: owner.id, cash_desk_id: desk.id };
}
