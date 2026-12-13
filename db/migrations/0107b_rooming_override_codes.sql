-- BrandHub Voyage — 0107b (rooming): two more facts the rooming rules keep.

-- Which rules an override was recorded for: the codes of the violations that concerned the traveller at that moment
-- (mixed_sex, child_without_family, apart_request, occupancy_mismatch). A rule broken later by another change is not
-- covered by an older override: it shows as open again until someone with the right overrides it too.
ALTER TABLE room_assignment ADD COLUMN override_codes text[];

-- Why the automatic proposal made this room, in one sentence. Cleared when a person changes who sleeps in it.
ALTER TABLE room ADD COLUMN auto_reason text;

SELECT apply_tenant_security();
