-- Buses and seats (next step 12 of the build): the coaches that carry a departure's travellers, for the whole trip
-- or for one stay (Makkah, Madinah…), who sits in which, and the printed bus lists.
-- 1. `departure_bus`: one coach: its name on the lists, company, plate, seats, driver, the guide on board.
--    A bus with no stay serves the whole trip; with a stay, only that stay's transfers and visits.
-- 2. `bus_seat`: a traveller on a bus, with a seat number or none yet. A traveller rides one bus per leg; the
--    application checks it under the departure's lock (a whole-trip bus counts for every leg).
-- 3. `bus_list_document`: a numbered, frozen copy of every bus with its passengers, as printed. Never deleted.

CREATE TABLE departure_bus (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id       uuid NOT NULL REFERENCES agency(id),
  departure_id    uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  stay_id         uuid REFERENCES departure_stay(id) ON DELETE CASCADE,
  label           text NOT NULL CHECK (length(label) BETWEEN 1 AND 40),
  label_ar        text CHECK (label_ar IS NULL OR length(label_ar) BETWEEN 1 AND 40),
  company         text CHECK (company IS NULL OR length(company) BETWEEN 1 AND 120),
  plate           text CHECK (plate IS NULL OR length(plate) BETWEEN 1 AND 20),
  capacity        smallint NOT NULL CHECK (capacity BETWEEN 1 AND 90),
  driver_name     text CHECK (driver_name IS NULL OR length(driver_name) BETWEEN 1 AND 120),
  driver_phone    text CHECK (driver_phone IS NULL OR length(driver_phone) BETWEEN 3 AND 30),
  guide_staff_id  uuid REFERENCES departure_staff(id) ON DELETE SET NULL,
  notes           text CHECK (notes IS NULL OR length(notes) <= 1000),
  sort_order      integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 10000),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX departure_bus_label_uq ON departure_bus (departure_id, lower(label));
CREATE INDEX departure_bus_departure_idx ON departure_bus (agency_id, departure_id);
CREATE INDEX departure_bus_stay_idx ON departure_bus (stay_id) WHERE stay_id IS NOT NULL;

CREATE TABLE bus_seat (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id             uuid NOT NULL REFERENCES agency(id),
  bus_id                uuid NOT NULL REFERENCES departure_bus(id) ON DELETE CASCADE,
  booking_traveller_id  uuid NOT NULL REFERENCES booking_traveller(id) ON DELETE CASCADE,
  seat_no               smallint CHECK (seat_no IS NULL OR seat_no BETWEEN 1 AND 90),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bus_id, booking_traveller_id),
  UNIQUE (bus_id, seat_no)
);
CREATE INDEX bus_seat_traveller_idx ON bus_seat (agency_id, booking_traveller_id);

CREATE TABLE bus_list_document (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id        uuid NOT NULL REFERENCES agency(id),
  departure_id     uuid NOT NULL REFERENCES departure(id),
  number           text NOT NULL,
  issued_at        timestamptz NOT NULL DEFAULT now(),
  issued_by        uuid REFERENCES app_user(id),
  bus_count        integer NOT NULL CHECK (bus_count >= 0),
  traveller_count  integer NOT NULL CHECK (traveller_count >= 0),
  snapshot         jsonb NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id, number)
);
CREATE INDEX bus_list_document_departure_idx ON bus_list_document (agency_id, departure_id, issued_at DESC);

-- The same function as in 0240, with bus_list_document added to the documents that are never deleted.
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
                   bus_list_document FROM voyage_tenant;

  GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO voyage_tenant;
  GRANT SELECT ON v_booking_balance, v_schedule_status, v_departure_summary, v_passport_location TO voyage_tenant;
END $$;

SELECT apply_tenant_security();
