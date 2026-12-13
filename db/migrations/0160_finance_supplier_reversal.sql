-- BrandHub Voyage — 0160 (finance): a supplier payment is never deleted and cannot have a negative twin
-- (amount_minor > 0), so a wrong one is reversed: who, when, why. A reversed payment no longer counts against
-- its invoice, the supplier's statement or the payables. Readers that add up supplier payments must ignore rows
-- where reversed_at IS NOT NULL.
-- A supplier invoice is voided the same way (status 'void' already exists; these columns say who, when, why).

ALTER TABLE supplier_payment
  ADD COLUMN reversed_at    timestamptz,
  ADD COLUMN reversed_by    uuid REFERENCES app_user(id),
  ADD COLUMN reverse_reason text;

CREATE INDEX supplier_payment_live_idx ON supplier_payment (agency_id, supplier_id, paid_on DESC) WHERE reversed_at IS NULL;

ALTER TABLE supplier_invoice
  ADD COLUMN voided_at   timestamptz,
  ADD COLUMN voided_by   uuid REFERENCES app_user(id),
  ADD COLUMN void_reason text;

SELECT apply_tenant_security();
