// /agency: the agency's identity (legal mentions printed on receipts and contracts) and the rules its owner may change.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  type AgencySettings,
  DEFAULT_AGENCY_SETTINGS,
  LOCALES,
  PACK_ADVICE_MAX,
  PACK_USEFUL_PHONES_MAX,
  type PilgrimPackSettings,
  WHATSAPP_MESSAGE_KINDS,
  WHATSAPP_TEMPLATE_MAX,
  type WhatsappMessageKind,
  bracketsBalanced,
  resolveSettings,
  unknownPlaceholders,
} from '@voyage/shared';
import type { Db } from '../../core/db';
import { ruleViolation } from '../../core/errors';
import { route, zId, zMoney } from '../../core/http';
import { planLimits, planUsage } from '../../domain/plan-limits';
import { currentSubscription, optText, zOptEmail } from './common';

const zBasisPoints = z.number().int().min(0).max(10_000);
const zPrefix = z.string().regex(/^[A-Z0-9]{1,6}$/, 'Expected 1 to 6 characters among A-Z and 0-9');

// A wording is checked when it is saved, not when a message is prepared: a value name the message does not know
// (a typing mistake) would reach the customer between its braces.
function zWording(kind: WhatsappMessageKind) {
  return z
    .string()
    .trim()
    .min(1)
    .max(WHATSAPP_TEMPLATE_MAX)
    .refine((text) => unknownPlaceholders(kind, text).length === 0, { message: 'The wording names a value this message does not have' })
    .refine(bracketsBalanced, { message: 'Square brackets must come in pairs' });
}
const zWhatsappTemplates = z
  .strictObject(
    Object.fromEntries(WHATSAPP_MESSAGE_KINDS.map((kind) => [kind, z.strictObject(Object.fromEntries(LOCALES.map((locale) => [locale, zWording(kind)]))).partial()])),
  )
  .partial();

const zPackPhone = z.string().trim().min(6).max(40).regex(/^\+?[\d\s().\-/]{6,}$/, 'Invalid phone number');
const zPilgrimPack = z.strictObject({
  emergency_phone: zPackPhone.nullable(),
  advice: z.string().trim().max(PACK_ADVICE_MAX),
  advice_ar: z.string().trim().max(PACK_ADVICE_MAX),
  useful_phones: z
    .array(z.strictObject({ label: z.string().trim().min(1).max(80), label_ar: z.string().trim().min(1).max(80).nullable(), phone: zPackPhone }))
    .max(PACK_USEFUL_PHONES_MAX),
  badge_shows: z.strictObject({
    photo: z.boolean(),
    name_ar: z.boolean(),
    hotels: z.boolean(),
    guide: z.boolean(),
    agency_phone: z.boolean(),
    emergency_phone: z.boolean(),
    qr: z.boolean(),
  }),
  tags_per_traveller: z.number().int().min(1).max(6),
}) satisfies z.ZodType<PilgrimPackSettings>;

// One entry per rule in AgencySettings: `satisfies` makes the compiler refuse a rule added to the shared type and forgotten here.
const settingsShape = {
  deposit_percent: z.number().int().min(0).max(100),
  balance_due_days_before: z.number().int().min(0).max(365),
  option_hold_hours: z.number().int().min(1).max(2160),
  quote_valid_days: z.number().int().min(0).max(365),
  stamp_duty_cash_enabled: z.boolean(),
  stamp_duty_cash_bp: zBasisPoints,
  cash_alert_minor: zMoney,
  margin_vat_rate_bp: zBasisPoints,
  booking_ref_prefix: zPrefix,
  receipt_prefix: zPrefix,
  invoice_prefix: zPrefix,
  document_footer: z.string().trim().max(1000),
  mahram_required_under_age: z.number().int().min(1).max(120).nullable(),
  passport_min_validity_months: z.number().int().min(0).max(24),
  meningitis_validity_years: z.number().int().min(1).max(10),
  passport_storage_places: z
    .array(z.string().trim().min(1).max(60))
    .max(60)
    .refine((places) => new Set(places.map((place) => place.toLowerCase())).size === places.length, 'The same place is listed twice'),
  whatsapp_templates: zWhatsappTemplates,
  idle_lock_minutes: z.number().int().min(0).max(240),
  pilgrim_pack: zPilgrimPack,
} satisfies Record<keyof AgencySettings, z.ZodTypeAny>;

