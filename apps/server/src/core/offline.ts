// Work done on a device while the internet was down reaches the server later, through the same endpoints as any
// other request. Two headers say so: X-Offline-Device (the device the user registered, see the "offline" module) and
// X-Offline-At (when the person did it on that device). Every journal line written by such a request then records
// the device and that time, beside the time the server received it.
import type { FastifyRequest } from 'fastify';
import type { SessionInfo } from './auth';
import type { Db } from './db';
import { AppError, badRequest, ruleViolation } from './errors';

export interface OfflineStamp {
  deviceId: string;
  /** The device's short code: it starts every provisional receipt number taken on it. */
  code: string;
  /** When the person did it on the device. */
  at: Date;
  /**
   * X-Offline-Receipt: the number printed on a provisional receipt, from the device's own series (code-n). A header,
   * not a field of the body, so that the request sent again after a cut connection is the very same request and its
   * Idempotency-Key answers with the receipt already made.
   */
  receiptNo: string | null;
}

/** Work older than this is refused: a device left in a drawer for months must not rewrite the agency's past. */
export const OFFLINE_MAX_AGE_DAYS = 30;
/** The device's clock may run a little ahead of the server's. */
const CLOCK_SLACK_MS = 5 * 60_000;

const RECEIPT_NO = /^[A-HJ-NP-Z2-9]{5}-[1-9]\d{0,6}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function header(req: FastifyRequest, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/** Reads and checks the two headers. null when the request was not made offline. */
export async function readOfflineStamp(db: Db, session: SessionInfo, req: FastifyRequest, now: Date): Promise<OfflineStamp | null> {
  const deviceId = header(req, 'x-offline-device');
  const atText = header(req, 'x-offline-at');
  const receiptNo = header(req, 'x-offline-receipt');
  if (deviceId === undefined && atText === undefined) {
    if (receiptNo !== undefined) throw ruleViolation('offline_receipt_without_device', 'A provisional receipt number is sent only by the device that printed it');
    return null;
  }
  if (!deviceId || !atText) throw badRequest('X-Offline-Device and X-Offline-At go together');
  if (!UUID.test(deviceId)) throw badRequest('X-Offline-Device is not a device id');
  const at = new Date(atText);
  if (Number.isNaN(at.getTime()) || !/^\d{4}-\d{2}-\d{2}T/.test(atText)) throw badRequest('X-Offline-At is not a date and time');
  if (at.getTime() > now.getTime() + CLOCK_SLACK_MS) throw badRequest('X-Offline-At is in the future: check the clock of the device');

  const device = await db.maybeOne<{ id: string; code: string; user_id: string; revoked_at: Date | null }>(
    'SELECT id, code, user_id, revoked_at FROM offline_device WHERE id = $1',
    [deviceId],
  );
  // Another user's device is answered like an unknown one: the code of a colleague's device is not a key to anything.
  if (!device || device.user_id !== session.userId) throw new AppError(403, 'device_unknown', 'This device is not registered for this user');
  if (device.revoked_at) throw new AppError(403, 'device_revoked', 'This device was revoked: what it kept can no longer be sent');
  if (now.getTime() - at.getTime() > OFFLINE_MAX_AGE_DAYS * 86_400_000) {
    throw ruleViolation('offline_too_old', `Work done offline more than ${OFFLINE_MAX_AGE_DAYS} days ago is not accepted`, { offline_at: at.toISOString(), max_days: OFFLINE_MAX_AGE_DAYS });
  }
  if (receiptNo !== undefined) {
    if (!RECEIPT_NO.test(receiptNo)) throw badRequest('X-Offline-Receipt is not a provisional receipt number (device code, a dash, a number)');
    if (!receiptNo.startsWith(`${device.code}-`)) {
      throw ruleViolation('offline_receipt_other_device', 'This provisional number belongs to another device', { device: device.code, offline_receipt_no: receiptNo });
    }
  }
  await db.exec('UPDATE offline_device SET last_seen_at = $2, last_offline_at = greatest(last_offline_at, $3) WHERE id = $1', [device.id, now, at]);
  return { deviceId: device.id, code: device.code, at, receiptNo: receiptNo ?? null };
}
