-- BrandHub Voyage — 0104 (departures): two things the base schema had no place for.

-- The baggage allowance of a group flight ("2 x 23 kg + 7 kg cabine"): printed on the travel documents, asked by every customer.
ALTER TABLE departure_flight ADD COLUMN baggage text;

-- A cancelled departure keeps who cancelled it, when and why, like a cancelled booking does.
ALTER TABLE departure
  ADD COLUMN cancelled_at   timestamptz,
  ADD COLUMN cancelled_by   uuid REFERENCES app_user(id),
  ADD COLUMN cancel_reason  text;

SELECT apply_tenant_security();
