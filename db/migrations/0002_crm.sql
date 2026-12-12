-- BrandHub Voyage — 0002: people and organisations the agency deals with.

-- A person is recorded once and travels many times. Identity fields are the ones a passport,
-- a Saudi visa request and a rooming list need: sex, nationality, both scripts of the name.
CREATE TABLE person (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id          uuid NOT NULL REFERENCES agency(id),
  branch_id          uuid REFERENCES branch(id),
  civility           text CHECK (civility IN ('M','MME','MLLE','ENF')),
  sex                text CHECK (sex IN ('M','F')),
  first_name         text NOT NULL,
  last_name          text NOT NULL,
  first_name_ar      text,
  last_name_ar       text,
  birth_date         date,
  birth_place        text,
  nationality        char(3) NOT NULL DEFAULT 'MAR',
  cin                text,
  phone              text,
  phone2             text,
  whatsapp           text,
  email              text,
  address            text,
  city               text,
  profession         text,
  emergency_name     text,
  emergency_phone    text,
  -- Free notes the agency chooses to keep (mobility, diet…). Health details are sensitive under Loi 09-08: keep to what the trip needs.
  special_needs      text,
  notes              text,
  source             text,
  marketing_consent  boolean NOT NULL DEFAULT false,
  consent_at         timestamptz,
  is_archived        boolean NOT NULL DEFAULT false,
  search_text        text GENERATED ALWAYS AS (
    lower(coalesce(first_name,'') || ' ' || coalesce(last_name,'') || ' ' || coalesce(last_name,'') || ' ' || coalesce(first_name,'') || ' ' ||
          coalesce(first_name_ar,'') || ' ' || coalesce(last_name_ar,'') || ' ' || coalesce(cin,'') || ' ' || coalesce(phone,'') || ' ' || coalesce(email,''))
  ) STORED,
  created_by         uuid REFERENCES app_user(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX person_cin_uq ON person (agency_id, upper(cin)) WHERE cin IS NOT NULL AND cin <> '';
CREATE INDEX person_agency_name_idx ON person (agency_id, last_name, first_name);
CREATE INDEX person_phone_idx ON person (agency_id, phone);

CREATE TABLE person_document (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id          uuid NOT NULL REFERENCES agency(id),
  person_id          uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  kind               text NOT NULL CHECK (kind IN ('passport','cin','residence_card','vaccination','photo','family_book','marriage_certificate','birth_certificate','parental_authorisation','other')),
  number             text,
  issuing_country    char(3),
  issued_on          date,
  expires_on         date,
  surname_latin      text,
  given_names_latin  text,
  mrz_line1          text,
  mrz_line2          text,
  is_primary         boolean NOT NULL DEFAULT false,
  attachment_id      uuid REFERENCES attachment(id),
  verified_by        uuid REFERENCES app_user(id),
  verified_at        timestamptz,
  notes              text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX person_document_person_idx ON person_document (agency_id, person_id);
CREATE INDEX person_document_number_idx ON person_document (agency_id, kind, number);

-- relation says what related_person is to person: "related_person is the <relation> of person".
-- The application writes both directions (spouse/spouse, parent/child, mahram/ward).
CREATE TABLE person_relation (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id          uuid NOT NULL REFERENCES agency(id),
  person_id          uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  related_person_id  uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  relation           text NOT NULL CHECK (relation IN ('spouse','parent','child','sibling','grandparent','grandchild','mahram','ward','guardian','other_family')),
  notes              text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (person_id <> related_person_id),
  UNIQUE (person_id, related_person_id, relation)
);
CREATE INDEX person_relation_related_idx ON person_relation (agency_id, related_person_id);

CREATE TABLE organisation (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  kind          text NOT NULL DEFAULT 'company' CHECK (kind IN ('company','association','school','administration','agency','other')),
  name          text NOT NULL,
  ice           text,
  rc            text,
  if_no         text,
  address       text,
  city          text,
  contact_name  text,
  phone         text,
  email         text,
  notes         text,
  is_archived   boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organisation_agency_name_idx ON organisation (agency_id, name);

-- A prospect before there is a booking. departure_id and booking_id get their foreign keys in later migrations.
CREATE TABLE lead (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id        uuid NOT NULL REFERENCES agency(id),
  branch_id        uuid REFERENCES branch(id),
  person_id        uuid REFERENCES person(id),
  full_name        text NOT NULL,
  phone            text,
  interest_kind    text CHECK (interest_kind IN ('umrah','organised_tour','alacarte','umrah_service','single_service','hajj')),
  interest_detail  text,
  departure_id     uuid,
  pax_count        integer CHECK (pax_count IS NULL OR pax_count > 0),
  budget_minor     bigint,
  source           text NOT NULL DEFAULT 'walk_in' CHECK (source IN ('walk_in','phone','whatsapp','facebook','instagram','tiktok','website','referral','partner','other')),
  status           text NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','quoted','won','lost')),
  lost_reason      text,
  assigned_to      uuid REFERENCES app_user(id),
  next_action_at   timestamptz,
  booking_id       uuid,
  notes            text,
  created_by       uuid REFERENCES app_user(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lead_agency_status_idx ON lead (agency_id, status, next_action_at);

CREATE TABLE lead_activity (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id   uuid NOT NULL REFERENCES agency(id),
  lead_id     uuid NOT NULL REFERENCES lead(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('call','whatsapp','visit','email','note','quote_sent')),
  body        text,
  at          timestamptz NOT NULL DEFAULT now(),
  user_id     uuid REFERENCES app_user(id)
);
CREATE INDEX lead_activity_lead_idx ON lead_activity (agency_id, lead_id, at DESC);
