-- A prepared message knows whom it is for and what it is about. The log had only one free reference
-- (entity_type, entity_id); a person's history and a departure's list of "who was written to" need to find a
-- message by its person, its file and its departure. Lines written before this migration have none of the three.
-- Removing a person removes the messages prepared for them; the journal keeps the fact that one was opened.
ALTER TABLE message_log ADD COLUMN person_id uuid REFERENCES person(id) ON DELETE CASCADE;
ALTER TABLE message_log ADD COLUMN booking_id uuid REFERENCES booking(id) ON DELETE SET NULL;
ALTER TABLE message_log ADD COLUMN departure_id uuid REFERENCES departure(id) ON DELETE SET NULL;
ALTER TABLE message_log ADD COLUMN locale text CHECK (locale IN ('fr','ar','en'));
CREATE INDEX message_log_person_idx ON message_log (agency_id, person_id, created_at DESC) WHERE person_id IS NOT NULL;
CREATE INDEX message_log_departure_idx ON message_log (agency_id, departure_id, template) WHERE departure_id IS NOT NULL;
