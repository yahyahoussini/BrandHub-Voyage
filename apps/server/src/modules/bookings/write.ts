// The frame every write on a file runs in: lock the row, check version and status, read the departure when the file is
// sold on one; then, once the change is made, recompute the total, announce the change and answer the file as it now is.
import type { BookingStatus } from '@voyage/shared';
import type { Row } from '../../core/db';
import type { Ctx } from '../../core/http';
import { recomputeBookingTotal } from '../../domain/booking-total';
import { type BookingEvent, emitBookingEvent } from '../../domain/hooks';
import { readFile } from './read';
import { assertDepartureAcceptsChanges, assertDepartureSells } from './rules';
import { agencyToday, assertStatus, loadBooking } from './store';
import { type DepartureContext, loadDepartureContext } from './travellers';
import { type BookingRow, isDepartureKind } from './types';

export interface FileWrite {
  booking: BookingRow;
  /** The departure with its tiers and price grid; null for a file made of free lines. */
  dc: DepartureContext | null;
  /** Today on the agency's calendar. */
  today: string;
}

export interface WriteOptions {
  version?: number;
  statuses: BookingStatus[];
  /** Completes "A file in status X cannot …" when the status is wrong. */
  action: string;
  /** The change may take a seat: the departure row is locked so two files cannot take the last seat together. */
  seats?: boolean;
  /** 'changes': the departure must still accept changes from this caller. 'sells': it must be open for sale. */
  departure?: 'changes' | 'sells';
}

export async function openWrite(ctx: Ctx, bookingId: string, opts: WriteOptions): Promise<FileWrite> {
  const booking = await loadBooking(ctx, bookingId, { lock: true, version: opts.version });
  assertStatus(booking, opts.statuses, opts.action);
  const dc = booking.departure_id && isDepartureKind(booking.kind) ? await loadDepartureContext(ctx.db, booking.departure_id, opts.seats === true) : null;
  if (dc && opts.departure === 'changes') assertDepartureAcceptsChanges(ctx, dc.departure);
  if (dc && opts.departure === 'sells') assertDepartureSells(dc.departure);
  return { booking, dc, today: await agencyToday(ctx.db, ctx.agencyId) };
}

/** `extra` adds fields beside the file in the answer (the id of the row a POST created). */
export async function closeWrite(ctx: Ctx, bookingId: string, events: BookingEvent | BookingEvent[], extra: Row = {}): Promise<Row> {
  await recomputeBookingTotal(ctx.db, bookingId);
  for (const event of [events].flat()) await emitBookingEvent(ctx, bookingId, event);
  return { ...(await readFile(ctx, bookingId)), ...extra };
}
