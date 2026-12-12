-- BrandHub Voyage — 0011: read models shared by several modules.
-- security_invoker makes each view obey the row-level security of the caller.

-- Where a booking stands with money. paid = valid receipts allocated to it (a bounced or returned cheque does not count);
-- refunded = refunds actually paid out; balance = what the customer still owes (negative = the agency owes the customer).
CREATE VIEW v_booking_balance WITH (security_invoker = true) AS
SELECT
  b.id AS booking_id,
  b.agency_id,
  b.total_minor,
  coalesce(p.paid_minor, 0)::bigint AS paid_minor,
  coalesce(p.pending_instrument_minor, 0)::bigint AS pending_instrument_minor,
  coalesce(r.refunded_minor, 0)::bigint AS refunded_minor,
  (b.total_minor - coalesce(p.paid_minor, 0) + coalesce(r.refunded_minor, 0))::bigint AS balance_minor
FROM booking b
LEFT JOIN LATERAL (
  SELECT
    sum(pa.amount_minor) FILTER (WHERE pay.instrument_status IS NULL OR pay.instrument_status NOT IN ('bounced','returned')) AS paid_minor,
    sum(pa.amount_minor) FILTER (WHERE pay.instrument_status IN ('in_hand','deposited')) AS pending_instrument_minor
  FROM payment_allocation pa
  JOIN payment pay ON pay.id = pa.payment_id AND pay.status = 'valid'
  WHERE pa.booking_id = b.id
) p ON true
LEFT JOIN LATERAL (
  SELECT sum(rf.amount_minor) AS refunded_minor
  FROM refund rf
  WHERE rf.booking_id = b.id AND rf.status = 'paid'
) r ON true;

-- Each instalment with what has been paid against it.
CREATE VIEW v_schedule_status WITH (security_invoker = true) AS
SELECT
  s.id AS schedule_id,
  s.agency_id,
  s.booking_id,
  s.seq,
  s.label,
  s.due_on,
  s.amount_minor,
  s.is_cancelled,
  coalesce(a.paid_minor, 0)::bigint AS paid_minor,
  greatest(s.amount_minor - coalesce(a.paid_minor, 0), 0)::bigint AS remaining_minor,
  CASE
    WHEN s.is_cancelled THEN 'cancelled'
    WHEN coalesce(a.paid_minor, 0) >= s.amount_minor THEN 'paid'
    WHEN s.due_on < current_date THEN 'overdue'
    WHEN coalesce(a.paid_minor, 0) > 0 THEN 'partial'
    ELSE 'due'
  END AS status
FROM payment_schedule s
LEFT JOIN LATERAL (
  SELECT sum(pa.amount_minor) AS paid_minor
  FROM payment_allocation pa
  JOIN payment pay ON pay.id = pa.payment_id AND pay.status = 'valid'
    AND (pay.instrument_status IS NULL OR pay.instrument_status NOT IN ('bounced','returned'))
  WHERE pa.schedule_id = s.id
) a ON true;

-- Head-count and money of a departure, from its live bookings.
CREATE VIEW v_departure_summary WITH (security_invoker = true) AS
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
  coalesce(m.bookings_confirmed, 0)::int AS bookings_confirmed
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
    sum(b.total_minor) AS sold_minor,
    sum(vb.paid_minor - vb.refunded_minor) AS paid_minor,
    sum(vb.balance_minor) AS balance_minor,
    count(*) AS bookings_confirmed
  FROM booking b
  JOIN v_booking_balance vb ON vb.booking_id = b.id
  WHERE b.departure_id = d.id AND b.status IN ('confirmed','completed')
) m ON true;

-- Where each passport is now: the latest custody row per person.
CREATE VIEW v_passport_location WITH (security_invoker = true) AS
SELECT DISTINCT ON (pc.agency_id, pc.person_id)
  pc.agency_id,
  pc.person_id,
  pc.person_document_id,
  pc.booking_traveller_id,
  pc.action AS last_action,
  pc.at AS last_at,
  pc.location,
  pc.counterparty,
  CASE pc.action
    WHEN 'received_from_customer' THEN 'agency'
    WHEN 'returned_from_partner' THEN 'agency'
    WHEN 'sent_to_partner' THEN 'partner'
    WHEN 'handed_to_guide' THEN 'guide'
    WHEN 'returned_to_customer' THEN 'customer'
    WHEN 'lost' THEN 'lost'
  END AS holder
FROM passport_custody pc
ORDER BY pc.agency_id, pc.person_id, pc.at DESC, pc.created_at DESC;
