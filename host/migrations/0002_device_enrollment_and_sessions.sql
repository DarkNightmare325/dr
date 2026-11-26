-- POC-2 identity storage. Public keys only; device private keys remain on their devices.
CREATE TABLE dr.device_enrollment_challenges (
  challenge_id UUID PRIMARY KEY,
  challenge_token_hash CHAR(64) NOT NULL UNIQUE
    CHECK (challenge_token_hash ~ '^[0-9a-f]{64}$'),
  device_name TEXT NOT NULL,
  device_public_key_pem TEXT NOT NULL,
  device_public_key_fingerprint CHAR(64) NOT NULL
    CHECK (device_public_key_fingerprint ~ '^[0-9a-f]{64}$'),
  approved_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  CHECK (length(btrim(device_name)) BETWEEN 1 AND 100),
  CHECK (length(device_public_key_pem) BETWEEN 80 AND 16384),
  CHECK (expires_at > created_at AND expires_at <= created_at + INTERVAL '10 minutes'),
  CHECK (consumed_at IS NULL OR consumed_at >= created_at),
  CHECK (cancelled_at IS NULL OR cancelled_at >= created_at),
  CHECK (NOT (consumed_at IS NOT NULL AND cancelled_at IS NOT NULL))
);
CREATE INDEX device_enrollment_challenges_expiry_idx
  ON dr.device_enrollment_challenges (expires_at)
  WHERE consumed_at IS NULL AND cancelled_at IS NULL;

CREATE TABLE dr.devices (
  device_id UUID PRIMARY KEY,
  device_name TEXT NOT NULL,
  device_public_key_pem TEXT NOT NULL,
  device_public_key_fingerprint CHAR(64) NOT NULL UNIQUE
    CHECK (device_public_key_fingerprint ~ '^[0-9a-f]{64}$'),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  enrollment_challenge_id UUID NOT NULL UNIQUE
    REFERENCES dr.device_enrollment_challenges(challenge_id) ON DELETE RESTRICT,
  enrolled_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  revoked_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ,
  CHECK (length(btrim(device_name)) BETWEEN 1 AND 100),
  CHECK (length(device_public_key_pem) BETWEEN 80 AND 16384),
  CHECK (
    (status = 'active' AND revoked_at IS NULL)
    OR (status = 'revoked' AND revoked_at IS NOT NULL AND revoked_at >= enrolled_at)
  )
);
CREATE INDEX devices_status_idx ON dr.devices (status, enrolled_at DESC);

CREATE TABLE dr.user_sessions (
  session_id UUID PRIMARY KEY,
  access_token_hash CHAR(64) NOT NULL UNIQUE
    CHECK (access_token_hash ~ '^[0-9a-f]{64}$'),
  user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  device_id UUID NOT NULL REFERENCES dr.devices(device_id) ON DELETE RESTRICT,
  auth_version_snapshot INTEGER NOT NULL CHECK (auth_version_snapshot > 0),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoke_reason TEXT,
  CHECK (expires_at > issued_at AND expires_at <= issued_at + INTERVAL '24 hours'),
  CHECK (last_seen_at >= issued_at),
  CHECK (revoked_at IS NULL OR revoked_at >= issued_at),
  CHECK (
    (revoked_at IS NULL AND revoke_reason IS NULL)
    OR (revoked_at IS NOT NULL AND revoke_reason IS NOT NULL
      AND length(btrim(revoke_reason)) BETWEEN 1 AND 80)
  )
);
CREATE INDEX user_sessions_active_user_idx
  ON dr.user_sessions (user_id, expires_at DESC)
  WHERE revoked_at IS NULL;
CREATE INDEX user_sessions_active_device_idx
  ON dr.user_sessions (device_id, expires_at DESC)
  WHERE revoked_at IS NULL;
