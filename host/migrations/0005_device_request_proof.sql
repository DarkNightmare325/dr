-- Server-side replay protection for per-request Ed25519 device signatures.
CREATE TABLE dr.device_request_nonces (
  device_id UUID NOT NULL REFERENCES dr.devices(device_id) ON DELETE RESTRICT,
  nonce_sha256 CHAR(64) NOT NULL CHECK (nonce_sha256 ~ '^[0-9a-f]{64}$'),
  signed_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (device_id, nonce_sha256),
  CHECK (expires_at > signed_at)
);
CREATE INDEX device_request_nonces_expiry_idx
  ON dr.device_request_nonces (expires_at);

-- Runtime can consume a nonce but cannot inspect, update or delete the replay ledger.
-- Cleanup and insertion execute atomically with a fixed, safe search_path.
CREATE FUNCTION dr.consume_device_request_nonce(
  p_device_id UUID,
  p_nonce_sha256 CHAR(64),
  p_signed_at TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, dr, pg_temp
AS $nonce$
BEGIN
  IF p_signed_at < clock_timestamp() - INTERVAL '60 seconds'
     OR p_signed_at > clock_timestamp() + INTERVAL '60 seconds' THEN
    RETURN FALSE;
  END IF;

  DELETE FROM dr.device_request_nonces
  WHERE expires_at <= clock_timestamp();

  INSERT INTO dr.device_request_nonces (device_id, nonce_sha256, signed_at, expires_at)
  VALUES (p_device_id, p_nonce_sha256, p_signed_at, clock_timestamp() + INTERVAL '3 minutes')
  ON CONFLICT (device_id, nonce_sha256) DO NOTHING;

  RETURN FOUND;
END;
$nonce$;

REVOKE ALL ON TABLE dr.device_request_nonces FROM PUBLIC, dr_host_runtime;
REVOKE ALL ON FUNCTION dr.consume_device_request_nonce(UUID, CHAR(64), TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dr.consume_device_request_nonce(UUID, CHAR(64), TIMESTAMPTZ) TO dr_host_runtime;
