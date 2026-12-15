-- The pilgrim's pack (next step 10 of the build): what an agency prints for a departure's travellers.
-- 1. Groups inside a departure (Groupe A, Groupe B…), each with its guide; every traveller belongs to one or none.
-- 2. The day-by-day programme of the departure (day 1 = the departure day), in French and Arabic.
-- 3. A key for the public contact page of the departure, the address its badges' QR code opens.
-- 4. `pack_document`: a numbered, frozen copy of everything the badges, luggage tags and booklet print. Never deleted.

CREATE TABLE departure_group (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id       uuid NOT NULL REFERENCES agency(id),
  departure_id    uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  name_ar         text CHECK (name_ar IS NULL OR length(name_ar) BETWEEN 1 AND 60),
  guide_staff_id  uuid REFERENCES departure_staff(id) ON DELETE SET NULL,
  sort_order      integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 10000),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX departure_group_name_uq ON departure_group (departure_id, lower(name));
CREATE INDEX departure_group_departure_idx ON departure_group (agency_id, departure_id);

ALTER TABLE booking_traveller ADD COLUMN departure_group_id uuid REFERENCES departure_group(id) ON DELETE SET NULL;
CREATE INDEX booking_traveller_group_idx ON booking_traveller (agency_id, departure_group_id) WHERE departure_group_id IS NOT NULL;

CREATE TABLE departure_day (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  departure_id  uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  day_no        smallint NOT NULL CHECK (day_no BETWEEN 1 AND 120),
  city          text CHECK (city IS NULL OR length(city) BETWEEN 1 AND 100),
  title         text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  title_ar      text CHECK (title_ar IS NULL OR length(title_ar) BETWEEN 1 AND 200),
  body          text CHECK (body IS NULL OR length(body) <= 4000),
  body_ar       text CHECK (body_ar IS NULL OR length(body_ar) <= 4000),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (departure_id, day_no)
);
CREATE INDEX departure_day_departure_idx ON departure_day (agency_id, departure_id);

-- Random, made when the first pack is issued; the contact page shows no traveller and no document.
ALTER TABLE departure ADD COLUMN contact_key text UNIQUE CHECK (contact_key IS NULL OR contact_key ~ '^[A-Za-z0-9_-]{16,64}$');

CREATE TABLE pack_document (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  departure_id  uuid NOT NULL REFERENCES departure(id),
  number        text NOT NULL,
  issued_at     timestamptz NOT NULL DEFAULT now(),
  issued_by     uuid REFERENCES app_user(id),
  traveller_count integer NOT NULL CHECK (traveller_count >= 0),
  snapshot      jsonb NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id, number)
);
CREATE INDEX pack_document_departure_idx ON pack_document (agency_id, departure_id, issued_at DESC);

-- The same function as in 0012, with pack_document added to the documents that are never deleted.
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
                   supplier_payment, commission_settlement, contract_document, passport_custody, pack_document FROM voyage_tenant;

  GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO voyage_tenant;
  GRANT SELECT ON v_booking_balance, v_schedule_status, v_departure_summary, v_passport_location TO voyage_tenant;
END $$;

SELECT apply_tenant_security();
