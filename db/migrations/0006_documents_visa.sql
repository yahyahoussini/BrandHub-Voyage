-- BrandHub Voyage — 0006: the paper chain. Which documents each traveller owes, where each passport is,
-- and where each visa stands, up to the traveller's entry into and exit from the country.

CREATE TABLE document_requirement (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  -- Either attached to one departure, or a default for a kind of booking (departure_id null).
  departure_id  uuid REFERENCES departure(id) ON DELETE CASCADE,
  booking_kind  text CHECK (booking_kind IN ('umrah','organised_tour','alacarte','umrah_service','single_service')),
  code          text NOT NULL,
  label         text NOT NULL,
  label_ar      text,
  -- The person_document kind that satisfies it, when there is one (passport, vaccination, photo…).
  document_kind text,
  applies_to    text NOT NULL DEFAULT 'all' CHECK (applies_to IN ('all','adult','minor','woman','man')),
  is_mandatory  boolean NOT NULL DEFAULT true,
  -- For a passport: months of validity required after the return date.
  min_validity_months integer CHECK (min_validity_months IS NULL OR min_validity_months >= 0),
  sort_order    integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX document_requirement_agency_idx ON document_requirement (agency_id, departure_id, booking_kind);

CREATE TABLE document_check (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id             uuid NOT NULL REFERENCES agency(id),
  booking_traveller_id  uuid NOT NULL REFERENCES booking_traveller(id) ON DELETE CASCADE,
  requirement_id        uuid NOT NULL REFERENCES document_requirement(id) ON DELETE CASCADE,
  status                text NOT NULL DEFAULT 'missing' CHECK (status IN ('missing','received','verified','rejected','waived')),
  person_document_id    uuid REFERENCES person_document(id),
  note                  text,
  checked_by            uuid REFERENCES app_user(id),
  checked_at            timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_traveller_id, requirement_id)
);
CREATE INDEX document_check_agency_idx ON document_check (agency_id, status);

CREATE TABLE visa_case (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id             uuid NOT NULL REFERENCES agency(id),
  booking_traveller_id  uuid NOT NULL REFERENCES booking_traveller(id) ON DELETE CASCADE,
  departure_id          uuid REFERENCES departure(id),
  kind                  text NOT NULL DEFAULT 'umrah' CHECK (kind IN ('umrah','tourist','schengen','transit','other')),
  destination_country   char(2),
  status                text NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','documents_pending','ready_to_submit','submitted','approved','rejected','cancelled')),
  -- The Saudi company (or other intermediary) the request goes through.
  supplier_id           uuid REFERENCES supplier(id),
  application_ref       text,
  submitted_on          date,
  decided_on            date,
  visa_no               text,
  issued_on             date,
  -- Last day the traveller may enter on this visa, and how long they may stay.
  enter_by              date,
  max_stay_days         integer CHECK (max_stay_days IS NULL OR max_stay_days > 0),
  entered_on            date,
  exited_on             date,
  rejection_reason      text,
  fee_minor             bigint CHECK (fee_minor IS NULL OR fee_minor >= 0),
  fee_currency          char(3) NOT NULL DEFAULT 'MAD',
  notes                 text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_traveller_id, kind)
);
CREATE INDEX visa_case_departure_idx ON visa_case (agency_id, departure_id, status);

-- Every time a passport changes hands. The last row says where it is.
CREATE TABLE passport_custody (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id             uuid NOT NULL REFERENCES agency(id),
  person_id             uuid NOT NULL REFERENCES person(id),
  person_document_id    uuid REFERENCES person_document(id),
  booking_traveller_id  uuid REFERENCES booking_traveller(id) ON DELETE SET NULL,
  action                text NOT NULL CHECK (action IN ('received_from_customer','sent_to_partner','returned_from_partner','handed_to_guide','returned_to_customer','lost')),
  at                    timestamptz NOT NULL DEFAULT now(),
  location              text,
  counterparty          text,
  user_id               uuid REFERENCES app_user(id),
  note                  text,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX passport_custody_person_idx ON passport_custody (agency_id, person_id, at DESC);
CREATE INDEX passport_custody_traveller_idx ON passport_custody (agency_id, booking_traveller_id);
