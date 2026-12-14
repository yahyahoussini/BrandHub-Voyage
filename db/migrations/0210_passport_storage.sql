-- Passports the agency holds, two additions.
-- 1. A held passport can change place inside the agency (from the counter to the safe, from one box to another).
--    That is a line too (`stored`), so the last line of a person still says where the passport is.
-- 2. `batch_id` ties the lines recorded in one action (a family's passports, a group's), so that the one slip of
--    that hand-over can be printed again later. Lines written before this migration have none.
ALTER TABLE passport_custody DROP CONSTRAINT passport_custody_action_check;
ALTER TABLE passport_custody ADD CONSTRAINT passport_custody_action_check
  CHECK (action IN ('received_from_customer','sent_to_partner','returned_from_partner','handed_to_guide','returned_to_customer','lost','stored'));
ALTER TABLE passport_custody ADD COLUMN batch_id uuid;
CREATE INDEX passport_custody_batch_idx ON passport_custody (agency_id, batch_id) WHERE batch_id IS NOT NULL;

-- Where each passport is now: the latest custody row per person.
CREATE OR REPLACE VIEW v_passport_location WITH (security_invoker = true) AS
SELECT DISTINCT ON (pc.agency_id, pc.person_id)
  pc.agency_id,
  pc.person_id,
  pc.person_document_id,
  pc.booking_traveller_id,
  pc.action AS last_action,
  pc.at AS last_at,
  pc.location,
  pc.counterparty,
  CASE pc.action
    WHEN 'received_from_customer' THEN 'agency'
    WHEN 'returned_from_partner' THEN 'agency'
    WHEN 'stored' THEN 'agency'
    WHEN 'sent_to_partner' THEN 'partner'
    WHEN 'handed_to_guide' THEN 'guide'
    WHEN 'returned_to_customer' THEN 'customer'
    WHEN 'lost' THEN 'lost'
  END AS holder
FROM passport_custody pc
ORDER BY pc.agency_id, pc.person_id, pc.at DESC, pc.created_at DESC;
