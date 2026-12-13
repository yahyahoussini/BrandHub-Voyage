-- BrandHub Voyage — 0181 (dashboard): a to-do item can be put aside until a moment ("me le rappeler demain").
-- While snoozed_until is in the future the item stays open, so the same alert is not raised a second time, but it
-- leaves the "À traiter" list; it comes back by itself when the moment has passed. NULL = not put aside.

ALTER TABLE work_item ADD COLUMN snoozed_until timestamptz;

SELECT apply_tenant_security();
