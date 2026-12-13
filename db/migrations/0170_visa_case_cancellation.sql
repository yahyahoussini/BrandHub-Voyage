-- BrandHub Voyage — 0170 (visa): a cancelled visa case keeps who cancelled it, when and why, like a cancelled booking does.

ALTER TABLE visa_case
  ADD COLUMN cancelled_at   timestamptz,
  ADD COLUMN cancelled_by   uuid REFERENCES app_user(id),
  ADD COLUMN cancel_reason  text,
  -- 'sync': closed by the system because its traveller no longer travels; it is reopened if they travel again.
  -- 'user': closed by a person (the traveller needs no visa through the agency); it stays closed.
  ADD COLUMN cancel_source  text CHECK (cancel_source IS NULL OR cancel_source IN ('user', 'sync'));

SELECT apply_tenant_security();
