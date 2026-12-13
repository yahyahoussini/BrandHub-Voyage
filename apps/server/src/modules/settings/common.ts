// Pieces the settings routes share: request-schema helpers and what the agency page shows of its subscription.
import { z } from 'zod';
import type { Db } from '../../core/db';

/** Optional text that stores '' as null, with its own length limit. */
export const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v === '' ? null : v));

export const zEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(200)
  .refine((v) => z.email().safeParse(v).success, 'Invalid e-mail address');

export const zOptEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(200)
  .nullish()
  .transform((v) => (v === '' ? null : v))
  .refine((v) => v == null || z.email().safeParse(v).success, 'Invalid e-mail address');

/** Escapes what LIKE treats as a wildcard, so a search for "50%" looks for those three characters. */
export function likeEscape(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

// The period that covers today. Dates are read in Moroccan time, like BrandHub's back office reads them.
const CURRENT_SUBSCRIPTION_SQL = `
  SELECT s.status, s.starts_on, s.ends_on, p.code AS plan_code, p.name AS plan_name, p.max_users, p.max_branches
  FROM agency_subscription s JOIN plan p ON p.id = s.plan_id
  WHERE s.status IN ('trial', 'active', 'past_due')
    AND s.starts_on <= (now() AT TIME ZONE 'Africa/Casablanca')::date
    AND (s.ends_on IS NULL OR s.ends_on >= (now() AT TIME ZONE 'Africa/Casablanca')::date)
  ORDER BY s.starts_on DESC, s.created_at DESC
  LIMIT 1`;

export interface CurrentSubscription {
  status: string;
  starts_on: string;
  ends_on: string | null;
  plan_code: string;
  plan_name: string;
  max_users: number | null;
  max_branches: number | null;
}

/** The subscription in force today, or null when BrandHub has not attached one. Shown to the agency, never changed by it. */
export async function currentSubscription(db: Db): Promise<CurrentSubscription | null> {
  return db.maybeOne<CurrentSubscription>(CURRENT_SUBSCRIPTION_SQL);
}

export async function countActiveUsers(db: Db): Promise<number> {
  return (await db.scalar<number>('SELECT count(*)::int FROM app_user WHERE is_active')) ?? 0;
}

export async function countActiveBranches(db: Db): Promise<number> {
  return (await db.scalar<number>('SELECT count(*)::int FROM branch WHERE is_active')) ?? 0;
}
