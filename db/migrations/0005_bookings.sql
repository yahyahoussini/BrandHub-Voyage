-- BrandHub Voyage — 0005: the booking file (dossier). One shape for every kind of sale:
--   umrah, organised_tour  -> seats on a departure, priced from its grid
--   alacarte               -> a tailor-made trip built line by line for a person or family
--   umrah_service          -> Umrah pieces sold alone (visa only, hotel only, transport…)
--   single_service         -> one service (a flight ticket, a ferry, an insurance…)
-- A quote is a booking whose status is 'quote'; an option holds places until option_expires_at.

-- Someone who brings customers and is paid for it: a "mandoub", a reselling agency, a referrer, a staff member.
CREATE TABLE partner (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id            uuid NOT NULL REFERENCES agency(id),
  kind                 text NOT NULL CHECK (kind IN ('mandoub','reseller_agency','referrer','corporate','staff')),
  name                 text NOT NULL,
  person_id            uuid REFERENCES person(id),
  organisation_id      uuid REFERENCES organisation(id),
  user_id              uuid REFERENCES app_user(id),
  phone                text,
  city                 text,
  default_rate_bp      integer CHECK (default_rate_bp IS NULL OR default_rate_bp BETWEEN 0 AND 10000),
  default_fixed_minor  bigint CHECK (default_fixed_minor IS NULL OR default_fixed_minor >= 0),
  is_active            boolean NOT NULL DEFAULT true,
  notes                text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX partner_agency_idx ON partner (agency_id, kind, name);

CREATE TABLE booking (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id              uuid NOT NULL REFERENCES agency(id),
  branch_id              uuid REFERENCES branch(id),
  ref                    text NOT NULL,
  kind                   text NOT NULL CHECK (kind IN ('umrah','organised_tour','alacarte','umrah_service','single_service')),
  status                 text NOT NULL DEFAULT 'quote' CHECK (status IN ('quote','option','confirmed','cancelled','completed')),
  departure_id           uuid REFERENCES departure(id),
  tier_id                uuid REFERENCES departure_tier(id),
  customer_person_id     uuid REFERENCES person(id),
  organisation_id        uuid REFERENCES organisation(id),
  partner_id             uuid REFERENCES partner(id),
  sales_user_id          uuid REFERENCES app_user(id),
  lead_id                uuid REFERENCES lead(id),
  currency               char(3) NOT NULL DEFAULT 'MAD',
  -- total_minor is the amount the customer owes for the whole file, after discount. Kept equal to the sum of its lines.
  total_minor            bigint NOT NULL DEFAULT 0,
  discount_minor         bigint NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  discount_reason        text,
  quote_valid_until      date,
  option_expires_at      timestamptz,
  confirmed_at           timestamptz,
  confirmed_by           uuid REFERENCES app_user(id),
  cancelled_at           timestamptz,
  cancelled_by           uuid REFERENCES app_user(id),
  cancel_reason          text,
  cancellation_fee_minor bigint NOT NULL DEFAULT 0 CHECK (cancellation_fee_minor >= 0),
  travel_start           date,
  travel_end             date,
  destination_label      text,
  source                 text,
  notes                  text,
  internal_notes         text,
  version                integer NOT NULL DEFAULT 1,
  created_by             uuid REFERENCES app_user(id),
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id, ref),
  CHECK (kind NOT IN ('umrah','organised_tour') OR departure_id IS NOT NULL)
);
CREATE INDEX booking_agency_status_idx ON booking (agency_id, status, created_at DESC);
CREATE INDEX booking_departure_idx ON booking (agency_id, departure_id);
CREATE INDEX booking_customer_idx ON booking (agency_id, customer_person_id);

ALTER TABLE lead ADD CONSTRAINT lead_booking_fk FOREIGN KEY (booking_id) REFERENCES booking(id);

CREATE TABLE booking_traveller (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id         uuid NOT NULL REFERENCES agency(id),
  booking_id        uuid NOT NULL REFERENCES booking(id) ON DELETE CASCADE,
  person_id         uuid NOT NULL REFERENCES person(id),
  pax_type          text NOT NULL DEFAULT 'adult' CHECK (pax_type IN ('adult','child_with_bed','child_no_bed','infant')),
  -- The room type this traveller bought: 1 = single … 6 = six-bed room; 0 = no bed. Rooming compares it with the room given.
  occupancy         smallint NOT NULL DEFAULT 2 CHECK (occupancy BETWEEN 0 AND 6),
  tier_id           uuid REFERENCES departure_tier(id),
  -- Travellers who must sleep in the same room share a label inside the booking (a couple, parents and children).
  share_group       text,
  is_lead           boolean NOT NULL DEFAULT false,
  price_minor       bigint NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  mahram_person_id  uuid REFERENCES person(id),
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  cancelled_at      timestamptz,
  cancel_fee_minor  bigint NOT NULL DEFAULT 0 CHECK (cancel_fee_minor >= 0),
  notes             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, person_id),
  CHECK ((pax_type IN ('child_no_bed','infant') AND occupancy = 0) OR (pax_type IN ('adult','child_with_bed') AND occupancy >= 1))
);
CREATE INDEX booking_traveller_booking_idx ON booking_traveller (agency_id, booking_id);
CREATE INDEX booking_traveller_person_idx ON booking_traveller (agency_id, person_id);

