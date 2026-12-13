-- BrandHub Voyage — 0109 (console): what the back office needs beyond the base schema.

-- A plan's third limit, beside max_users and max_branches. NULL = no limit. Reported by the console, not enforced on agencies yet.
ALTER TABLE plan ADD COLUMN max_bookings_per_month integer;
ALTER TABLE plan ADD CONSTRAINT plan_limits_positive CHECK (
  (max_users IS NULL OR max_users >= 1)
  AND (max_branches IS NULL OR max_branches >= 1)
  AND (max_bookings_per_month IS NULL OR max_bookings_per_month >= 1)
);

-- A temporary password handed out by another administrator must be replaced before any back-office work.
-- The hash of that temporary password is kept here: while it equals password_hash the administrator has not
-- chosen their own yet. Changing the password (core's /auth/change-password) makes the two differ, so nothing has to clear it.
ALTER TABLE platform_admin ADD COLUMN temporary_password_hash text;

-- Set when another administrator resets someone's authenticator: they must link one again before any back-office work.
-- Has no effect once totp_enabled is true again.
ALTER TABLE platform_admin ADD COLUMN must_enrol_totp boolean NOT NULL DEFAULT false;

-- "What happened to this agency" reads the platform journal by target and by the agency id carried in detail.
CREATE INDEX platform_audit_log_target_idx ON platform_audit_log (target_type, target_id, at DESC);
CREATE INDEX platform_audit_log_agency_idx ON platform_audit_log ((detail->>'agency_id'), at DESC);
CREATE INDEX platform_audit_log_admin_idx ON platform_audit_log (admin_id, at DESC);

SELECT apply_tenant_security();
