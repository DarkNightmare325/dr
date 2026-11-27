-- Patient files are permanent records: restore legacy archived rows and prohibit soft/hard deletion.
UPDATE dr.patients SET is_active = TRUE WHERE is_active = FALSE;
REVOKE UPDATE (is_active, updated_at_utc) ON TABLE dr.patients FROM dr_host_runtime;
CREATE OR REPLACE FUNCTION dr.prevent_patient_deactivation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.is_active IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Patient files cannot be deactivated or deleted.' USING ERRCODE = '23514', CONSTRAINT = 'patients_must_remain_active';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS patients_prevent_deactivation ON dr.patients;
CREATE TRIGGER patients_prevent_deactivation BEFORE INSERT OR UPDATE OF is_active ON dr.patients
FOR EACH ROW EXECUTE FUNCTION dr.prevent_patient_deactivation();
CREATE OR REPLACE FUNCTION dr.prevent_patient_hard_delete()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Patient files cannot be physically deleted.' USING ERRCODE = '23514', CONSTRAINT = 'patients_cannot_be_deleted';
END;
$$;
DROP TRIGGER IF EXISTS patients_prevent_hard_delete ON dr.patients;
CREATE TRIGGER patients_prevent_hard_delete BEFORE DELETE ON dr.patients
FOR EACH ROW EXECUTE FUNCTION dr.prevent_patient_hard_delete();
REVOKE ALL ON FUNCTION dr.prevent_patient_deactivation() FROM PUBLIC;
REVOKE ALL ON FUNCTION dr.prevent_patient_hard_delete() FROM PUBLIC;
