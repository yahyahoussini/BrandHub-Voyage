-- BrandHub Voyage — 0003: suppliers, their contracts, hotels and the list of sellable services.

CREATE TABLE supplier (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id          uuid NOT NULL REFERENCES agency(id),
  -- saudi_umrah_company: the licensed Saudi company the agency must hold a Nusuk contract with to get Umrah visas.
  kind               text NOT NULL CHECK (kind IN ('airline','hotel','saudi_umrah_company','dmc','transport','consolidator','wholesaler','visa_service','insurance','guide','restaurant','other')),
  name               text NOT NULL,
  legal_name         text,
  country            char(2),
  city               text,
  contact_name       text,
  phone              text,
  email              text,
  iata_code          text,
  licence_no         text,
  default_currency   char(3) NOT NULL DEFAULT 'MAD',
  payment_terms      text,
  bank_details       text,
  notes              text,
  is_active          boolean NOT NULL DEFAULT true,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX supplier_agency_kind_idx ON supplier (agency_id, kind, name);

CREATE TABLE supplier_contract (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id      uuid NOT NULL REFERENCES agency(id),
  supplier_id    uuid NOT NULL REFERENCES supplier(id),
  -- nusuk_agent: the season contract with the Saudi Umrah company, recorded on Nusuk. No valid one, no visas.
  kind           text NOT NULL CHECK (kind IN ('nusuk_agent','hotel_allotment','flight_block','transport','ground_services','general')),
  reference      text,
  season_label   text,
  starts_on      date,
  ends_on        date,
  currency       char(3) NOT NULL DEFAULT 'MAD',
  total_minor    bigint CHECK (total_minor IS NULL OR total_minor >= 0),
  deposit_minor  bigint CHECK (deposit_minor IS NULL OR deposit_minor >= 0),
  release_date   date,
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','expired','terminated')),
  terms          text,
  attachment_id  uuid REFERENCES attachment(id),
  notes          text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on)
);
CREATE INDEX supplier_contract_supplier_idx ON supplier_contract (agency_id, supplier_id);

CREATE TABLE hotel (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id       uuid NOT NULL REFERENCES agency(id),
  supplier_id     uuid REFERENCES supplier(id),
  name            text NOT NULL,
  city            text NOT NULL,
  country         char(2) NOT NULL DEFAULT 'SA',
  stars           smallint CHECK (stars BETWEEN 1 AND 5),
  -- Distance to the Haram (Makkah / Madinah) in metres: the number customers ask about first.
  distance_m      integer CHECK (distance_m IS NULL OR distance_m >= 0),
  distance_label  text,
  address         text,
  map_url         text,
  notes           text,
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hotel_agency_city_idx ON hotel (agency_id, city, name);

-- What the agency sells line by line outside a package: a flight, a visa, a transfer, an insurance…
CREATE TABLE service_catalog (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id            uuid NOT NULL REFERENCES agency(id),
  kind                 text NOT NULL CHECK (kind IN ('flight','hotel','visa','transfer','insurance','ziyara','guide','meal','train','excursion','ferry','car_rental','package','fee','other')),
  code                 text,
  name                 text NOT NULL,
  default_price_minor  bigint CHECK (default_price_minor IS NULL OR default_price_minor >= 0),
  default_cost_minor   bigint CHECK (default_cost_minor IS NULL OR default_cost_minor >= 0),
  currency             char(3) NOT NULL DEFAULT 'MAD',
  -- margin: VAT on the agency's margin (CGI art. 125 quater); standard: VAT on the price; exempt / out_of_scope.
  vat_regime           text NOT NULL DEFAULT 'margin' CHECK (vat_regime IN ('margin','standard','exempt','out_of_scope')),
  vat_rate_bp          integer NOT NULL DEFAULT 2000 CHECK (vat_rate_bp BETWEEN 0 AND 10000),
  supplier_id          uuid REFERENCES supplier(id),
  is_active            boolean NOT NULL DEFAULT true,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX service_catalog_agency_kind_idx ON service_catalog (agency_id, kind, name);
