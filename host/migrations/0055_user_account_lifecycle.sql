-- Ordinary login accounts are bound to one active staff member; role labels carry no authority.
ALTER TABLE dr.users
  ADD COLUMN staff_id UUID,
  ADD COLUMN role_label TEXT NOT NULL DEFAULT 'کاربر'
    CHECK (length(btrim(role_label)) BETWEEN 1 AND 80);

ALTER TABLE dr.users
  ADD CONSTRAINT users_staff_id_fk
  FOREIGN KEY (staff_id) REFERENCES dr.staff_members(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX users_staff_id_unique_idx
  ON dr.users (staff_id)
  WHERE staff_id IS NOT NULL;

CREATE FUNCTION dr.validate_user_staff_link()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, dr
AS $staff_link$
DECLARE
  linked_staff_status TEXT;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.staff_id IS DISTINCT FROM OLD.staff_id THEN
      RAISE EXCEPTION 'A user account staff link is immutable.'
        USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;

  -- The first Manager is provisioned by the isolated bootstrap identity.
  IF NEW.is_manager THEN
    RETURN NEW;
  END IF;

  IF NEW.staff_id IS NULL THEN
    RAISE EXCEPTION 'Every ordinary login account must link to a staff member.'
      USING ERRCODE = '23514';
  END IF;

  SELECT status INTO linked_staff_status
  FROM dr.staff_members
  WHERE id = NEW.staff_id;

  IF linked_staff_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'An ordinary account must link to an active staff member.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$staff_link$;

CREATE TRIGGER users_require_active_staff_link
BEFORE INSERT OR UPDATE OF staff_id ON dr.users
FOR EACH ROW EXECUTE FUNCTION dr.validate_user_staff_link();

CREATE FUNCTION dr.prevent_staff_deactivation_with_active_account()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, dr
AS $staff_status$
BEGIN
  IF OLD.status = 'active' AND NEW.status <> 'active'
    AND EXISTS (
      SELECT 1 FROM dr.users
      WHERE staff_id = OLD.id AND is_active = TRUE
    ) THEN
    RAISE EXCEPTION 'Deactivate the linked login account before deactivating this staff member.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$staff_status$;

CREATE TRIGGER staff_status_requires_account_deactivation
BEFORE UPDATE OF status ON dr.staff_members
FOR EACH ROW EXECUTE FUNCTION dr.prevent_staff_deactivation_with_active_account();

REVOKE ALL ON FUNCTION dr.validate_user_staff_link() FROM PUBLIC;
REVOKE ALL ON FUNCTION dr.prevent_staff_deactivation_with_active_account() FROM PUBLIC;

GRANT SELECT (staff_id, role_label) ON TABLE dr.users TO dr_host_runtime;
GRANT INSERT (user_id, username, username_normalized, display_name, password_hash, staff_id, role_label)
  ON TABLE dr.users TO dr_host_runtime;
GRANT UPDATE (is_active, auth_version, updated_at, role_label)
  ON TABLE dr.users TO dr_host_runtime;
