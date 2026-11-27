-- Doctor commission rules, accruals and settlement allocations are immutable financial history.
INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES
 ('payroll.doctor.commission.manage', 'مدیریت نرخ و کارکرد پورسانت پزشکان — Manage doctor commission rates and accruals.', TRUE, 'v0.8'),
 ('payroll.doctor.commission.pay', 'ثبت پرداخت پورسانت پزشک — Record doctor commission settlements.', TRUE, 'v0.8')
ON CONFLICT (permission_id) DO NOTHING;

CREATE TABLE dr.doctor_commission_rate_history (
  id UUID PRIMARY KEY,
  doctor_staff_id UUID NOT NULL REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  effective_from_jalali dr.jalali_date NOT NULL,
  effective_to_jalali dr.jalali_date,
  free_rate NUMERIC(5,2) NOT NULL CHECK (free_rate BETWEEN 0 AND 100),
  franchise_rate NUMERIC(5,2) NOT NULL CHECK (franchise_rate BETWEEN 0 AND 100),
  insurance_rate NUMERIC(5,2) NOT NULL CHECK (insurance_rate BETWEEN 0 AND 100),
  insurance_basis TEXT NOT NULL CHECK (insurance_basis IN ('performed_value','patient_received','insurer_received')),
  free_payout_cadence TEXT NOT NULL CHECK (free_payout_cadence IN ('monthly','quarterly','manual')),
  franchise_payout_cadence TEXT NOT NULL CHECK (franchise_payout_cadence IN ('monthly','quarterly','manual')),
  insurance_payout_cadence TEXT NOT NULL CHECK (insurance_payout_cadence IN ('monthly','quarterly','manual')),
  actor_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  actor_label_snapshot TEXT NOT NULL,
  source_version TEXT NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (effective_to_jalali IS NULL OR effective_to_jalali >= effective_from_jalali)
);
CREATE INDEX doctor_commission_rate_effective_idx
  ON dr.doctor_commission_rate_history (doctor_staff_id, effective_from_jalali DESC);

CREATE TABLE dr.doctor_commission_accruals (
  id UUID PRIMARY KEY,
  doctor_staff_id UUID NOT NULL REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  bucket_code TEXT NOT NULL CHECK (bucket_code IN ('free','franchise','insurance')),
  period_key TEXT NOT NULL CHECK (period_key ~ '^[0-9]{4}-[0-9]{2}$'),
  basis_amount_rial BIGINT NOT NULL CHECK (basis_amount_rial >= 0),
  applied_rate NUMERIC(5,2) NOT NULL CHECK (applied_rate BETWEEN 0 AND 100),
  calculated_amount_rial BIGINT NOT NULL CHECK (calculated_amount_rial >= 0),
  source_version TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('accrued','partially_paid','paid','reversed')),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (doctor_staff_id, bucket_code, period_key, source_version)
);
CREATE INDEX doctor_commission_accrual_period_idx
  ON dr.doctor_commission_accruals (doctor_staff_id, period_key, bucket_code);

CREATE TABLE dr.doctor_commission_payments (
  id UUID PRIMARY KEY,
  doctor_staff_id UUID NOT NULL REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  doctor_name_snapshot TEXT NOT NULL,
  payment_model TEXT NOT NULL CHECK (payment_model IN ('legacy_single_rate','bucket_allocated')),
  payment_date_jalali dr.jalali_date NOT NULL,
  payment_date_gregorian DATE NOT NULL,
  period_key TEXT NOT NULL CHECK (period_key ~ '^[0-9]{4}-[0-9]{2}$'),
  amount_rial BIGINT NOT NULL CHECK (amount_rial > 0),
  method_code TEXT NOT NULL CHECK (method_code IN ('cash','card','transfer','other')),
  reference TEXT CHECK (reference IS NULL OR length(btrim(reference)) BETWEEN 1 AND 120),
  paid_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  paid_by_label_snapshot TEXT NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX doctor_commission_payments_doctor_period_idx
  ON dr.doctor_commission_payments (doctor_staff_id, period_key, payment_date_gregorian);

CREATE TABLE dr.doctor_commission_payment_allocations (
  id UUID PRIMARY KEY,
  payment_id UUID NOT NULL REFERENCES dr.doctor_commission_payments(id) ON DELETE RESTRICT,
  accrual_id UUID REFERENCES dr.doctor_commission_accruals(id) ON DELETE RESTRICT,
  bucket_code TEXT NOT NULL CHECK (bucket_code IN ('free','franchise','insurance')),
  allocated_amount_rial BIGINT NOT NULL CHECK (allocated_amount_rial > 0),
  reverses_allocation_id UUID REFERENCES dr.doctor_commission_payment_allocations(id) ON DELETE RESTRICT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (accrual_id IS NOT NULL OR reverses_allocation_id IS NOT NULL)
);
CREATE INDEX doctor_commission_allocations_accrual_idx
  ON dr.doctor_commission_payment_allocations (accrual_id);

CREATE FUNCTION dr.prevent_commission_history_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'COMMISSION_HISTORY_IS_APPEND_ONLY' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER doctor_commission_rate_append_only
  BEFORE UPDATE OR DELETE ON dr.doctor_commission_rate_history
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_commission_history_mutation();
CREATE TRIGGER doctor_commission_accrual_append_only
  BEFORE UPDATE OR DELETE ON dr.doctor_commission_accruals
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_commission_history_mutation();
CREATE TRIGGER doctor_commission_payments_append_only
  BEFORE UPDATE OR DELETE ON dr.doctor_commission_payments
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_commission_history_mutation();
CREATE TRIGGER doctor_commission_allocations_append_only
  BEFORE UPDATE OR DELETE ON dr.doctor_commission_payment_allocations
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_commission_history_mutation();

REVOKE ALL PRIVILEGES ON TABLE dr.doctor_commission_rate_history, dr.doctor_commission_accruals,
  dr.doctor_commission_payments, dr.doctor_commission_payment_allocations FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.doctor_commission_rate_history, dr.doctor_commission_accruals,
  dr.doctor_commission_payments, dr.doctor_commission_payment_allocations TO dr_host_runtime;
GRANT INSERT ON TABLE dr.doctor_commission_rate_history, dr.doctor_commission_accruals,
  dr.doctor_commission_payments, dr.doctor_commission_payment_allocations TO dr_host_runtime;