-- Everything the customer is charged for, and what each piece costs the agency.
CREATE TABLE booking_line (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id           uuid NOT NULL REFERENCES agency(id),
  booking_id          uuid NOT NULL REFERENCES booking(id) ON DELETE CASCADE,
  traveller_id        uuid REFERENCES booking_traveller(id) ON DELETE SET NULL,
  kind                text NOT NULL CHECK (kind IN ('package','flight','hotel','visa','transfer','insurance','ziyara','guide','meal','train','excursion','ferry','car_rental','extra','supplement','fee','discount','penalty','other')),
  service_catalog_id  uuid REFERENCES service_catalog(id),
  supplier_id         uuid REFERENCES supplier(id),
  label               text NOT NULL,
  -- Structured facts of the service: flight {from,to,date,airline,flight_no,pnr}, hotel {name,city,check_in,check_out,room,meal}…
  details             jsonb NOT NULL DEFAULT '{}'::jsonb,
  quantity            numeric(12,2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price_minor    bigint NOT NULL DEFAULT 0,
  total_minor         bigint NOT NULL DEFAULT 0,
  cost_minor          bigint NOT NULL DEFAULT 0 CHECK (cost_minor >= 0),
  cost_currency       char(3) NOT NULL DEFAULT 'MAD',
  fx_rate             numeric(18,8) NOT NULL DEFAULT 1 CHECK (fx_rate > 0),
  cost_mad_minor      bigint NOT NULL DEFAULT 0 CHECK (cost_mad_minor >= 0),
  vat_regime          text NOT NULL DEFAULT 'margin' CHECK (vat_regime IN ('margin','standard','exempt','out_of_scope')),
  vat_rate_bp         integer NOT NULL DEFAULT 2000 CHECK (vat_rate_bp BETWEEN 0 AND 10000),
  starts_on           date,
  ends_on             date,
  status              text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','ticketed','cancelled')),
  supplier_ref        text,
  sort_order          integer NOT NULL DEFAULT 0,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX booking_line_booking_idx ON booking_line (agency_id, booking_id, sort_order);
CREATE INDEX booking_line_supplier_idx ON booking_line (agency_id, supplier_id);

CREATE TABLE ticket (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id        uuid NOT NULL REFERENCES agency(id),
  booking_line_id  uuid NOT NULL REFERENCES booking_line(id) ON DELETE CASCADE,
  traveller_id     uuid REFERENCES booking_traveller(id) ON DELETE SET NULL,
  ticket_no        text NOT NULL,
  pnr              text,
  airline          text,
  issued_on        date,
  fare_minor       bigint CHECK (fare_minor IS NULL OR fare_minor >= 0),
  taxes_minor      bigint CHECK (taxes_minor IS NULL OR taxes_minor >= 0),
  status           text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','void','refunded','exchanged')),
  notes            text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ticket_line_idx ON ticket (agency_id, booking_line_id);
CREATE INDEX ticket_no_idx ON ticket (agency_id, ticket_no);

-- A document handed to the customer, frozen as it was printed: quote, bulletin d'inscription / contract, voucher.
CREATE TABLE contract_document (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id       uuid NOT NULL REFERENCES agency(id),
  booking_id      uuid NOT NULL REFERENCES booking(id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN ('quote','contract','voucher','programme')),
  number          text NOT NULL,
  issued_at       timestamptz NOT NULL DEFAULT now(),
  issued_by       uuid REFERENCES app_user(id),
  locale          text NOT NULL DEFAULT 'fr' CHECK (locale IN ('fr','ar','en')),
  snapshot        jsonb NOT NULL DEFAULT '{}'::jsonb,
  signed_at       timestamptz,
  signed_by_name  text,
  attachment_id   uuid REFERENCES attachment(id),
  voided_at       timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id, kind, number)
);
CREATE INDEX contract_document_booking_idx ON contract_document (agency_id, booking_id);
