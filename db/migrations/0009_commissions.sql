-- BrandHub Voyage — 0009: commissions, both ways.
--   payable    : what the agency owes a partner (mandoub, reseller, referrer) or a salesperson for a sale;
--   receivable : what a supplier owes the agency (airline or wholesaler commission on a ticket or a package).

CREATE TABLE commission_rule (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  name          text NOT NULL,
  direction     text NOT NULL DEFAULT 'payable' CHECK (direction IN ('payable','receivable')),
  -- Who the rule is for. All null = any partner sale.
  partner_id    uuid REFERENCES partner(id),
  user_id       uuid REFERENCES app_user(id),
  supplier_id   uuid REFERENCES supplier(id),
  -- What it applies to. Null = any.
  booking_kind  text CHECK (booking_kind IN ('umrah','organised_tour','alacarte','umrah_service','single_service')),
  departure_id  uuid REFERENCES departure(id),
  line_kind     text,
  basis         text NOT NULL CHECK (basis IN ('percent_of_sale','percent_of_margin','fixed_per_pax','fixed_per_booking')),
  rate_bp       integer CHECK (rate_bp IS NULL OR rate_bp BETWEEN 0 AND 10000),
  fixed_minor   bigint CHECK (fixed_minor IS NULL OR fixed_minor >= 0),
  -- The most specific, highest-priority active rule wins.
  priority      integer NOT NULL DEFAULT 0,
  valid_from    date,
  valid_to      date,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((basis LIKE 'percent%' AND rate_bp IS NOT NULL) OR (basis LIKE 'fixed%' AND fixed_minor IS NOT NULL))
);
CREATE INDEX commission_rule_agency_idx ON commission_rule (agency_id, is_active);

CREATE TABLE commission_settlement (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     uuid NOT NULL REFERENCES agency(id),
  direction     text NOT NULL CHECK (direction IN ('payable','receivable')),
  partner_id    uuid REFERENCES partner(id),
  user_id       uuid REFERENCES app_user(id),
  supplier_id   uuid REFERENCES supplier(id),
  number        text NOT NULL,
  period_from   date,
  period_to     date,
  total_minor   bigint NOT NULL DEFAULT 0,
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','paid','void')),
  paid_on       date,
  method        text CHECK (method IN ('cash','cheque','transfer','card','offset')),
  reference     text,
  created_by    uuid REFERENCES app_user(id),
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id, number)
);
CREATE INDEX commission_settlement_agency_idx ON commission_settlement (agency_id, status);

CREATE TABLE commission_entry (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id        uuid NOT NULL REFERENCES agency(id),
  booking_id       uuid NOT NULL REFERENCES booking(id),
  booking_line_id  uuid REFERENCES booking_line(id) ON DELETE SET NULL,
  direction        text NOT NULL CHECK (direction IN ('payable','receivable')),
  partner_id       uuid REFERENCES partner(id),
  user_id          uuid REFERENCES app_user(id),
  supplier_id      uuid REFERENCES supplier(id),
  rule_id          uuid REFERENCES commission_rule(id),
  basis            text NOT NULL,
  basis_minor      bigint NOT NULL DEFAULT 0,
  rate_bp          integer,
  amount_minor     bigint NOT NULL CHECK (amount_minor >= 0),
  -- pending: booking not yet fully paid · earned: due · settled: in a paid settlement · cancelled: booking cancelled.
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','earned','settled','cancelled')),
  earned_at        timestamptz,
  settlement_id    uuid REFERENCES commission_settlement(id),
  notes            text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX commission_entry_booking_idx ON commission_entry (agency_id, booking_id);
CREATE INDEX commission_entry_partner_idx ON commission_entry (agency_id, partner_id, status);
CREATE INDEX commission_entry_settlement_idx ON commission_entry (agency_id, settlement_id);
