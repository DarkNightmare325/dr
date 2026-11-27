-- Explicit, per-account resource scopes. Empty scope sets deny ordinary access;
-- Manager authority remains implicit and does not require scope rows.
CREATE TABLE dr.user_resource_scope_set_versions (
  user_id UUID PRIMARY KEY REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  scope_set_version BIGINT NOT NULL DEFAULT 0 CHECK (scope_set_version >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO dr.user_resource_scope_set_versions (user_id)
SELECT user_id FROM dr.users
ON CONFLICT (user_id) DO NOTHING;

CREATE TABLE dr.user_patient_scope_grants (
  user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  patient_id UUID NOT NULL REFERENCES dr.patients(id) ON DELETE RESTRICT,
  granted_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 8 AND 600),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, patient_id)
);
CREATE INDEX user_patient_scope_patient_idx ON dr.user_patient_scope_grants (patient_id, user_id);

CREATE TABLE dr.user_doctor_scope_grants (
  user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  doctor_staff_id UUID NOT NULL REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  granted_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 8 AND 600),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, doctor_staff_id)
);
CREATE INDEX user_doctor_scope_doctor_idx ON dr.user_doctor_scope_grants (doctor_staff_id, user_id);

CREATE TABLE dr.user_insurer_scope_grants (
  user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  insurer_id UUID NOT NULL REFERENCES dr.insurers(id) ON DELETE RESTRICT,
  granted_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 8 AND 600),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, insurer_id)
);
CREATE INDEX user_insurer_scope_insurer_idx ON dr.user_insurer_scope_grants (insurer_id, user_id);

CREATE FUNCTION dr.initialize_user_resource_scope_version()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, dr
AS $initialize$
BEGIN
  INSERT INTO dr.user_resource_scope_set_versions (user_id)
  VALUES (NEW.user_id)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$initialize$;
CREATE TRIGGER users_initialize_resource_scope_version
AFTER INSERT ON dr.users FOR EACH ROW
EXECUTE FUNCTION dr.initialize_user_resource_scope_version();

CREATE FUNCTION dr.validate_user_resource_scope_grant()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, dr
AS $validate$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM dr.users
    WHERE user_id = NEW.user_id AND is_manager = FALSE
  ) THEN
    RAISE EXCEPTION 'Resource scopes may be assigned only to ordinary accounts.'
      USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM dr.users
    WHERE user_id = NEW.granted_by_user_id AND is_manager = TRUE AND is_active = TRUE
  ) THEN
    RAISE EXCEPTION 'Resource scope issuer must be an active Manager.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$validate$;

CREATE FUNCTION dr.prevent_user_resource_scope_update()
RETURNS TRIGGER LANGUAGE plpgsql
AS $no_update$
BEGIN
  RAISE EXCEPTION 'Resource scope grants are immutable; revoke and grant instead.'
    USING ERRCODE = '55000';
END;
$no_update$;

CREATE FUNCTION dr.bump_user_resource_scope_version()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, dr
AS $version$
DECLARE target_user_id UUID;
BEGIN
  IF TG_OP = 'INSERT' THEN target_user_id := NEW.user_id;
  ELSE target_user_id := OLD.user_id;
  END IF;
  INSERT INTO dr.user_resource_scope_set_versions (user_id, scope_set_version, updated_at)
  VALUES (target_user_id, 1, clock_timestamp())
  ON CONFLICT (user_id) DO UPDATE
  SET scope_set_version = dr.user_resource_scope_set_versions.scope_set_version + 1,
      updated_at = clock_timestamp();
  RETURN NULL;
END;
$version$;

DO $triggers$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'user_patient_scope_grants',
    'user_doctor_scope_grants',
    'user_insurer_scope_grants'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE INSERT ON dr.%I FOR EACH ROW EXECUTE FUNCTION dr.validate_user_resource_scope_grant()',
      table_name || '_validate', table_name
    );
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE ON dr.%I FOR EACH ROW EXECUTE FUNCTION dr.prevent_user_resource_scope_update()',
      table_name || '_no_update', table_name
    );
    EXECUTE format(
      'CREATE TRIGGER %I AFTER INSERT ON dr.%I FOR EACH ROW EXECUTE FUNCTION dr.bump_user_resource_scope_version()',
      table_name || '_version_insert', table_name
    );
    EXECUTE format(
      'CREATE TRIGGER %I AFTER DELETE ON dr.%I FOR EACH ROW EXECUTE FUNCTION dr.bump_user_resource_scope_version()',
      table_name || '_version_delete', table_name
    );
  END LOOP;
END;
$triggers$;

REVOKE ALL ON FUNCTION dr.initialize_user_resource_scope_version() FROM PUBLIC;
REVOKE ALL ON FUNCTION dr.validate_user_resource_scope_grant() FROM PUBLIC;
REVOKE ALL ON FUNCTION dr.prevent_user_resource_scope_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION dr.bump_user_resource_scope_version() FROM PUBLIC;

REVOKE ALL PRIVILEGES ON TABLE
  dr.user_resource_scope_set_versions,
  dr.user_patient_scope_grants,
  dr.user_doctor_scope_grants,
  dr.user_insurer_scope_grants
FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.user_resource_scope_set_versions TO dr_host_runtime;
GRANT SELECT, INSERT, DELETE ON TABLE
  dr.user_patient_scope_grants,
  dr.user_doctor_scope_grants,
  dr.user_insurer_scope_grants
TO dr_host_runtime;
