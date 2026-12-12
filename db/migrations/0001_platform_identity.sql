-- BrandHub Voyage — 0001: platform (BrandHub's own side) and identity (each agency's users).
-- Conventions for every migration:
--   * ids are uuid (gen_random_uuid), money is bigint in minor units (centimes) + a 3-letter currency,
--   * every agency-owned table carries agency_id and is protected by row-level security (see 0012),
--   * statuses are text + CHECK so they can evolve without enum surgery,
--   * dates without a time are `date`, instants are `timestamptz`.

-- The role tenant requests run as. The login role keeps ownership; tenant work does SET LOCAL ROLE voyage_tenant.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'voyage_tenant') THEN
    BEGIN
      CREATE ROLE voyage_tenant NOLOGIN;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE EXCEPTION 'Role voyage_tenant is missing and this user may not create roles. As a superuser run: CREATE ROLE voyage_tenant NOLOGIN; GRANT voyage_tenant TO %;', current_user;
    END;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT pg_has_role(current_user, 'voyage_tenant', 'SET') THEN
    BEGIN
      EXECUTE format('GRANT voyage_tenant TO %I', current_user);
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE EXCEPTION 'This user may not switch to role voyage_tenant. As a superuser run: GRANT voyage_tenant TO %;', current_user;
    END;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- Current tenant for row-level security. Empty or unset means "no tenant": nothing is visible.
CREATE OR REPLACE FUNCTION app_agency_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.agency_id', true), '')::uuid
$$;

-- ───────────────────────────── Platform ─────────────────────────────

