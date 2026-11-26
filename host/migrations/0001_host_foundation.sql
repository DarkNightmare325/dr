CREATE SCHEMA IF NOT EXISTS dr;
GRANT USAGE ON SCHEMA dr TO dr_host_runtime;

CREATE TABLE dr.clinic_instance (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  clinic_instance_id UUID NOT NULL UNIQUE,
  time_zone TEXT NOT NULL DEFAULT 'Asia/Tehran',
  currency_code TEXT NOT NULL DEFAULT 'IRR' CHECK (currency_code = 'IRR'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE dr.permission_catalogue (
  permission_id TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  assignable BOOLEAN NOT NULL DEFAULT TRUE,
  catalogue_version TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (permission_id = lower(permission_id)),
  CHECK (length(permission_id) BETWEEN 3 AND 160)
);

CREATE TABLE dr.users (
  user_id UUID PRIMARY KEY,
  username TEXT NOT NULL,
  username_normalized TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_manager BOOLEAN NOT NULL DEFAULT FALSE,
  auth_version INTEGER NOT NULL DEFAULT 1 CHECK (auth_version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (username_normalized = lower(btrim(username))),
  CHECK (length(btrim(username)) BETWEEN 2 AND 80),
  CHECK (length(btrim(display_name)) BETWEEN 1 AND 160),
  CHECK (length(password_hash) BETWEEN 20 AND 512)
);

CREATE TABLE dr.security_guard (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  manager_state_version BIGINT NOT NULL DEFAULT 0 CHECK (manager_state_version >= 0),
  active_manager_count BIGINT NOT NULL DEFAULT 0 CHECK (active_manager_count >= 0)
);
INSERT INTO dr.security_guard (singleton) VALUES (TRUE) ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE dr.user_permission_grants (
  user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  permission_id TEXT NOT NULL REFERENCES dr.permission_catalogue(permission_id) ON DELETE RESTRICT,
  granted_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, permission_id)
);

CREATE TABLE dr.business_number_counters (
  counter_key TEXT PRIMARY KEY,
  next_value BIGINT NOT NULL CHECK (next_value > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (length(counter_key) BETWEEN 1 AND 80)
);

CREATE TABLE dr.audit_events (
  event_id UUID PRIMARY KEY,
  actor_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  command_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID,
  request_id UUID NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  CHECK (jsonb_typeof(details) = 'object'),
  CHECK (length(command_id) BETWEEN 3 AND 160),
  CHECK (length(entity_type) BETWEEN 1 AND 80)
);
CREATE INDEX audit_events_entity_time_idx
  ON dr.audit_events (entity_type, entity_id, occurred_at DESC)
  WHERE entity_id IS NOT NULL;
CREATE INDEX audit_events_actor_time_idx
  ON dr.audit_events (actor_user_id, occurred_at DESC);

CREATE TABLE dr.idempotency_records (
  idempotency_id UUID PRIMARY KEY,
  actor_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  command_id TEXT NOT NULL,
  idempotency_key UUID NOT NULL,
  request_sha256 CHAR(64) NOT NULL CHECK (request_sha256 ~ '^[0-9a-f]{64}$'),
  response_snapshot JSONB NOT NULL,
  committed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (actor_user_id, command_id, idempotency_key),
  CHECK (jsonb_typeof(response_snapshot) = 'object'),
  CHECK (length(command_id) BETWEEN 3 AND 160)
);
CREATE INDEX idempotency_records_committed_idx
  ON dr.idempotency_records (committed_at);

CREATE FUNCTION dr.sync_active_manager_count()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  old_active_manager BOOLEAN;
  new_active_manager BOOLEAN;
BEGIN
  IF TG_OP = 'INSERT' THEN
    new_active_manager := NEW.is_manager AND NEW.is_active;
    IF new_active_manager THEN
      UPDATE dr.security_guard
      SET active_manager_count = active_manager_count + 1,
          manager_state_version = manager_state_version + 1
      WHERE singleton = TRUE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Manager security guard row is missing.' USING ERRCODE = '23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  old_active_manager := OLD.is_manager AND OLD.is_active;
  IF TG_OP = 'DELETE' THEN
    IF old_active_manager THEN
      UPDATE dr.security_guard
      SET active_manager_count = active_manager_count - 1,
          manager_state_version = manager_state_version + 1
      WHERE singleton = TRUE AND active_manager_count > 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'The clinic must retain at least one active Manager.' USING ERRCODE = '23514';
      END IF;
    END IF;
    RETURN OLD;
  END IF;

  new_active_manager := NEW.is_manager AND NEW.is_active;
  IF old_active_manager IS DISTINCT FROM new_active_manager THEN
    IF old_active_manager THEN
      UPDATE dr.security_guard
      SET active_manager_count = active_manager_count - 1,
          manager_state_version = manager_state_version + 1
      WHERE singleton = TRUE AND active_manager_count > 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'The clinic must retain at least one active Manager.' USING ERRCODE = '23514';
      END IF;
    ELSE
      UPDATE dr.security_guard
      SET active_manager_count = active_manager_count + 1,
          manager_state_version = manager_state_version + 1
      WHERE singleton = TRUE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Manager security guard row is missing.' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER users_sync_manager_count_on_insert
AFTER INSERT ON dr.users
FOR EACH ROW EXECUTE FUNCTION dr.sync_active_manager_count();

CREATE TRIGGER users_sync_manager_count_on_update
AFTER UPDATE OF is_manager, is_active ON dr.users
FOR EACH ROW EXECUTE FUNCTION dr.sync_active_manager_count();

CREATE TRIGGER users_sync_manager_count_on_delete
AFTER DELETE ON dr.users
FOR EACH ROW EXECUTE FUNCTION dr.sync_active_manager_count();

CREATE FUNCTION dr.prevent_audit_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Audit events are append-only.' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER audit_events_append_only
BEFORE UPDATE OR DELETE ON dr.audit_events
FOR EACH ROW EXECUTE FUNCTION dr.prevent_audit_event_mutation();
