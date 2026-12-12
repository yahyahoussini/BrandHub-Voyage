// The one definition of what a booking is worth, used by every module that changes lines, discounts or status.
//   live booking      : total = sum of its non-cancelled lines − discount
//   cancelled booking : total = the cancellation fee kept by the agency
import type { Db } from '../core/db';

export async function recomputeBookingTotal(db: Db, bookingId: string): Promise<number> {
  const row = await db.one<{ total_minor: number }>(
    `UPDATE booking b SET total_minor = CASE
         WHEN b.status = 'cancelled' THEN b.cancellation_fee_minor
         ELSE greatest(coalesce((SELECT sum(l.total_minor) FROM booking_line l WHERE l.booking_id = b.id AND l.status <> 'cancelled'), 0) - b.discount_minor, 0)
       END,
       version = b.version + 1
     WHERE b.id = $1 RETURNING total_minor`,
    [bookingId],
    'Booking',
  );
  return row.total_minor;
}