CREATE TABLE plan (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code            text NOT NULL UNIQUE,
  name            text NOT NULL,
  price_minor     bigint NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  currency        char(3) NOT NULL DEFAULT 'MAD',
  billing_period  text NOT NULL DEFAULT 'year' CHECK (billing_period IN ('month','year')),
  max_users       integer,
  max_branches    integer,
  features        jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active       boolean NOT NULL DEFAULT true,
  sort_order      integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE agency (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug              text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'),
  legal_name        text NOT NULL,
  trade_name        text NOT NULL,
  status            text NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','suspended','closed')),
  -- Loi 11-16: ODV = organisateur et distributeur de voyages, DV = distributeur de voyages
  licence_type      text CHECK (licence_type IN ('ODV','DV')),
  licence_no        text,
  ice               text,
  rc                text,
  if_no             text,
  patente           text,
  cnss              text,
  city              text,
  address           text,
  phone             text,
  email             text,
  website           text,
  logo_attachment_id uuid,
  default_currency  char(3) NOT NULL DEFAULT 'MAD',
  default_locale    text NOT NULL DEFAULT 'fr' CHECK (default_locale IN ('fr','ar','en')),
  timezone          text NOT NULL DEFAULT 'Africa/Casablanca',
  -- Agency-level rules that an owner may change: deposit %, balance days, stamp duty on cash, VAT rate of the margin regime…
  settings          jsonb NOT NULL DEFAULT '{}'::jsonb,
  suspended_reason  text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE agency_subscription (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id    uuid NOT NULL REFERENCES agency(id),
  plan_id      uuid NOT NULL REFERENCES plan(id),
  status       text NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','past_due','cancelled','expired')),
  starts_on    date NOT NULL,
  ends_on      date,
  price_minor  bigint NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  currency     char(3) NOT NULL DEFAULT 'MAD',
  notes        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agency_subscription_agency_idx ON agency_subscription (agency_id, starts_on DESC);

CREATE TABLE platform_admin (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          text NOT NULL UNIQUE CHECK (email = lower(email)),
  full_name      text NOT NULL,
  password_hash  text NOT NULL,
  totp_secret    text,
  totp_enabled   boolean NOT NULL DEFAULT false,
  is_active      boolean NOT NULL DEFAULT true,
  last_login_at  timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE platform_session (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id     uuid NOT NULL REFERENCES platform_admin(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  totp_passed  boolean NOT NULL DEFAULT false,
  ip           text,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz
);

CREATE TABLE platform_audit_log (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id     uuid REFERENCES platform_admin(id),
  at           timestamptz NOT NULL DEFAULT now(),
  action       text NOT NULL,
  target_type  text,
  target_id    uuid,
  detail       jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip           text
);
CREATE INDEX platform_audit_log_at_idx ON platform_audit_log (at DESC);

-- Sign-in attempts, for throttling. Not tenant data: the email may not belong to anyone.
CREATE TABLE login_attempt (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scope     text NOT NULL CHECK (scope IN ('agency','console')),
  email     text NOT NULL,
  ip        text,
  success   boolean NOT NULL,
  at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_attempt_email_idx ON login_attempt (scope, email, at DESC);
CREATE INDEX login_attempt_ip_idx ON login_attempt (scope, ip, at DESC);

-- ───────────────────────────── Identity (per agency) ─────────────────────────────

CREATE TABLE branch (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id       uuid NOT NULL REFERENCES agency(id),
  code            text NOT NULL,
  name            text NOT NULL,
  city            text,
  address         text,
  phone           text,
  is_head_office  boolean NOT NULL DEFAULT false,
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id, code)
);

CREATE TABLE app_user (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id             uuid NOT NULL REFERENCES agency(id),
  branch_id             uuid REFERENCES branch(id),
  email                 text NOT NULL CHECK (email = lower(email)),
  full_name             text NOT NULL,
  phone                 text,
  password_hash         text NOT NULL,
  locale                text NOT NULL DEFAULT 'fr' CHECK (locale IN ('fr','ar','en')),
  is_active             boolean NOT NULL DEFAULT true,
  must_change_password  boolean NOT NULL DEFAULT false,
  failed_logins         integer NOT NULL DEFAULT 0,
  locked_until          timestamptz,
  last_login_at         timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
-- One email signs in to exactly one agency, so sign-in needs no agency picker.
CREATE UNIQUE INDEX app_user_email_uq ON app_user (email);
CREATE INDEX app_user_agency_idx ON app_user (agency_id);

CREATE TABLE role (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id    uuid NOT NULL REFERENCES agency(id),
  code         text NOT NULL,
  name         text NOT NULL,
  permissions  text[] NOT NULL DEFAULT '{}',
  is_system    boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id, code)
);

-- A user holds a role either everywhere (branch_id null) or in one branch.
CREATE TABLE user_role (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id   uuid NOT NULL REFERENCES agency(id),
  user_id     uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  role_id     uuid NOT NULL REFERENCES role(id) ON DELETE CASCADE,
  branch_id   uuid REFERENCES branch(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX user_role_uq ON user_role (user_id, role_id, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX user_role_agency_idx ON user_role (agency_id);

CREATE TABLE user_session (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  user_id       uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  token_hash    text NOT NULL UNIQUE,
  ip            text,
  user_agent    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz
);
CREATE INDEX user_session_user_idx ON user_session (user_id);

-- Append-only journal of who did what. The tenant role may insert and read, never change (see grants in 0012).
CREATE TABLE audit_log (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  agency_id    uuid NOT NULL REFERENCES agency(id),
  user_id      uuid REFERENCES app_user(id),
  at           timestamptz NOT NULL DEFAULT now(),
  action       text NOT NULL,
  entity_type  text NOT NULL,
  entity_id    uuid,
  summary      text,
  detail       jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip           text
);
CREATE INDEX audit_log_agency_at_idx ON audit_log (agency_id, at DESC);
CREATE INDEX audit_log_entity_idx ON audit_log (agency_id, entity_type, entity_id);

-- A repeated POST with the same Idempotency-Key replays the stored answer instead of acting twice.
CREATE TABLE idempotency_key (
  agency_id        uuid NOT NULL REFERENCES agency(id),
  key              text NOT NULL,
  user_id          uuid,
  method           text NOT NULL,
  path             text NOT NULL,
  request_hash     text NOT NULL,
  response_status  integer,
  response_body    jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, key)
);

-- Things to deliver outside the database (messages, exports) are written here in the same transaction as the change.
CREATE TABLE outbox_event (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  agency_id     uuid NOT NULL REFERENCES agency(id),
  topic         text NOT NULL,
  payload       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz,
  attempts      integer NOT NULL DEFAULT 0,
  last_error    text
);
CREATE INDEX outbox_event_pending_idx ON outbox_event (created_at) WHERE processed_at IS NULL;

-- Gapless numbering per agency, scope and year: booking references, receipt numbers, invoices.
CREATE TABLE sequence_counter (
  agency_id   uuid NOT NULL REFERENCES agency(id),
  scope       text NOT NULL,
  year        integer NOT NULL,
  next_value  bigint NOT NULL DEFAULT 1,
  PRIMARY KEY (agency_id, scope, year)
);

CREATE TABLE attachment (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id    uuid NOT NULL REFERENCES agency(id),
  entity_type  text NOT NULL,
  entity_id    uuid,
  kind         text NOT NULL DEFAULT 'file',
  file_name    text NOT NULL,
  mime_type    text NOT NULL,
  size_bytes   bigint NOT NULL CHECK (size_bytes >= 0),
  storage_key  text NOT NULL,
  sha256       text,
  uploaded_by  uuid REFERENCES app_user(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attachment_entity_idx ON attachment (agency_id, entity_type, entity_id);

-- Every message the agency prepares or sends to a customer or supplier (WhatsApp, SMS, e-mail).
CREATE TABLE message_log (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id    uuid NOT NULL REFERENCES agency(id),
  channel      text NOT NULL CHECK (channel IN ('whatsapp','sms','email','phone','other')),
  to_address   text NOT NULL,
  template     text,
  body         text NOT NULL,
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','queued','sent','failed')),
  entity_type  text,
  entity_id    uuid,
  error        text,
  created_by   uuid REFERENCES app_user(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  sent_at      timestamptz
);
CREATE INDEX message_log_entity_idx ON message_log (agency_id, entity_type, entity_id);

-- The "À traiter aujourd'hui" list: a follow-up someone has to do, tied to the record it is about.
CREATE TABLE work_item (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id    uuid NOT NULL REFERENCES agency(id),
  branch_id    uuid REFERENCES branch(id),
  kind         text NOT NULL DEFAULT 'task',
  title        text NOT NULL,
  detail       text,
  entity_type  text,
  entity_id    uuid,
  due_at       timestamptz,
  priority     text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  assigned_to  uuid REFERENCES app_user(id),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','dismissed')),
  created_by   uuid REFERENCES app_user(id),
  done_by      uuid REFERENCES app_user(id),
  done_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX work_item_open_idx ON work_item (agency_id, status, due_at);
