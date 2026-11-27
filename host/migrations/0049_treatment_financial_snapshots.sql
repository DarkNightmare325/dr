-- Immutable treatment-level financial inputs for reproducible doctor commission.
CREATE TABLE dr.treatment_financial_snapshots (
  id UUID PRIMARY KEY,
  treatment_id UUID NOT NULL UNIQUE REFERENCES dr.treatment_events(id) ON DELETE RESTRICT,
  gross_amount_rial BIGINT NOT NULL CHECK (gross_amount_rial >= 0),
  patient_share_before_discount_rial BIGINT NOT NULL CHECK (patient_share_before_discount_rial >= 0),
  patient_share_after_discount_rial BIGINT NOT NULL CHECK (patient_share_after_discount_rial >= 0),
  insurer_share_rial BIGINT NOT NULL CHECK (insurer_share_rial >= 0),
  treatment_discount_rial BIGINT NOT NULL CHECK (treatment_discount_rial >= 0),
  is_full_discount BOOLEAN NOT NULL DEFAULT FALSE,
  discount_category TEXT CHECK (discount_category IS NULL OR length(btrim(discount_category)) BETWEEN 1 AND 80),
  discount_reason TEXT CHECK (discount_reason IS NULL OR length(btrim(discount_reason)) BETWEEN 1 AND 500),
  currency_code TEXT NOT NULL DEFAULT 'IRR' CHECK (currency_code = 'IRR'),
  created_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (patient_share_before_discount_rial + insurer_share_rial = gross_amount_rial),
  CHECK (patient_share_before_discount_rial - treatment_discount_rial = patient_share_after_discount_rial),
  CHECK (is_full_discount = (patient_share_after_discount_rial = 0 AND insurer_share_rial = 0 AND treatment_discount_rial = gross_amount_rial))
);
CREATE INDEX treatment_financial_snapshot_created_idx
  ON dr.treatment_financial_snapshots (created_at_utc, treatment_id);
CREATE FUNCTION dr.prevent_treatment_financial_snapshot_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'TREATMENT_FINANCIAL_SNAPSHOT_IS_APPEND_ONLY' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER treatment_financial_snapshot_append_only
  BEFORE UPDATE OR DELETE ON dr.treatment_financial_snapshots
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_treatment_financial_snapshot_mutation();
REVOKE ALL PRIVILEGES ON TABLE dr.treatment_financial_snapshots FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.treatment_financial_snapshots TO dr_host_runtime;
GRANT INSERT (
  id, treatment_id, gross_amount_rial, patient_share_before_discount_rial,
  patient_share_after_discount_rial, insurer_share_rial, treatment_discount_rial,
  is_full_discount, discount_category, discount_reason, currency_code,
  created_by_user_id, created_at_utc
) ON TABLE dr.treatment_financial_snapshots TO dr_host_runtime;
