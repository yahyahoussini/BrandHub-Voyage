-- Lists of people brought in from an Excel or CSV file: the customer file an agency kept before, or the traveller
-- list of one departure. The file is kept as an attachment; nothing is written to the customers until a person
-- has seen the preview and confirmed. `result` then says, line by line, what became of the list.
CREATE TABLE person_import (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id      uuid NOT NULL REFERENCES agency(id),
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','confirmed')),
  purpose        text NOT NULL CHECK (purpose IN ('customers','departure')),
  departure_id   uuid REFERENCES departure(id),
  file_name      text NOT NULL,
  file_kind      text NOT NULL CHECK (file_kind IN ('xlsx','csv')),
  attachment_id  uuid NOT NULL REFERENCES attachment(id),
  sheet_name     text NOT NULL,
  header_row     integer NOT NULL DEFAULT 1 CHECK (header_row >= 1),
  -- One entry per column of the sheet, left to right: the field it fills, or null when the column is left out.
  mapping        jsonb NOT NULL DEFAULT '[]',
  -- Choices made on the matching screen: the order of a full name, the room type and tier when the list does not say.
  options        jsonb NOT NULL DEFAULT '{}',
  result         jsonb,
  created_by     uuid REFERENCES app_user(id),
  confirmed_by   uuid REFERENCES app_user(id),
  confirmed_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((purpose = 'departure') = (departure_id IS NOT NULL)),
  CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL AND result IS NOT NULL))
);
CREATE INDEX person_import_agency_idx ON person_import (agency_id, created_at DESC);
CREATE INDEX person_import_departure_idx ON person_import (agency_id, departure_id) WHERE departure_id IS NOT NULL;

-- What an agency's column titles mean, remembered from one import to the next: "Nom du pèlerin" fills last_name.
-- The title is stored folded (lower case, no accents), so a moved or re-typed column is still recognised.
CREATE TABLE import_mapping (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id   uuid NOT NULL REFERENCES agency(id),
  header_key  text NOT NULL CHECK (header_key <> ''),
  -- null = this agency leaves the column out.
  field       text,
  updated_by  uuid REFERENCES app_user(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id, header_key)
);

SELECT apply_tenant_security();
