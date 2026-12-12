-- BrandHub Voyage — 0004: departures. A departure is one dated group product: an Umrah group or an organised trip.
-- Its price is a grid: tier (hotel level) × occupancy (people per room, 1 to 6) × kind of traveller.

CREATE TABLE departure (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id                 uuid NOT NULL REFERENCES agency(id),
  branch_id                 uuid REFERENCES branch(id),
  kind                      text NOT NULL CHECK (kind IN ('umrah','organised_tour')),
  code                      text NOT NULL,
  title                     text NOT NULL,
  title_ar                  text,
  destination_country       char(2),
  destination_label         text,
  season_label              text,
  departs_on                date NOT NULL,
  returns_on                date NOT NULL,
  nights                    integer GENERATED ALWAYS AS (returns_on - departs_on) STORED,
  status                    text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed','departed','completed','cancelled')),
  capacity                  integer CHECK (capacity IS NULL OR capacity >= 0),
  min_pax                   integer CHECK (min_pax IS NULL OR min_pax >= 0),
  currency                  char(3) NOT NULL DEFAULT 'MAD',
  deposit_percent           smallint NOT NULL DEFAULT 50 CHECK (deposit_percent BETWEEN 0 AND 100),
  balance_due_days_before   integer NOT NULL DEFAULT 15 CHECK (balance_due_days_before >= 0),
  -- [{ "days_before": 30, "percent": 25 }, …]: the fee kept when a traveller cancels at or inside that many days.
  cancellation_policy       jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Umrah only: the Saudi company and its Nusuk contract this group's visas will be requested under.
  saudi_company_id          uuid REFERENCES supplier(id),
  nusuk_contract_id         uuid REFERENCES supplier_contract(id),
  visa_deadline             date,
  documents_deadline        date,
  description               text,
  inclusions                text,
  exclusions                text,
  meeting_point             text,
  notes                     text,
  created_by                uuid REFERENCES app_user(id),
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id, code),
  CHECK (returns_on >= departs_on)
);
CREATE INDEX departure_agency_date_idx ON departure (agency_id, departs_on);
CREATE INDEX departure_agency_status_idx ON departure (agency_id, status);

ALTER TABLE lead ADD CONSTRAINT lead_departure_fk FOREIGN KEY (departure_id) REFERENCES departure(id);

CREATE TABLE departure_tier (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  departure_id  uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  code          text NOT NULL,
  name          text NOT NULL,
  description   text,
  sort_order    integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (departure_id, code)
);
CREATE INDEX departure_tier_agency_idx ON departure_tier (agency_id, departure_id);

-- One hotel stay of the trip. tier_id null means every tier sleeps there. An Umrah is often Makkah, Madinah, Makkah: three stays.
CREATE TABLE departure_stay (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  departure_id  uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  tier_id       uuid REFERENCES departure_tier(id) ON DELETE CASCADE,
  seq           integer NOT NULL DEFAULT 1,
  city          text NOT NULL,
  hotel_id      uuid REFERENCES hotel(id),
  check_in      date NOT NULL,
  check_out     date NOT NULL,
  nights        integer GENERATED ALWAYS AS (check_out - check_in) STORED,
  meal_plan     text NOT NULL DEFAULT 'RO' CHECK (meal_plan IN ('RO','BB','HB','FB','AI')),
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (check_out > check_in)
);
CREATE INDEX departure_stay_departure_idx ON departure_stay (agency_id, departure_id, seq);

