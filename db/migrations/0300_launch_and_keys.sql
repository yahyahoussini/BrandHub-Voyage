-- BrandHub Voyage — 0300: a password at every launch, and secrets kept sealed.
--
-- launch_hash: SHA-256 of the key given once with the password and kept only in the memory of the open application.
-- A session that has one refuses the cookie alone: a window closed and opened again, or a cookie copied from a disk,
-- needs the password. NULL: a session opened by a caller that did not ask for one (the program's own tools and tests).
ALTER TABLE user_session ADD COLUMN launch_hash text;
ALTER TABLE platform_session ADD COLUMN launch_hash text;

-- The device keys are sealed with the server's data key (apps/server/src/core/vault.ts) before they are written:
-- 32 bytes in clear on a server without one, 68 once sealed.
ALTER TABLE offline_device DROP CONSTRAINT offline_device_data_key_check;
ALTER TABLE offline_device ADD CONSTRAINT offline_device_data_key_check CHECK (length(data_key) IN (32, 68));

-- Which data keys this database and its files were sealed with. Never a key: a sample sealed with it, so that a
-- server started with the wrong key, or with none, says so at once instead of failing on the first passport scan.
CREATE TABLE data_key_check (
  key_id      text PRIMARY KEY,
  sample      bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
