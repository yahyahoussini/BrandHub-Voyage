-- BrandHub Voyage — 0007: rooming, "who sleeps with whom".
-- One plan per hotel stay of a departure, in versions. A plan holds rooms of 1 to 6 beds and the travellers placed in them.
-- The rules (checked by the application, with every override recorded here):
--   1. a room never holds more bed-users than its capacity;
--   2. men and women do not share a room unless they are family (spouse, parent/child, sibling, mahram…)
--      or someone with the right records an override with its reason;
--   3. a child or infant without a bed sleeps in a room with an adult of their family and does not use a bed;
--   4. travellers who asked to be together stay together, travellers who asked to be apart stay apart;
--   5. a traveller is given the room size they paid for, or the difference is flagged;
--   6. rooms used never exceed the rooms the agency holds for that stay (departure_room_inventory).

CREATE TABLE rooming_plan (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  departure_id  uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  stay_id       uuid NOT NULL REFERENCES departure_stay(id) ON DELETE CASCADE,
  version       integer NOT NULL DEFAULT 1,
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','sent_to_hotel','locked','superseded')),
  published_at  timestamptz,
  published_by  uuid REFERENCES app_user(id),
  sent_at       timestamptz,
  notes         text,
  created_by    uuid REFERENCES app_user(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (stay_id, version)
);
CREATE INDEX rooming_plan_departure_idx ON rooming_plan (agency_id, departure_id);

CREATE TABLE room (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id      uuid NOT NULL REFERENCES agency(id),
  plan_id        uuid NOT NULL REFERENCES rooming_plan(id) ON DELETE CASCADE,
  label          text NOT NULL,
  capacity       smallint NOT NULL CHECK (capacity BETWEEN 1 AND 6),
  -- M: men's room, F: women's room, FAMILY: one family, MIXED: mixed by recorded override. Null until someone is placed.
  gender_tag     text CHECK (gender_tag IN ('M','F','FAMILY','MIXED')),
  hotel_room_no  text,
  floor          text,
  -- A frozen room is skipped by automatic placement and cannot be changed without unfreezing.
  is_frozen      boolean NOT NULL DEFAULT false,
  notes          text,
  sort_order     integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id, label)
);
CREATE INDEX room_plan_idx ON room (agency_id, plan_id, sort_order);

CREATE TABLE room_assignment (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id             uuid NOT NULL REFERENCES agency(id),
  plan_id               uuid NOT NULL REFERENCES rooming_plan(id) ON DELETE CASCADE,
  room_id               uuid NOT NULL REFERENCES room(id) ON DELETE CASCADE,
  booking_traveller_id  uuid NOT NULL REFERENCES booking_traveller(id) ON DELETE CASCADE,
  uses_bed              boolean NOT NULL DEFAULT true,
  -- Set when a rule was knowingly overridden for this placement.
  override_reason       text,
  override_by           uuid REFERENCES app_user(id),
  override_at           timestamptz,
  created_by            uuid REFERENCES app_user(id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id, booking_traveller_id)
);
CREATE INDEX room_assignment_room_idx ON room_assignment (agency_id, room_id);

-- A wish that crosses bookings: two friends who booked separately and want to share, or two people to keep apart.
CREATE TABLE room_share_request (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id          uuid NOT NULL REFERENCES agency(id),
  departure_id       uuid NOT NULL REFERENCES departure(id) ON DELETE CASCADE,
  traveller_id       uuid NOT NULL REFERENCES booking_traveller(id) ON DELETE CASCADE,
  with_traveller_id  uuid NOT NULL REFERENCES booking_traveller(id) ON DELETE CASCADE,
  kind               text NOT NULL DEFAULT 'together' CHECK (kind IN ('together','apart')),
  note               text,
  created_by         uuid REFERENCES app_user(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (traveller_id <> with_traveller_id),
  UNIQUE (traveller_id, with_traveller_id)
);
CREATE INDEX room_share_request_departure_idx ON room_share_request (agency_id, departure_id);