const settingsPatch = z.strictObject(settingsShape).partial();

const agencyPatch = z.strictObject({
  legal_name: z.string().trim().min(2).max(200).optional(),
  trade_name: z.string().trim().min(2).max(200).optional(),
  licence_type: z.enum(['ODV', 'DV']).nullable().optional(),
  licence_no: optText(60),
  ice: optText(20).refine((v) => v == null || /^\d{15}$/.test(v), 'An ICE has 15 digits'),
  rc: optText(60),
  if_no: optText(60),
  patente: optText(60),
  cnss: optText(60),
  address: optText(300),
  city: optText(100),
  phone: optText(40).refine((v) => v == null || /^\+?[\d\s().\-/]{6,}$/.test(v), 'Invalid phone number'),
  email: zOptEmail,
  website: optText(200).refine((v) => v == null || /^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(v), 'Invalid web address'),
  default_locale: z.enum(LOCALES).optional(),
  logo_attachment_id: zId.nullable().optional(),
  settings: settingsPatch.optional(),
});

async function readAgency(db: Db, agencyId: string) {
  const row = await db.get('agency', agencyId, 'Agency');
  return {
    ...row,
    default_currency: String(row.default_currency).trim(),
    settings: resolveSettings(row.settings),
    settings_defaults: DEFAULT_AGENCY_SETTINGS,
    subscription: await currentSubscription(db),
    // What the plan allows and what is used of it. The limits are those the server enforces: they stay those of the last
    // period when it has ended and BrandHub has not written the next one, so they may be set while `subscription` is null.
    limits: await planLimits(db),
    usage: await planUsage(db),
  };
}

export function registerAgencyRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/agency',
    permission: null,
    handler: async (ctx) => readAgency(ctx.db, ctx.agencyId),
  });

  route(app, {
    method: 'PATCH',
    url: '/agency',
    permission: 'settings.manage',
    body: agencyPatch,
    handler: async (ctx, { body }) => {
      const { settings: settingsChange, ...profile } = body;
      // Rules are merged into what is stored: hold the row so two saves at once cannot drop each other's keys.
      const current = await ctx.db.one('SELECT * FROM agency WHERE id = $1 FOR UPDATE', [ctx.agencyId], 'Agency');

      if (profile.logo_attachment_id) {
        const logo = await ctx.db.maybeOne('SELECT entity_type, mime_type FROM attachment WHERE id = $1', [profile.logo_attachment_id]);
        if (!logo || logo.entity_type !== 'agency' || !String(logo.mime_type).startsWith('image/')) {
          throw ruleViolation('bad_logo', 'The logo must be an image uploaded for the agency');
        }
      }

      const changedProfile = Object.entries(profile)
        .filter(([key, value]) => value !== undefined && value !== current[key])
        .map(([key]) => key);

      const stored = (current.settings ?? {}) as Partial<AgencySettings>;
      const before = resolveSettings(stored);
      const changedSettings: Record<string, { from: unknown; to: unknown }> = {};
      for (const [key, value] of Object.entries(settingsChange ?? {})) {
        const from = before[key as keyof AgencySettings];
        // A list or a set of wordings is compared by what it holds: the same places sent again are not a change.
        const same = typeof value === 'object' && value !== null ? JSON.stringify(value) === JSON.stringify(from) : value === from;
        if (value !== undefined && !same) changedSettings[key] = { from, to: value };
      }
      const settingsMoved = Object.keys(changedSettings).length > 0;

      if (changedProfile.length > 0 || settingsMoved) {
        await ctx.db.update('agency', ctx.agencyId, { ...profile, settings: settingsMoved ? { ...stored, ...settingsChange } : undefined }, 'Agency');
      }
      if (changedProfile.length > 0) await ctx.audit('agency.updated', 'agency', ctx.agencyId, 'Agency profile updated', { changed: changedProfile });
      if (settingsMoved) await ctx.audit('agency.settings_updated', 'agency', ctx.agencyId, 'Agency rules updated', { changed: changedSettings });
      return readAgency(ctx.db, ctx.agencyId);
    },
  });
}
