-- BrandHub Voyage — 0161 (commissions): corrections after a settlement was paid, and the trace of a settlement.
--
-- An entry in a paid settlement is never changed and amounts are never negative. When a file changes afterwards and
-- less is due than was paid, the difference is recorded as a deduction: an entry with is_deduction = true whose
-- status is always 'cancelled', so that anyone adding up non-cancelled entries never counts it as a commission.
-- It is taken off the earner's next settlement: settlement_id then says which one took it back.
-- Readers: commission really due or paid = non-cancelled entries − deductions.

ALTER TABLE commission_entry
  ADD COLUMN is_deduction boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT commission_entry_deduction_ck CHECK (NOT is_deduction OR status = 'cancelled');

CREATE INDEX commission_entry_deduction_idx ON commission_entry (agency_id, partner_id) WHERE is_deduction;

-- Who paid a settlement and from which drawer (cash only: the expense row written for it), who voided it and why.
ALTER TABLE commission_settlement
  ADD COLUMN paid_by         uuid REFERENCES app_user(id),
  ADD COLUMN cash_session_id uuid REFERENCES cash_session(id),
  ADD COLUMN expense_id      uuid REFERENCES expense(id),
  ADD COLUMN voided_at       timestamptz,
  ADD COLUMN voided_by       uuid REFERENCES app_user(id),
  ADD COLUMN void_reason     text;

SELECT apply_tenant_security();