CREATE TABLE departure_flight (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id            uuid NOT NULL REFERENCES agency(id),
  departure_id         uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  direction            text NOT NULL CHECK (direction IN ('outbound','return','internal')),
  seq                  integer NOT NULL DEFAULT 1,
  airline_supplier_id  uuid REFERENCES supplier(id),
  airline_name         text,
  flight_no            text,
  from_airport         text NOT NULL,
  to_airport           text NOT NULL,
  departs_at           timestamptz,
  arrives_at           timestamptz,
  pnr                  text,
  seats_blocked        integer CHECK (seats_blocked IS NULL OR seats_blocked >= 0),
  notes                text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX departure_flight_departure_idx ON departure_flight (agency_id, departure_id, direction, seq);

-- The price grid. occupancy 1..6 = people sharing the room; 0 = traveller without a bed (infant, child sharing parents' bed).
-- A missing row means "not sold in that combination".
CREATE TABLE departure_price (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  departure_id  uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  tier_id       uuid NOT NULL REFERENCES departure_tier(id) ON DELETE CASCADE,
  occupancy     smallint NOT NULL CHECK (occupancy BETWEEN 0 AND 6),
  pax_type      text NOT NULL CHECK (pax_type IN ('adult','child_with_bed','child_no_bed','infant')),
  price_minor   bigint NOT NULL CHECK (price_minor >= 0),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (departure_id, tier_id, occupancy, pax_type),
  CHECK ((pax_type IN ('child_no_bed','infant') AND occupancy = 0) OR (pax_type IN ('adult','child_with_bed') AND occupancy >= 1))
);
CREATE INDEX departure_price_agency_idx ON departure_price (agency_id, departure_id);

CREATE TABLE departure_extra (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id           uuid NOT NULL REFERENCES agency(id),
  departure_id        uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  service_catalog_id  uuid REFERENCES service_catalog(id),
  name                text NOT NULL,
  price_minor         bigint NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  cost_minor          bigint CHECK (cost_minor IS NULL OR cost_minor >= 0),
  per                 text NOT NULL DEFAULT 'person' CHECK (per IN ('person','booking','room')),
  is_optional         boolean NOT NULL DEFAULT true,
  sort_order          integer NOT NULL DEFAULT 0,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX departure_extra_departure_idx ON departure_extra (agency_id, departure_id);

-- Rooms the agency holds at a hotel for one stay, by size. This is what rooming may not exceed.
CREATE TABLE departure_room_inventory (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id              uuid NOT NULL REFERENCES agency(id),
  departure_id           uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  stay_id                uuid NOT NULL REFERENCES departure_stay(id) ON DELETE CASCADE,
  room_capacity          smallint NOT NULL CHECK (room_capacity BETWEEN 1 AND 6),
  rooms_count            integer NOT NULL CHECK (rooms_count >= 0),
  rooms_released         integer NOT NULL DEFAULT 0 CHECK (rooms_released >= 0),
  release_date           date,
  cost_per_night_minor   bigint CHECK (cost_per_night_minor IS NULL OR cost_per_night_minor >= 0),
  cost_currency          char(3) NOT NULL DEFAULT 'SAR',
  contract_id            uuid REFERENCES supplier_contract(id),
  notes                  text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (stay_id, room_capacity),
  CHECK (rooms_released <= rooms_count)
);
CREATE INDEX departure_room_inventory_departure_idx ON departure_room_inventory (agency_id, departure_id);

-- What the departure costs the agency: budget lines first, actual lines as supplier bills arrive. Feeds the P&L.
CREATE TABLE departure_cost (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id        uuid NOT NULL REFERENCES agency(id),
  departure_id     uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  supplier_id      uuid REFERENCES supplier(id),
  kind             text NOT NULL CHECK (kind IN ('flight','hotel','visa','transfer','guide','ziyara','insurance','meal','marketing','other')),
  label            text NOT NULL,
  basis            text NOT NULL DEFAULT 'fixed' CHECK (basis IN ('per_pax','per_room_night','fixed')),
  unit_cost_minor  bigint NOT NULL CHECK (unit_cost_minor >= 0),
  currency         char(3) NOT NULL DEFAULT 'MAD',
  fx_rate          numeric(18,8) NOT NULL DEFAULT 1 CHECK (fx_rate > 0),
  quantity         numeric(12,2) NOT NULL DEFAULT 1 CHECK (quantity >= 0),
  total_mad_minor  bigint NOT NULL CHECK (total_mad_minor >= 0),
  is_actual        boolean NOT NULL DEFAULT false,
  notes            text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX departure_cost_departure_idx ON departure_cost (agency_id, departure_id);

-- People who accompany the group.
CREATE TABLE departure_staff (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  departure_id  uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  user_id       uuid REFERENCES app_user(id),
  person_id     uuid REFERENCES person(id),
  role          text NOT NULL CHECK (role IN ('guide','mourchid','group_leader','doctor','assistant')),
  full_name     text,
  phone         text,
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX departure_staff_departure_idx ON departure_staff (agency_id, departure_id);
