-- Permit the Host to update password hashes only through the typed, authorized password commands.
GRANT UPDATE (password_hash, auth_version, updated_at)
  ON TABLE dr.users TO dr_host_runtime;

-- Password change keeps the already-authenticated owner session alive by advancing
-- its auth_version_snapshot; all other sessions are revoked in the same transaction.
GRANT UPDATE (auth_version_snapshot)
  ON TABLE dr.user_sessions TO dr_host_runtime;
