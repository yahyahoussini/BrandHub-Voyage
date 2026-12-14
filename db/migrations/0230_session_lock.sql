-- Quick lock. A person who steps away locks the session without ending it: until the password is typed again the
-- server answers nothing with it, whatever tab or tool asks. locked_at says since when, lock_reason whether the
-- person locked it (manual) or nobody touched the application for the agency's idle time (idle), and
-- unlock_failures counts wrong passwords at the lock: at the limit the session is ended.

ALTER TABLE user_session
  ADD COLUMN locked_at       timestamptz,
  ADD COLUMN lock_reason     text CHECK (lock_reason IN ('manual', 'idle')),
  ADD COLUMN unlock_failures smallint NOT NULL DEFAULT 0,
  ADD CONSTRAINT user_session_lock_ck CHECK ((locked_at IS NULL) = (lock_reason IS NULL));

-- The back office had no "last seen": the idle lock needs one.
ALTER TABLE platform_session
  ADD COLUMN last_seen_at    timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN locked_at       timestamptz,
  ADD COLUMN lock_reason     text CHECK (lock_reason IN ('manual', 'idle')),
  ADD COLUMN unlock_failures smallint NOT NULL DEFAULT 0,
  ADD CONSTRAINT platform_session_lock_ck CHECK ((locked_at IS NULL) = (lock_reason IS NULL));
