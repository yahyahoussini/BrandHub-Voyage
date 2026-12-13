-- BrandHub Voyage — 0105 (money): an expense can be voided, never deleted once it touched a drawer.
-- A cash expense whose session is closed cannot be edited any more; it is voided (who, when, why) and the cash
-- comes back as a reversing movement in an open session of the same desk.
-- Readers that add up expenses (reports, P&L) must ignore rows where voided_at IS NOT NULL.

ALTER TABLE expense
  ADD COLUMN voided_at   timestamptz,
  ADD COLUMN voided_by   uuid REFERENCES app_user(id),
  ADD COLUMN void_reason text;

CREATE INDEX expense_live_idx ON expense (agency_id, paid_on DESC) WHERE voided_at IS NULL;

SELECT apply_tenant_security();
