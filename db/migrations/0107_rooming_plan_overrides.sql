-- BrandHub Voyage — 0107 (rooming): what the rooming rules need to record and 0007 has no place for.

-- Rule 6: rooms used beyond the rooms held may be published only when someone with the right says why.
-- The override belongs to one version of the plan; a new version starts without it.
ALTER TABLE rooming_plan
  ADD COLUMN inventory_override_reason text,
  ADD COLUMN inventory_override_by     uuid REFERENCES app_user(id),
  ADD COLUMN inventory_override_at     timestamptz,
  -- Who sent the list to the hotel (sent_at already says when).
  ADD COLUMN sent_by                   uuid REFERENCES app_user(id);

-- One draft per stay at a time: the version being worked on. Publishing it frees the place for the next one.
CREATE UNIQUE INDEX rooming_plan_one_draft_uq ON rooming_plan (stay_id) WHERE status = 'draft';

-- true: the tag follows the occupants (the server keeps it: M, F, FAMILY, MIXED, or empty when the room is empty).
-- false: a person chose the tag, and it limits who may be placed in the room.
ALTER TABLE room ADD COLUMN gender_tag_auto boolean NOT NULL DEFAULT true;

SELECT apply_tenant_security();
