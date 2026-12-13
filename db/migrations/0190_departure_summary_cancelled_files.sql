-- The departure's money picture counts cancelled files too: the fee they keep is sold, the money still on them is
-- paid, and what is owed back to their customers is shown apart. Heads and beds still count live files only.
CREATE OR REPLACE VIEW v_departure_summary WITH (security_invoker = true) AS
SELECT
  d.id AS departure_id,
  d.agency_id,
  d.capacity,
  coalesce(t.pax_confirmed, 0)::int AS pax_confirmed,
  coalesce(t.pax_option, 0)::int AS pax_option,
  coalesce(t.pax_quote, 0)::int AS pax_quote,
  coalesce(t.beds_confirmed, 0)::int AS beds_confirmed,
  coalesce(m.sold_minor, 0)::bigint AS sold_minor,
  coalesce(m.paid_minor, 0)::bigint AS paid_minor,
  coalesce(m.balance_minor, 0)::bigint AS balance_minor,
  coalesce(m.bookings_confirmed, 0)::int AS bookings_confirmed,
  coalesce(m.bookings_cancelled, 0)::int AS bookings_cancelled,
  coalesce(m.to_refund_minor, 0)::bigint AS to_refund_minor
FROM departure d
LEFT JOIN LATERAL (
  SELECT
    count(*) FILTER (WHERE b.status IN ('confirmed','completed')) AS pax_confirmed,
    count(*) FILTER (WHERE b.status = 'option') AS pax_option,
    count(*) FILTER (WHERE b.status = 'quote') AS pax_quote,
    count(*) FILTER (WHERE b.status IN ('confirmed','completed') AND bt.occupancy > 0) AS beds_confirmed
  FROM booking b
  JOIN booking_traveller bt ON bt.booking_id = b.id AND bt.status = 'active'
  WHERE b.departure_id = d.id
) t ON true
LEFT JOIN LATERAL (
  SELECT
    sum(f.owed_minor) AS sold_minor,
    sum(f.net_paid_minor) AS paid_minor,
    sum(greatest(f.owed_minor - f.net_paid_minor, 0)) AS balance_minor,
    sum(greatest(f.net_paid_minor - f.owed_minor, 0)) AS to_refund_minor,
    count(*) FILTER (WHERE f.status IN ('confirmed','completed')) AS bookings_confirmed,
    count(*) FILTER (WHERE f.status = 'cancelled') AS bookings_cancelled
  FROM (
    SELECT b.status,
           CASE WHEN b.status = 'cancelled' THEN b.cancellation_fee_minor ELSE b.total_minor END AS owed_minor,
           vb.paid_minor - vb.refunded_minor AS net_paid_minor
    FROM booking b
    JOIN v_booking_balance vb ON vb.booking_id = b.id
    WHERE b.departure_id = d.id
      AND (b.status IN ('confirmed','completed')
           OR (b.status = 'cancelled' AND (b.cancellation_fee_minor > 0 OR vb.paid_minor > 0 OR vb.refunded_minor > 0)))
  ) f
) m ON true;
