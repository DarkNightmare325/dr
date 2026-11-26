-- Fresh device possession challenges and bounded login throttling buckets.
CREATE TABLE dr.device_auth_challenges (
  challenge_id UUID PRIMARY KEY,
  device_id UUID NOT NULL REFERENCES dr.devices(device_id) ON DELETE RESTRICT,
  challenge_token_hash CHAR(64) NOT NULL UNIQUE
    CHECK (challenge_token_hash ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  CHECK (expires_at > created_at AND expires_at <= created_at + INTERVAL '2 minutes'),
  CHECK (consumed_at IS NULL OR consumed_at >= created_at)
);
CREATE INDEX device_auth_challenges_active_idx
  ON dr.device_auth_challenges (device_id, expires_at)
  WHERE consumed_at IS NULL;

CREATE TABLE dr.device_login_rate_limits (
  device_id UUID PRIMARY KEY REFERENCES dr.devices(device_id) ON DELETE RESTRICT,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE dr.user_login_rate_limits (
  user_id UUID PRIMARY KEY REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
