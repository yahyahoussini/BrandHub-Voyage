-- Rooming: tells the rooms the automatic proposal created from the rooms a person added, so that a new proposal
-- over the whole plan replaces its own rooms and keeps the person's.
ALTER TABLE room ADD COLUMN auto_made boolean NOT NULL DEFAULT false;

SELECT apply_tenant_security();
