-- BrandHub Voyage — 0010: quality. What travellers say after the trip, what went wrong during it,
-- and how each supplier performed.

-- A one-time link sent to a traveller after the trip. Only its hash is stored.
CREATE TABLE feedback_invitation (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id             uuid NOT NULL REFERENCES agency(id),
  booking_id            uuid NOT NULL REFERENCES booking(id) ON DELETE CASCADE,
  booking_traveller_id  uuid REFERENCES booking_traveller(id) ON DELETE SET NULL,
  person_id             uuid REFERENCES person(id),
  token_hash            text NOT NULL UNIQUE,
  sent_via              text CHECK (sent_via IN ('whatsapp','sms','email','printed','other')),
  sent_at               timestamptz,
  expires_at            timestamptz NOT NULL,
  used_at               timestamptz,
  created_by            uuid REFERENCES app_user(id),
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX feedback_invitation_booking_idx ON feedback_invitation (agency_id, booking_id);

CREATE TABLE feedback (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id            uuid NOT NULL REFERENCES agency(id),
  booking_id           uuid REFERENCES booking(id) ON DELETE SET NULL,
  departure_id         uuid REFERENCES departure(id) ON DELETE SET NULL,
  person_id            uuid REFERENCES person(id),
  invitation_id        uuid REFERENCES feedback_invitation(id) ON DELETE SET NULL,
  rating_overall       smallint NOT NULL CHECK (rating_overall BETWEEN 1 AND 5),
  rating_hotel         smallint CHECK (rating_hotel BETWEEN 1 AND 5),
  rating_transport     smallint CHECK (rating_transport BETWEEN 1 AND 5),
  rating_guide         smallint CHECK (rating_guide BETWEEN 1 AND 5),
  rating_organisation  smallint CHECK (rating_organisation BETWEEN 1 AND 5),
  comment              text,
  would_recommend      boolean,
  -- The traveller agreed that the agency may show this review publicly.
  consent_publish      boolean NOT NULL DEFAULT false,
  display_name         text,
  submitted_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX feedback_agency_idx ON feedback (agency_id, submitted_at DESC);
CREATE INDEX feedback_departure_idx ON feedback (agency_id, departure_id);

-- A review the agency chose to publish, after reading it. Never published without the traveller's consent.
CREATE TABLE public_review (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  feedback_id   uuid NOT NULL REFERENCES feedback(id) ON DELETE CASCADE,
  display_name  text NOT NULL,
  body          text NOT NULL,
  rating        smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  trip_label    text,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','published','hidden')),
  published_at  timestamptz,
  moderated_by  uuid REFERENCES app_user(id),
  agency_reply  text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (feedback_id)
);
CREATE INDEX public_review_agency_idx ON public_review (agency_id, status, published_at DESC);

CREATE TABLE incident (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id             uuid NOT NULL REFERENCES agency(id),
  ref                   text NOT NULL,
  departure_id          uuid REFERENCES departure(id),
  booking_id            uuid REFERENCES booking(id),
  booking_traveller_id  uuid REFERENCES booking_traveller(id) ON DELETE SET NULL,
  supplier_id           uuid REFERENCES supplier(id),
  category              text NOT NULL CHECK (category IN ('flight','hotel','visa','health','lost_document','lost_luggage','transport','payment','complaint','other')),
  severity              text NOT NULL DEFAULT 'medium' CHECK (severity IN ('low','medium','high','critical')),
  title                 text NOT NULL,
  description           text,
  status                text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved','closed')),
  occurred_at           timestamptz NOT NULL DEFAULT now(),
  reported_by           uuid REFERENCES app_user(id),
  assigned_to           uuid REFERENCES app_user(id),
  resolution            text,
  resolved_at           timestamptz,
  cost_minor            bigint CHECK (cost_minor IS NULL OR cost_minor >= 0),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id, ref)
);
CREATE INDEX incident_agency_status_idx ON incident (agency_id, status, severity);
CREATE INDEX incident_departure_idx ON incident (agency_id, departure_id);

CREATE TABLE supplier_review (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  supplier_id   uuid NOT NULL REFERENCES supplier(id) ON DELETE CASCADE,
  departure_id  uuid REFERENCES departure(id) ON DELETE SET NULL,
  rating        smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment       text,
  user_id       uuid REFERENCES app_user(id),
  at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX supplier_review_supplier_idx ON supplier_review (agency_id, supplier_id);
