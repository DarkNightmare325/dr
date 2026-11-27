-- Grant the Host runtime only the database access required by the POC identity API.
-- Business tables, clinic configuration, permission catalogue, audit and idempotency
-- remain inaccessible to the runtime role until their own command-specific migrations.

GRANT USAGE ON SCHEMA dr TO dr_host_runtime;

REVOKE ALL PRIVILEGES ON TABLE dr.users FROM PUBLIC, dr_host_runtime;
GRANT SELECT (
  user_id,
  username,
  username_normalized,
  display_name,
  password_hash,
  is_active,
  is_manager,
  auth_version
) ON TABLE dr.users TO dr_host_runtime;
-- PostgreSQL requires UPDATE privilege on at least one column for SELECT ... FOR UPDATE.
-- The Host uses this only as a row-lock primitive; no identity API writes auth_version.
GRANT UPDATE (auth_version) ON TABLE dr.users TO dr_host_runtime;

REVOKE ALL PRIVILEGES ON TABLE dr.device_enrollment_challenges FROM PUBLIC, dr_host_runtime;
GRANT SELECT, INSERT ON TABLE dr.device_enrollment_challenges TO dr_host_runtime;
GRANT UPDATE (consumed_at) ON TABLE dr.device_enrollment_challenges TO dr_host_runtime;

REVOKE ALL PRIVILEGES ON TABLE dr.devices FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.devices TO dr_host_runtime;
GRANT INSERT (
  device_id,
  device_name,
  device_public_key_pem,
  device_public_key_fingerprint,
  status,
  enrollment_challenge_id,
  enrolled_by_user_id
) ON TABLE dr.devices TO dr_host_runtime;
GRANT UPDATE (status, revoked_at, last_seen_at) ON TABLE dr.devices TO dr_host_runtime;

REVOKE ALL PRIVILEGES ON TABLE dr.user_sessions FROM PUBLIC, dr_host_runtime;
GRANT SELECT, INSERT ON TABLE dr.user_sessions TO dr_host_runtime;
GRANT UPDATE (last_seen_at, revoked_at, revoke_reason) ON TABLE dr.user_sessions TO dr_host_runtime;

REVOKE ALL PRIVILEGES ON TABLE dr.device_auth_challenges FROM PUBLIC, dr_host_runtime;
GRANT SELECT, INSERT, DELETE ON TABLE dr.device_auth_challenges TO dr_host_runtime;
GRANT UPDATE (consumed_at) ON TABLE dr.device_auth_challenges TO dr_host_runtime;

REVOKE ALL PRIVILEGES ON TABLE dr.device_login_rate_limits FROM PUBLIC, dr_host_runtime;
GRANT SELECT, INSERT ON TABLE dr.device_login_rate_limits TO dr_host_runtime;
GRANT UPDATE (window_started_at, attempt_count, locked_until, updated_at)
  ON TABLE dr.device_login_rate_limits TO dr_host_runtime;

REVOKE ALL PRIVILEGES ON TABLE dr.user_login_rate_limits FROM PUBLIC, dr_host_runtime;
GRANT SELECT, INSERT ON TABLE dr.user_login_rate_limits TO dr_host_runtime;
GRANT UPDATE (window_started_at, attempt_count, locked_until, updated_at)
  ON TABLE dr.user_login_rate_limits TO dr_host_runtime;
