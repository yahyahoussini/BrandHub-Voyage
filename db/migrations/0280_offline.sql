-- BrandHub Voyage — 0280: the offline app.
-- A browser that keeps working when the internet drops is registered as a device of one user: a short code that is
-- unique in the agency (it starts every provisional receipt number taken on that device, so two devices never print
-- the same one) and a random key the browser needs to read what it keeps on the disk. The key is given only to the
-- user who registered the device, and never again once the device is revoked: what a revoked device or another user
-- of the same computer finds on the disk cannot be read.
-- A receipt taken offline keeps its provisional number, the device and the time it was taken; the legal number comes
-- from the gapless sequence when it reaches the server, as for any receipt.

CREATE TABLE offline_device (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id        uuid NOT NULL REFERENCES agency(id),
  user_id          uuid NOT NULL REFERENCES app_user(id),
  code             text NOT NULL CHECK (code ~ '^[A-HJ-NP-Z2-9]{5}$'),
  label            text NOT NULL CHECK (length(label) BETWEEN 1 AND 120),
  data_key         bytea NOT NULL CHECK (length(data_key) = 32),
  created_at       timestamptz NOT NULL DEFAULT now(),
  last_seen_at     timestamptz,
  last_offline_at  timestamptz,
  revoked_at       timestamptz,
  revoked_by       uuid REFERENCES app_user(id),
  revoke_reason    text CHECK (length(revoke_reason) <= 300),
  UNIQUE (agency_id, code)
);
CREATE INDEX offline_device_user_idx ON offline_device (agency_id, user_id, created_at DESC);

ALTER TABLE payment
  ADD COLUMN offline_device_id  uuid REFERENCES offline_device(id),
  ADD COLUMN offline_receipt_no text CHECK (offline_receipt_no ~ '^[A-HJ-NP-Z2-9]{5}-[1-9][0-9]{0,6}$'),
  ADD COLUMN offline_at         timestamptz,
  ADD CONSTRAINT payment_offline_fields CHECK ((offline_receipt_no IS NULL) = (offline_device_id IS NULL) AND (offline_receipt_no IS NULL) = (offline_at IS NULL));
-- A provisional number is printed once in the agency, whatever the device or the branch.
CREATE UNIQUE INDEX payment_offline_receipt_idx ON payment (agency_id, offline_receipt_no) WHERE offline_receipt_no IS NOT NULL;

CREATE OR REPLACE FUNCTION apply_tenant_security() RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables tb ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name AND tb.table_type = 'BASE TABLE'
    WHERE c.table_schema = 'public' AND c.column_name = 'agency_id'
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t.table_name);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t.table_name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I FOR ALL TO voyage_tenant USING (agency_id = app_agency_id()) WITH CHECK (agency_id = app_agency_id())', t.table_name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO voyage_tenant', t.table_name);
  END LOOP;

  -- updated_at maintenance for every table that has the column.
  FOR t IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables tb ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name AND tb.table_type = 'BASE TABLE'
    WHERE c.table_schema = 'public' AND c.column_name = 'updated_at'
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_set_updated_at ON %I', t.table_name);
    EXECUTE format('CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t.table_name);
  END LOOP;

  -- The agency's own row: readable and editable by its tenant, never another agency's.
  ALTER TABLE agency ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS tenant_own_agency ON agency;
  CREATE POLICY tenant_own_agency ON agency FOR SELECT TO voyage_tenant USING (id = app_agency_id());
  DROP POLICY IF EXISTS tenant_own_agency_update ON agency;
  CREATE POLICY tenant_own_agency_update ON agency FOR UPDATE TO voyage_tenant USING (id = app_agency_id()) WITH CHECK (id = app_agency_id());
  GRANT SELECT ON agency TO voyage_tenant;
  -- Only the descriptive columns: an agency cannot change its own status or slug.
  GRANT UPDATE (legal_name, trade_name, licence_type, licence_no, ice, rc, if_no, patente, cnss, city, address, phone, email, website,
                logo_attachment_id, default_locale, timezone, settings) ON agency TO voyage_tenant;

  GRANT SELECT ON plan TO voyage_tenant;

  -- Tighter than the default grants above:
  -- the journal is append-only, receipts and money records are never deleted, the subscription is read-only for the agency.
  REVOKE UPDATE, DELETE ON audit_log FROM voyage_tenant;
  REVOKE INSERT, UPDATE, DELETE ON agency_subscription FROM voyage_tenant;
  REVOKE DELETE ON payment, payment_allocation, refund, invoice, cash_session, cash_movement, bank_deposit, bank_deposit_item,
                   supplier_payment, commission_settlement, contract_document, passport_custody, pack_document,
                   bus_list_document, field_handover, offline_device FROM voyage_tenant;

  GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO voyage_tenant;
  GRANT SELECT ON v_booking_balance, v_schedule_status, v_departure_summary, v_passport_location TO voyage_tenant;
END $$;

SELECT apply_tenant_security();
