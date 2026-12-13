-- BrandHub Voyage — 0101 (settings): a role's name in Arabic and English.
-- role.name stays the French name (the source language). The standard roles created with an agency leave these two
-- empty and take their Arabic and English names from the presets in @voyage/shared; custom roles store their own.

ALTER TABLE role
  ADD COLUMN IF NOT EXISTS name_ar text,
  ADD COLUMN IF NOT EXISTS name_en text;

SELECT apply_tenant_security();
