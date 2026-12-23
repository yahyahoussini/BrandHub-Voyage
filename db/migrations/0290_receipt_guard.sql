-- BrandHub Voyage — 0290: what a receipt says cannot be rewritten, whoever asks.
-- Until here only the program kept a receipt's amount as it was taken: an UPDATE sent straight to the database, by
-- the agency's own role or by the owner of the database, could have changed it. From here the database refuses.
--   payment            everything printed on the receipt is fixed the moment it exists. What may still change is what
--                      happens to it afterwards: a cheque or an LCN goes to the bank, is cleared, bounces or is given
--                      back; a valid receipt is made void, once, with a reason. A void receipt never changes again.
--   payment_allocation which receipt pays which file is fixed; a line may be split over the instalments of that file,
--                      and at the end of the transaction the lines of a receipt never add up to more than the receipt.
--   cash_movement      the drawer's journal is only added to.
-- None of the three can be deleted. A mistake is corrected by a void, a refund or an opposite movement, all visible.
-- The refusal is a check violation (23514), which the program answers as 422 check_failed.

CREATE FUNCTION guard_payment_row() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  -- What may change after the receipt is made. Everything else is compared as a whole, so a column added to this
  -- table later is fixed too, until a migration says otherwise.
  movable text[] := ARRAY['instrument_status', 'bank_account_id', 'status', 'void_reason', 'voided_by', 'voided_at', 'notes', 'updated_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A receipt is never deleted: make it void' USING ERRCODE = '23514', CONSTRAINT = 'payment_never_deleted';
  END IF;
  IF (to_jsonb(NEW) - movable) IS DISTINCT FROM (to_jsonb(OLD) - movable) THEN
    RAISE EXCEPTION 'What a receipt says cannot be changed: make it void and take a new one' USING ERRCODE = '23514', CONSTRAINT = 'payment_frozen';
  END IF;
  IF OLD.status = 'void' AND (to_jsonb(NEW) - 'updated_at'::text) IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at'::text) THEN
    RAISE EXCEPTION 'A void receipt never changes again' USING ERRCODE = '23514', CONSTRAINT = 'payment_void_final';
  END IF;
  IF OLD.status = 'valid' AND NEW.status = 'void' AND (NEW.voided_at IS NULL OR coalesce(btrim(NEW.void_reason), '') = '') THEN
    RAISE EXCEPTION 'A receipt is made void with a reason and a time' USING ERRCODE = '23514', CONSTRAINT = 'payment_void_reason';
  END IF;
  -- The account a receipt was paid into is part of what it says; only a paper that had none gets one, at its deposit.
  IF OLD.bank_account_id IS NOT NULL AND NEW.bank_account_id IS DISTINCT FROM OLD.bank_account_id AND OLD.instrument_status IS NULL THEN
    RAISE EXCEPTION 'The bank account of this receipt cannot be changed' USING ERRCODE = '23514', CONSTRAINT = 'payment_frozen';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_payment_guard BEFORE UPDATE OR DELETE ON payment FOR EACH ROW EXECUTE FUNCTION guard_payment_row();

CREATE FUNCTION guard_payment_allocation_row() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'What a receipt pays is never deleted' USING ERRCODE = '23514', CONSTRAINT = 'payment_allocation_never_deleted';
  END IF;
  IF (NEW.id, NEW.agency_id, NEW.payment_id, NEW.booking_id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.agency_id, OLD.payment_id, OLD.booking_id, OLD.created_at) THEN
    RAISE EXCEPTION 'The receipt and the file of this line cannot be changed' USING ERRCODE = '23514', CONSTRAINT = 'payment_allocation_frozen';
  END IF;
  IF NEW.amount_minor > OLD.amount_minor THEN
    RAISE EXCEPTION 'A line can be split over instalments, never raised' USING ERRCODE = '23514', CONSTRAINT = 'payment_allocation_frozen';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_payment_allocation_guard BEFORE UPDATE OR DELETE ON payment_allocation FOR EACH ROW EXECUTE FUNCTION guard_payment_allocation_row();

-- Looked at when the transaction ends: splitting a line lowers one row, then adds another.
CREATE FUNCTION check_payment_allocation_total() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  receipt bigint;
  placed bigint;
BEGIN
  SELECT amount_minor INTO receipt FROM payment WHERE id = NEW.payment_id;
  SELECT coalesce(sum(amount_minor), 0) INTO placed FROM payment_allocation WHERE payment_id = NEW.payment_id;
  IF placed > receipt THEN
    RAISE EXCEPTION 'The lines of a receipt add up to more than the receipt' USING ERRCODE = '23514', CONSTRAINT = 'payment_allocation_total';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER trg_payment_allocation_total AFTER INSERT OR UPDATE ON payment_allocation
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_payment_allocation_total();

CREATE FUNCTION guard_cash_movement_row() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The journal of a cash drawer is only added to: write an opposite movement' USING ERRCODE = '23514', CONSTRAINT = 'cash_movement_append_only';
END $$;

CREATE TRIGGER trg_cash_movement_guard BEFORE UPDATE OR DELETE ON cash_movement FOR EACH ROW EXECUTE FUNCTION guard_cash_movement_row();
