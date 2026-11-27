-- Explicit HR row scopes. Empty staff scope sets deny ordinary staff/payroll reads and writes.
-- Scope writes use the same version counter/transaction lock as patient, doctor and insurer grants.
CREATE TABLE dr.user_staff_scope_grants (
  user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  staff_id UUID NOT NULL REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  granted_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 8 AND 600),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, staff_id)
);
CREATE INDEX user_staff_scope_staff_idx ON dr.user_staff_scope_grants (staff_id, user_id);

CREATE TRIGGER user_staff_scope_grants_validate
  BEFORE INSERT ON dr.user_staff_scope_grants
  FOR EACH ROW EXECUTE FUNCTION dr.validate_user_resource_scope_grant();
CREATE TRIGGER user_staff_scope_grants_no_update
  BEFORE UPDATE ON dr.user_staff_scope_grants
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_user_resource_scope_update();
CREATE TRIGGER user_staff_scope_grants_version_insert
  AFTER INSERT ON dr.user_staff_scope_grants
  FOR EACH ROW EXECUTE FUNCTION dr.bump_user_resource_scope_version();
CREATE TRIGGER user_staff_scope_grants_version_delete
  AFTER DELETE ON dr.user_staff_scope_grants
  FOR EACH ROW EXECUTE FUNCTION dr.bump_user_resource_scope_version();

REVOKE ALL PRIVILEGES ON TABLE dr.user_staff_scope_grants FROM PUBLIC, dr_host_runtime;
GRANT SELECT, INSERT, DELETE ON TABLE dr.user_staff_scope_grants TO dr_host_runtime;
