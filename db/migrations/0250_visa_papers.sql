-- Visa papers (next step 11 of the build): the papers around a visa request.
-- 1. The e-visa file (PDF or picture) the issuer sends, kept on the visa case it belongs to.
-- 2. The travel insurance certificate of a traveller: insurer, policy, dates, cover, its scan.
-- 3. The appointments at a visa centre (Schengen and other visas): centre, day, hour, papers brought, outcome.
-- The meningitis rule for Saudi Arabia needs no table: it reads the vaccination documents already kept on the person.

ALTER TABLE visa_case ADD COLUMN evisa_attachment_id uuid REFERENCES attachment(id);

CREATE TABLE travel_insurance (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id                 uuid NOT NULL REFERENCES agency(id),
  booking_traveller_id      uuid NOT NULL UNIQUE REFERENCES booking_traveller(id) ON DELETE CASCADE,
  insurer                   text NOT NULL CHECK (length(insurer) BETWEEN 1 AND 120),
  policy_no                 text NOT NULL CHECK (length(policy_no) BETWEEN 1 AND 80),
  starts_on                 date NOT NULL,
  ends_on                   date NOT NULL,
  -- What the policy pays at most for medical care abroad, when the certificate says it (Schengen asks 30 000 EUR).
  cover_minor               bigint CHECK (cover_minor IS NULL OR cover_minor >= 0),
  cover_currency            char(3),
  certificate_attachment_id uuid REFERENCES attachment(id),
  notes                     text CHECK (notes IS NULL OR length(notes) <= 2000),
  created_by                uuid REFERENCES app_user(id),
  updated_by                uuid REFERENCES app_user(id),
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on),
  CHECK ((cover_minor IS NULL) = (cover_currency IS NULL))
);
CREATE INDEX travel_insurance_agency_idx ON travel_insurance (agency_id);

CREATE TABLE visa_appointment (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  visa_case_id  uuid NOT NULL REFERENCES visa_case(id) ON DELETE CASCADE,
  centre        text NOT NULL CHECK (length(centre) BETWEEN 1 AND 120),
  city          text CHECK (city IS NULL OR length(city) BETWEEN 1 AND 80),
  -- The agency's own day and hour, as the centre's letter gives them.
  on_date       date NOT NULL,
  at_time       time NOT NULL,
  documents     text[] NOT NULL DEFAULT '{}' CHECK (cardinality(documents) <= 30),
  outcome       text NOT NULL DEFAULT 'booked' CHECK (outcome IN ('booked','attended','missed','cancelled')),
  outcome_note  text CHECK (outcome_note IS NULL OR length(outcome_note) <= 1000),
  outcome_at    timestamptz,
  outcome_by    uuid REFERENCES app_user(id),
  notes         text CHECK (notes IS NULL OR length(notes) <= 2000),
  created_by    uuid REFERENCES app_user(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX visa_appointment_case_idx ON visa_appointment (agency_id, visa_case_id, on_date);

SELECT apply_tenant_security();
