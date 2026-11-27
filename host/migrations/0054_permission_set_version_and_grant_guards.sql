-- Optimistic permission-set version and database-side grant invariants.
CREATE TABLE dr.user_permission_set_versions (
  user_id UUID PRIMARY KEY REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  grant_set_version BIGINT NOT NULL DEFAULT 0 CHECK (grant_set_version >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

INSERT INTO dr.user_permission_set_versions (user_id)
SELECT user_id FROM dr.users
ON CONFLICT (user_id) DO NOTHING;

CREATE FUNCTION dr.initialize_user_permission_set_version()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, dr
AS $initialize$
BEGIN
  INSERT INTO dr.user_permission_set_versions (user_id)
  VALUES (NEW.user_id)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$initialize$;

CREATE TRIGGER users_initialize_permission_set_version
AFTER INSERT ON dr.users
FOR EACH ROW EXECUTE FUNCTION dr.initialize_user_permission_set_version();

CREATE FUNCTION dr.validate_user_permission_grant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, dr
AS $validate$
DECLARE
  permission_is_assignable BOOLEAN;
BEGIN
  SELECT assignable
  INTO permission_is_assignable
  FROM dr.permission_catalogue
  WHERE permission_id = NEW.permission_id;

  IF permission_is_assignable IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Only assignable catalogue permissions may be granted.'
      USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM dr.users
    WHERE user_id = NEW.user_id AND is_manager = FALSE
  ) THEN
    RAISE EXCEPTION 'Explicit grants are only valid for ordinary accounts.'
      USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM dr.users
    WHERE user_id = NEW.granted_by_user_id AND is_manager = TRUE AND is_active = TRUE
  ) THEN
    RAISE EXCEPTION 'Permission grant issuer must be an active Manager.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$validate$;

CREATE TRIGGER user_permission_grants_validate
BEFORE INSERT ON dr.user_permission_grants
FOR EACH ROW EXECUTE FUNCTION dr.validate_user_permission_grant();

CREATE FUNCTION dr.prevent_user_permission_grant_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $no_update$
BEGIN
  RAISE EXCEPTION 'Permission grants are immutable; use revoke and grant operations.'
    USING ERRCODE = '55000';
END;
$no_update$;

CREATE TRIGGER user_permission_grants_no_update
BEFORE UPDATE ON dr.user_permission_grants
FOR EACH ROW EXECUTE FUNCTION dr.prevent_user_permission_grant_update();

CREATE FUNCTION dr.bump_user_permission_set_version()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, dr
AS $version$
DECLARE
  target_user_id UUID;
BEGIN
  IF TG_OP = 'INSERT' THEN
    target_user_id := NEW.user_id;
  ELSE
    target_user_id := OLD.user_id;
  END IF;
  INSERT INTO dr.user_permission_set_versions (user_id, grant_set_version, updated_at)
  VALUES (target_user_id, 1, clock_timestamp())
  ON CONFLICT (user_id) DO UPDATE
  SET grant_set_version = dr.user_permission_set_versions.grant_set_version + 1,
      updated_at = clock_timestamp();
  RETURN NULL;
END;
$version$;

CREATE TRIGGER user_permission_grants_version_on_insert
AFTER INSERT ON dr.user_permission_grants
FOR EACH ROW EXECUTE FUNCTION dr.bump_user_permission_set_version();

CREATE TRIGGER user_permission_grants_version_on_delete
AFTER DELETE ON dr.user_permission_grants
FOR EACH ROW EXECUTE FUNCTION dr.bump_user_permission_set_version();

REVOKE ALL ON FUNCTION dr.initialize_user_permission_set_version() FROM PUBLIC;
REVOKE ALL ON FUNCTION dr.validate_user_permission_grant() FROM PUBLIC;
REVOKE ALL ON FUNCTION dr.prevent_user_permission_grant_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION dr.bump_user_permission_set_version() FROM PUBLIC;

REVOKE ALL PRIVILEGES ON TABLE dr.user_permission_set_versions FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.user_permission_set_versions TO dr_host_runtime;

REVOKE ALL PRIVILEGES ON TABLE dr.user_permission_grants FROM PUBLIC, dr_host_runtime;
GRANT SELECT, INSERT, DELETE ON TABLE dr.user_permission_grants TO dr_host_runtime;
