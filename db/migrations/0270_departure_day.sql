-- BrandHub Voyage — 0270: departure day and the guide on the phone.
-- Before the trip: the meetings with the travellers (day, time, place) and who came; the papers and items handed to
-- each traveller (badge, tags, booklet, e-visa copy, ticket…), with when and by whom. On the trip: roll calls at the
-- airport, on a bus or at a hotel door, each a list of who is here and who is missing, marked on a phone; and the
-- Nusuk permit slots (Rawdah, Umrah) recorded per pilgrim. Room numbers come from the rooming board, passports from
-- their custody record: neither is copied here.
-- A new right, departures.field, lets the guide write these without being able to change the departure itself.

CREATE TABLE departure_meeting (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  departure_id  uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  meeting_date  date NOT NULL,
  meeting_time  time NOT NULL,
  place         text NOT NULL CHECK (length(place) BETWEEN 1 AND 200),
  notes         text CHECK (length(notes) <= 1000),
  created_by    uuid REFERENCES app_user(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX departure_meeting_departure_idx ON departure_meeting (agency_id, departure_id, meeting_date, meeting_time);

-- Who came to a meeting. No row: not marked yet.
CREATE TABLE meeting_attendance (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id             uuid NOT NULL REFERENCES agency(id),
  meeting_id            uuid NOT NULL REFERENCES departure_meeting(id) ON DELETE CASCADE,
  booking_traveller_id  uuid NOT NULL REFERENCES booking_traveller(id) ON DELETE CASCADE,
  status                text NOT NULL CHECK (status IN ('present','absent','excused')),
  marked_at             timestamptz NOT NULL,
  marked_by             uuid REFERENCES app_user(id),
  UNIQUE (meeting_id, booking_traveller_id)
);

-- An item handed to a traveller. A mistaken line is cancelled, never deleted, so the history stays.
CREATE TABLE field_handover (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id             uuid NOT NULL REFERENCES agency(id),
  departure_id          uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  booking_traveller_id  uuid NOT NULL REFERENCES booking_traveller(id) ON DELETE CASCADE,
  item                  text NOT NULL CHECK (item IN ('badge','luggage_tags','booklet','evisa_copy','ticket','insurance_certificate','kit','other')),
  label                 text CHECK (length(label) BETWEEN 1 AND 80),
  note                  text CHECK (length(note) <= 500),
  handed_at             timestamptz NOT NULL,
  handed_by             uuid REFERENCES app_user(id),
  cancelled_at          timestamptz,
  cancelled_by          uuid REFERENCES app_user(id),
  cancel_reason         text CHECK (length(cancel_reason) <= 300),
  created_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (item <> 'other' OR label IS NOT NULL)
);
CREATE INDEX field_handover_departure_idx ON field_handover (agency_id, departure_id, booking_traveller_id);
-- One standing hand-over per traveller and item (an "other" item is told apart by its label).
CREATE UNIQUE INDEX field_handover_once_idx ON field_handover (booking_traveller_id, item, lower(coalesce(label, ''))) WHERE cancelled_at IS NULL;

-- A roll call: who is expected is copied when it starts, so a later change to a bus does not change a call under way.
CREATE TABLE roll_call (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  departure_id  uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('airport','bus','hotel','other')),
  bus_id        uuid REFERENCES departure_bus(id) ON DELETE SET NULL,
  label         text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  started_at    timestamptz NOT NULL,
  started_by    uuid REFERENCES app_user(id),
  closed_at     timestamptz,
  closed_by     uuid REFERENCES app_user(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX roll_call_departure_idx ON roll_call (agency_id, departure_id, started_at DESC);

CREATE TABLE roll_call_entry (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id             uuid NOT NULL REFERENCES agency(id),
  roll_call_id          uuid NOT NULL REFERENCES roll_call(id) ON DELETE CASCADE,
  booking_traveller_id  uuid NOT NULL REFERENCES booking_traveller(id) ON DELETE CASCADE,
  status                text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','here','absent')),
  marked_at             timestamptz,
  marked_by             uuid REFERENCES app_user(id),
  sort_order            integer NOT NULL DEFAULT 0,
  UNIQUE (roll_call_id, booking_traveller_id)
);
CREATE INDEX roll_call_entry_call_idx ON roll_call_entry (agency_id, roll_call_id, sort_order);

-- A Nusuk permit slot of one pilgrim, as recorded from Nusuk (times are Saudi local time, as Nusuk shows them).
CREATE TABLE nusuk_permit (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id             uuid NOT NULL REFERENCES agency(id),
  departure_id          uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  booking_traveller_id  uuid NOT NULL REFERENCES booking_traveller(id) ON DELETE CASCADE,
  kind                  text NOT NULL CHECK (kind IN ('rawdah','umrah')),
  slot_date             date NOT NULL,
  slot_time             time NOT NULL,
  end_time              time,
  reference             text CHECK (length(reference) BETWEEN 1 AND 60),
  notes                 text CHECK (length(notes) <= 300),
  created_by            uuid REFERENCES app_user(id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (end_time IS NULL OR end_time > slot_time)
);
CREATE INDEX nusuk_permit_departure_idx ON nusuk_permit (agency_id, departure_id, slot_date, slot_time);
CREATE UNIQUE INDEX nusuk_permit_once_idx ON nusuk_permit (booking_traveller_id, kind, slot_date, slot_time);

-- The new right goes to the standard roles that run or accompany a trip; an agency's own roles are left as they are.
UPDATE role SET permissions = array_append(permissions, 'departures.field')
WHERE is_system AND code IN ('owner','director','branch_manager','operations','guide') AND NOT ('departures.field' = ANY (permissions));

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
                   bus_list_document, field_handover FROM voyage_tenant;

  GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO voyage_tenant;
  GRANT SELECT ON v_booking_balance, v_schedule_status, v_departure_summary, v_passport_location TO voyage_tenant;
END $$;

SELECT apply_tenant_security();
