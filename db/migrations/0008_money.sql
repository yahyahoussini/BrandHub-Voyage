-- BrandHub Voyage — 0008: money. What customers owe and when, what they paid and how, where the cash and the
-- cheques are, what suppliers are owed, and what was spent.
-- Nothing here is ever deleted: a receipt is voided, a refund is a new record, a deposit is a new record.

-- The instalments of a booking: deposit at confirmation, balance before departure, or any plan agreed with the customer.
CREATE TABLE payment_schedule (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  booking_id    uuid NOT NULL REFERENCES booking(id) ON DELETE CASCADE,
  seq           integer NOT NULL DEFAULT 1,
  label         text NOT NULL,
  due_on        date NOT NULL,
  amount_minor  bigint NOT NULL CHECK (amount_minor >= 0),
  is_cancelled  boolean NOT NULL DEFAULT false,
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_schedule_booking_idx ON payment_schedule (agency_id, booking_id, seq);
CREATE INDEX payment_schedule_due_idx ON payment_schedule (agency_id, due_on) WHERE NOT is_cancelled;

CREATE TABLE cash_desk (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id   uuid NOT NULL REFERENCES agency(id),
  branch_id   uuid REFERENCES branch(id),
  name        text NOT NULL,
  currency    char(3) NOT NULL DEFAULT 'MAD',
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cash_desk_agency_idx ON cash_desk (agency_id, branch_id);

-- A cashier's shift on a desk: opened with a float, closed with a count. Cash in and out belongs to a session.
CREATE TABLE cash_session (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id            uuid NOT NULL REFERENCES agency(id),
  cash_desk_id         uuid NOT NULL REFERENCES cash_desk(id),
  status               text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  opened_by            uuid NOT NULL REFERENCES app_user(id),
  opened_at            timestamptz NOT NULL DEFAULT now(),
  opening_float_minor  bigint NOT NULL DEFAULT 0 CHECK (opening_float_minor >= 0),
  closed_by            uuid REFERENCES app_user(id),
  closed_at            timestamptz,
  expected_minor       bigint,
  counted_minor        bigint,
  variance_minor       bigint,
  notes                text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
-- One open session per desk at a time.
CREATE UNIQUE INDEX cash_session_one_open_uq ON cash_session (cash_desk_id) WHERE status = 'open';
CREATE INDEX cash_session_agency_idx ON cash_session (agency_id, opened_at DESC);

CREATE TABLE bank_account (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id   uuid NOT NULL REFERENCES agency(id),
  bank_name   text NOT NULL,
  label       text NOT NULL,
  rib         text,
  currency    char(3) NOT NULL DEFAULT 'MAD',
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bank_account_agency_idx ON bank_account (agency_id);

-- Money received from a customer. One row = one numbered receipt (reçu).
CREATE TABLE payment (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id          uuid NOT NULL REFERENCES agency(id),
  branch_id          uuid REFERENCES branch(id),
  receipt_no         text NOT NULL,
  payer_person_id    uuid REFERENCES person(id),
  payer_name         text NOT NULL,
  -- cash: espèces · cheque · lcn: lettre de change normalisée (effet) · transfer: virement · card: TPE ·
  -- bank_deposit: versement by the customer on the agency's account · online: reserved for a payment gateway.
  method             text NOT NULL CHECK (method IN ('cash','cheque','lcn','transfer','card','bank_deposit','online')),
  amount_minor       bigint NOT NULL CHECK (amount_minor > 0),
  currency           char(3) NOT NULL DEFAULT 'MAD',
  -- Droit de timbre on cash receipts (0.25 %), charged on top of the amount and paid by the customer.
  stamp_duty_minor   bigint NOT NULL DEFAULT 0 CHECK (stamp_duty_minor >= 0),
  received_at        timestamptz NOT NULL DEFAULT now(),
  received_by        uuid REFERENCES app_user(id),
  cash_session_id    uuid REFERENCES cash_session(id),
  bank_account_id    uuid REFERENCES bank_account(id),
  -- Cheque / LCN details and where the paper is: in the drawer, at the bank, cleared, or bounced.
  instrument_no      text,
  instrument_bank    text,
  instrument_holder  text,
  instrument_due_on  date,
  instrument_status  text CHECK (instrument_status IN ('in_hand','deposited','cleared','bounced','returned')),
  reference          text,
  status             text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid','void')),
  void_reason        text,
  voided_by          uuid REFERENCES app_user(id),
  voided_at          timestamptz,
  notes              text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id, receipt_no),
  CHECK (method <> 'cash' OR cash_session_id IS NOT NULL),
  CHECK (method NOT IN ('cheque','lcn') OR instrument_status IS NOT NULL)
);
CREATE INDEX payment_agency_date_idx ON payment (agency_id, received_at DESC);
CREATE INDEX payment_instrument_idx ON payment (agency_id, instrument_status, instrument_due_on) WHERE instrument_status IS NOT NULL;
CREATE INDEX payment_session_idx ON payment (agency_id, cash_session_id);

-- Which booking (and which instalment) a receipt pays. A receipt may be split across several bookings of a family.
CREATE TABLE payment_allocation (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  payment_id    uuid NOT NULL REFERENCES payment(id) ON DELETE CASCADE,
  booking_id    uuid NOT NULL REFERENCES booking(id),
  schedule_id   uuid REFERENCES payment_schedule(id) ON DELETE SET NULL,
  amount_minor  bigint NOT NULL CHECK (amount_minor > 0),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_allocation_booking_idx ON payment_allocation (agency_id, booking_id);
CREATE INDEX payment_allocation_payment_idx ON payment_allocation (agency_id, payment_id);

CREATE TABLE refund (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id        uuid NOT NULL REFERENCES agency(id),
  booking_id       uuid NOT NULL REFERENCES booking(id),
  refund_no        text NOT NULL,
  amount_minor     bigint NOT NULL CHECK (amount_minor > 0),
  currency         char(3) NOT NULL DEFAULT 'MAD',
  method           text CHECK (method IN ('cash','cheque','transfer','card')),
  reason           text NOT NULL,
  status           text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','paid','rejected')),
  requested_by     uuid REFERENCES app_user(id),
  requested_at     timestamptz NOT NULL DEFAULT now(),
  approved_by      uuid REFERENCES app_user(id),
  approved_at      timestamptz,
  paid_by          uuid REFERENCES app_user(id),
  paid_at          timestamptz,
  cash_session_id  uuid REFERENCES cash_session(id),
  bank_account_id  uuid REFERENCES bank_account(id),
  reference        text,
  notes            text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id, refund_no)
);
CREATE INDEX refund_booking_idx ON refund (agency_id, booking_id);

-- Invoices and credit notes (factures, avoirs), numbered without gaps, frozen once issued.
CREATE TABLE invoice (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id           uuid NOT NULL REFERENCES agency(id),
  kind                text NOT NULL DEFAULT 'invoice' CHECK (kind IN ('invoice','credit_note')),
  number              text NOT NULL,
  booking_id          uuid REFERENCES booking(id),
  person_id           uuid REFERENCES person(id),
  organisation_id     uuid REFERENCES organisation(id),
  related_invoice_id  uuid REFERENCES invoice(id),
  issued_on           date NOT NULL DEFAULT current_date,
  currency            char(3) NOT NULL DEFAULT 'MAD',
  total_ht_minor      bigint NOT NULL DEFAULT 0,
  vat_minor           bigint NOT NULL DEFAULT 0,
  total_ttc_minor     bigint NOT NULL DEFAULT 0,
  vat_regime          text NOT NULL DEFAULT 'margin' CHECK (vat_regime IN ('margin','standard','exempt','out_of_scope')),
  status              text NOT NULL DEFAULT 'issued' CHECK (status IN ('draft','issued','void')),
  snapshot            jsonb NOT NULL DEFAULT '{}'::jsonb,
  issued_by           uuid REFERENCES app_user(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id, kind, number)
);
CREATE INDEX invoice_booking_idx ON invoice (agency_id, booking_id);

CREATE TABLE bank_deposit (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id        uuid NOT NULL REFERENCES agency(id),
  bank_account_id  uuid NOT NULL REFERENCES bank_account(id),
  kind             text NOT NULL CHECK (kind IN ('cash','cheques')),
  deposited_on     date NOT NULL DEFAULT current_date,
  total_minor      bigint NOT NULL CHECK (total_minor > 0),
  reference        text,
  cash_session_id  uuid REFERENCES cash_session(id),
  user_id          uuid REFERENCES app_user(id),
  notes            text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bank_deposit_agency_idx ON bank_deposit (agency_id, deposited_on DESC);

-- The cheques / LCN taken to the bank in one deposit slip (bordereau de remise).
CREATE TABLE bank_deposit_item (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id   uuid NOT NULL REFERENCES agency(id),
  deposit_id  uuid NOT NULL REFERENCES bank_deposit(id) ON DELETE CASCADE,
  payment_id  uuid NOT NULL REFERENCES payment(id),
  UNIQUE (deposit_id, payment_id)
);
CREATE INDEX bank_deposit_item_payment_idx ON bank_deposit_item (agency_id, payment_id);

CREATE TABLE expense (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id              uuid NOT NULL REFERENCES agency(id),
  branch_id              uuid REFERENCES branch(id),
  category               text NOT NULL DEFAULT 'other' CHECK (category IN ('rent','salaries','utilities','marketing','transport','office','taxes','bank_fees','commission','supplier','other')),
  label                  text NOT NULL,
  amount_minor           bigint NOT NULL CHECK (amount_minor > 0),
  currency               char(3) NOT NULL DEFAULT 'MAD',
  paid_on                date NOT NULL DEFAULT current_date,
  method                 text NOT NULL DEFAULT 'cash' CHECK (method IN ('cash','cheque','transfer','card')),
  cash_session_id        uuid REFERENCES cash_session(id),
  bank_account_id        uuid REFERENCES bank_account(id),
  supplier_id            uuid REFERENCES supplier(id),
  departure_id           uuid REFERENCES departure(id),
  receipt_attachment_id  uuid REFERENCES attachment(id),
  user_id                uuid REFERENCES app_user(id),
  notes                  text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CHECK (method <> 'cash' OR cash_session_id IS NOT NULL)
);
CREATE INDEX expense_agency_date_idx ON expense (agency_id, paid_on DESC);

-- The drawer's journal. Signed amounts: positive in, negative out. Expected cash = float + sum of the session's movements.
CREATE TABLE cash_movement (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id        uuid NOT NULL REFERENCES agency(id),
  cash_session_id  uuid NOT NULL REFERENCES cash_session(id),
  kind             text NOT NULL CHECK (kind IN ('payment_in','payment_void','refund_out','expense_out','supplier_payment_out','deposit_to_bank','float_in','float_out','adjustment')),
  amount_minor     bigint NOT NULL CHECK (amount_minor <> 0),
  payment_id       uuid REFERENCES payment(id),
  refund_id        uuid REFERENCES refund(id),
  expense_id       uuid REFERENCES expense(id),
  bank_deposit_id  uuid REFERENCES bank_deposit(id),
  note             text,
  at               timestamptz NOT NULL DEFAULT now(),
  user_id          uuid REFERENCES app_user(id)
);
CREATE INDEX cash_movement_session_idx ON cash_movement (agency_id, cash_session_id, at);

-- Rate used to turn a foreign amount into dirhams on a given day: 1 unit of currency = rate_to_mad MAD.
CREATE TABLE fx_rate (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id    uuid NOT NULL REFERENCES agency(id),
  currency     char(3) NOT NULL,
  rate_to_mad  numeric(18,8) NOT NULL CHECK (rate_to_mad > 0),
  valid_on     date NOT NULL DEFAULT current_date,
  source       text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id, currency, valid_on)
);

CREATE TABLE supplier_invoice (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id        uuid NOT NULL REFERENCES agency(id),
  supplier_id      uuid NOT NULL REFERENCES supplier(id),
  departure_id     uuid REFERENCES departure(id),
  booking_id       uuid REFERENCES booking(id),
  number           text,
  label            text,
  issued_on        date NOT NULL DEFAULT current_date,
  due_on           date,
  currency         char(3) NOT NULL DEFAULT 'MAD',
  amount_minor     bigint NOT NULL CHECK (amount_minor > 0),
  fx_rate          numeric(18,8) NOT NULL DEFAULT 1 CHECK (fx_rate > 0),
  amount_mad_minor bigint NOT NULL CHECK (amount_mad_minor >= 0),
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open','partial','paid','void')),
  attachment_id    uuid REFERENCES attachment(id),
  notes            text,
  created_by       uuid REFERENCES app_user(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX supplier_invoice_supplier_idx ON supplier_invoice (agency_id, supplier_id, status);
CREATE INDEX supplier_invoice_departure_idx ON supplier_invoice (agency_id, departure_id);

CREATE TABLE supplier_payment (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id            uuid NOT NULL REFERENCES agency(id),
  supplier_id          uuid NOT NULL REFERENCES supplier(id),
  supplier_invoice_id  uuid REFERENCES supplier_invoice(id),
  departure_id         uuid REFERENCES departure(id),
  paid_on              date NOT NULL DEFAULT current_date,
  method               text NOT NULL DEFAULT 'transfer' CHECK (method IN ('cash','cheque','transfer','card')),
  amount_minor         bigint NOT NULL CHECK (amount_minor > 0),
  currency             char(3) NOT NULL DEFAULT 'MAD',
  fx_rate              numeric(18,8) NOT NULL DEFAULT 1 CHECK (fx_rate > 0),
  amount_mad_minor     bigint NOT NULL CHECK (amount_mad_minor >= 0),
  bank_account_id      uuid REFERENCES bank_account(id),
  cash_session_id      uuid REFERENCES cash_session(id),
  reference            text,
  -- Transfers abroad: the reference of the exchange-control file (Office des Changes) the bank asked for.
  exchange_file_ref    text,
  user_id              uuid REFERENCES app_user(id),
  notes                text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX supplier_payment_supplier_idx ON supplier_payment (agency_id, supplier_id, paid_on DESC);
CREATE INDEX supplier_payment_invoice_idx ON supplier_payment (agency_id, supplier_invoice_id);
