-- BrandHub Voyage — 0013: two corrections found while the modules were written.

-- 1. "Overdue" goes by the agency's own day, not the database server's. Between midnight and 01:00 in Casablanca the
--    server (UTC) is still on yesterday, and an instalment due yesterday must already read as overdue.
CREATE OR REPLACE VIEW v_schedule_status WITH (security_invoker = true) AS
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
    WHEN s.due_on < (now() AT TIME ZONE ag.timezone)::date THEN 'overdue'
    WHEN coalesce(a.paid_minor, 0) > 0 THEN 'partial'
    ELSE 'due'
  END AS status
FROM payment_schedule s
JOIN agency ag ON ag.id = s.agency_id
LEFT JOIN LATERAL (
  SELECT sum(pa.amount_minor) AS paid_minor
  FROM payment_allocation pa
  JOIN payment pay ON pay.id = pa.payment_id AND pay.status = 'valid'
    AND (pay.instrument_status IS NULL OR pay.instrument_status NOT IN ('bounced','returned'))
  WHERE pa.schedule_id = s.id
) a ON true;

-- 2. Two services of one agency never share a code (compared without regard to case): the price list would be ambiguous.
CREATE UNIQUE INDEX service_catalog_code_uq ON service_catalog (agency_id, upper(code)) WHERE code IS NOT NULL AND code <> '';

SELECT apply_tenant_security();
