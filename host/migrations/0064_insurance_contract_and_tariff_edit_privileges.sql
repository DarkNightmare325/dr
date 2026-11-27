-- Contract term versions are an append-only snapshot history.
CREATE FUNCTION dr.prevent_insurance_contract_term_version_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Insurance contract term versions are append-only.'
    USING ERRCODE = '55000';
END;
$$;
REVOKE ALL ON FUNCTION dr.prevent_insurance_contract_term_version_mutation() FROM PUBLIC;
CREATE TRIGGER insurance_contract_term_versions_append_only
  BEFORE UPDATE OR DELETE ON dr.insurance_contract_term_versions
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_insurance_contract_term_version_mutation();

-- The Host can update only explicitly reviewed contract fields. It cannot change insurer identity,
-- creator identity or original creation time.
GRANT UPDATE (
  contract_number,
  effective_from_jalali,
  expiry_date_jalali,
  effective_from_gregorian,
  expiry_date_gregorian,
  status,
  notes,
  updated_at_utc
) ON TABLE dr.insurance_contracts TO dr_host_runtime;


CREATE FUNCTION dr.validate_draft_tariff_line_edit()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  version_status TEXT;
BEGIN
  IF NEW.tariff_version_id <> OLD.tariff_version_id THEN
    RAISE EXCEPTION 'A tariff line cannot be moved between versions.'
      USING ERRCODE = '55000';
  END IF;
  SELECT status INTO version_status
    FROM dr.tariff_versions
    WHERE id = OLD.tariff_version_id
    FOR UPDATE;
  IF version_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Only a draft tariff version can be edited.'
      USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM dr.treatment_events WHERE tariff_line_id = OLD.id) THEN
    RAISE EXCEPTION 'A tariff line used by a treatment is immutable.'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION dr.validate_draft_tariff_line_edit() FROM PUBLIC;
CREATE TRIGGER tariff_lines_edit_only_unused_draft
  BEFORE UPDATE ON dr.tariff_lines
  FOR EACH ROW EXECUTE FUNCTION dr.validate_draft_tariff_line_edit();

-- Tariff rows are editable only while their parent version is draft and before use by a treatment.
-- The handler enforces these state transitions; SQL privileges only expose the business columns.
GRANT UPDATE (
  tariff_type,
  service_code,
  service_name,
  free_price_rial,
  contract_price_rial,
  insurer_share_rial,
  insurer_share_percent,
  patient_share_rial,
  patient_share_percent,
  line_metadata,
  updated_at_utc
) ON TABLE dr.tariff_lines TO dr_host_runtime;
