-- Staff compensation terms and immutable payroll statement snapshots.
INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES
 ('staff.directory.view', 'مشاهده فهرست کارکنان — View staff directory.', TRUE, 'v0.8'),
 ('staff.directory.manage', 'مدیریت اطلاعات پایه کارکنان — Manage staff directory.', TRUE, 'v0.8'),
 ('staff.shift.manage', 'ثبت و اصلاح شیفت و حضور کارکنان — Manage staff shifts and attendance.', TRUE, 'v0.8'),
 ('payroll.compensation.manage', 'مدیریت قرارداد و نرخ پرداخت کارکنان — Manage compensation terms.', TRUE, 'v0.8'),
 ('payroll.adjustment.manage', 'ثبت اصلاحات و کسورات حقوق — Manage payroll adjustments.', TRUE, 'v0.8'),
 ('payroll.period.manage', 'محاسبه و صدور دوره حقوق — Calculate and issue payroll periods.', TRUE, 'v0.8'),
 ('payroll.statement.view', 'مشاهده فیش حقوقی — View issued payroll statements.', TRUE, 'v0.8'),
 ('payroll.payment.record', 'ثبت پرداخت حقوق — Record payroll payments.', TRUE, 'v0.8')
ON CONFLICT (permission_id) DO NOTHING;

CREATE TABLE dr.staff_compensation_terms (
  id UUID PRIMARY KEY,
  staff_id UUID NOT NULL REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  effective_from_jalali dr.jalali_date NOT NULL,
  effective_to_jalali dr.jalali_date,
  compensation_model TEXT NOT NULL CHECK (compensation_model IN ('monthly','hourly','per_shift','fixed_plus_commission')),
  base_amount_rial BIGINT NOT NULL CHECK (base_amount_rial >= 0),
  hourly_amount_rial BIGINT NOT NULL DEFAULT 0 CHECK (hourly_amount_rial >= 0),
  per_shift_amount_rial BIGINT NOT NULL DEFAULT 0 CHECK (per_shift_amount_rial >= 0),
  overtime_multiplier NUMERIC(6,3) NOT NULL DEFAULT 1.400 CHECK (overtime_multiplier BETWEEN 1 AND 5),
  currency_code TEXT NOT NULL DEFAULT 'IRR' CHECK (currency_code = 'IRR'),
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  created_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  creator_label_snapshot TEXT NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (effective_to_jalali IS NULL OR effective_to_jalali >= effective_from_jalali),
  CHECK ((compensation_model <> 'hourly') OR hourly_amount_rial > 0),
  CHECK ((compensation_model <> 'per_shift') OR per_shift_amount_rial > 0)
);
CREATE INDEX staff_compensation_terms_lookup_idx
  ON dr.staff_compensation_terms (staff_id, effective_from_jalali DESC);

CREATE TABLE dr.staff_shifts (
  id UUID PRIMARY KEY,
  staff_id UUID NOT NULL REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  staff_name_snapshot TEXT NOT NULL,
  work_date_jalali dr.jalali_date NOT NULL,
  work_date_gregorian DATE NOT NULL,
  start_time_local TIME NOT NULL,
  end_time_local TIME NOT NULL,
  attendance_state TEXT NOT NULL CHECK (attendance_state IN ('present','absent','late','leave','holiday')),
  overtime_minutes INTEGER NOT NULL DEFAULT 0 CHECK (overtime_minutes BETWEEN 0 AND 1440),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  created_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  creator_label_snapshot TEXT NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('pending','approved','rejected')),
  CHECK (end_time_local <> start_time_local)
);
CREATE INDEX staff_shifts_staff_date_idx ON dr.staff_shifts (staff_id, work_date_gregorian DESC, id);
CREATE INDEX staff_shifts_date_idx ON dr.staff_shifts (work_date_gregorian, status);

CREATE TABLE dr.shift_doctor_assignments (
  shift_id UUID NOT NULL REFERENCES dr.staff_shifts(id) ON DELETE RESTRICT,
  doctor_staff_id UUID NOT NULL REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  assignment_order INTEGER NOT NULL CHECK (assignment_order > 0),
  doctor_name_snapshot TEXT NOT NULL,
  PRIMARY KEY (shift_id, doctor_staff_id),
  UNIQUE (shift_id, assignment_order)
);

CREATE TABLE dr.payroll_adjustments (
  id UUID PRIMARY KEY,
  staff_id UUID NOT NULL REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  payroll_period_key TEXT NOT NULL CHECK (payroll_period_key ~ '^[0-9]{4}-[0-9]{2}$'),
  direction TEXT NOT NULL CHECK (direction IN ('addition','deduction')),
  amount_rial BIGINT NOT NULL CHECK (amount_rial > 0),
  category_code TEXT NOT NULL CHECK (length(btrim(category_code)) BETWEEN 2 AND 80),
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 1000),
  source_receipt_discount_id UUID,
  source_payment_id UUID,
  created_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  creator_label_snapshot TEXT NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  source_adjustment_id TEXT
);
CREATE INDEX payroll_adjustments_staff_period_idx ON dr.payroll_adjustments (staff_id, payroll_period_key);

CREATE TABLE dr.payroll_periods (
  id UUID PRIMARY KEY,
  period_key TEXT NOT NULL UNIQUE CHECK (period_key ~ '^[0-9]{4}-[0-9]{2}$'),
  start_date_jalali dr.jalali_date NOT NULL,
  end_date_jalali dr.jalali_date NOT NULL,
  start_date_gregorian DATE NOT NULL,
  end_date_gregorian DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','closed')),
  created_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  creator_label_snapshot TEXT NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  issued_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  issued_at_utc TIMESTAMPTZ,
  CHECK (end_date_gregorian >= start_date_gregorian),
  CHECK ((status = 'draft' AND issued_at_utc IS NULL AND issued_by_user_id IS NULL)
    OR (status IN ('issued','closed') AND issued_at_utc IS NOT NULL AND issued_by_user_id IS NOT NULL))
);
CREATE INDEX payroll_period_status_idx ON dr.payroll_periods (status, start_date_gregorian DESC);

CREATE TABLE dr.payroll_statements (
  id UUID PRIMARY KEY,
  payroll_period_id UUID NOT NULL REFERENCES dr.payroll_periods(id) ON DELETE RESTRICT,
  staff_id UUID NOT NULL REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  staff_name_snapshot TEXT NOT NULL,
  staff_position_snapshot TEXT NOT NULL,
  period_key TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  compensation_snapshot JSONB NOT NULL CHECK (jsonb_typeof(compensation_snapshot) = 'object'),
  attendance_snapshot JSONB NOT NULL CHECK (jsonb_typeof(attendance_snapshot) = 'object'),
  lines_snapshot JSONB NOT NULL CHECK (jsonb_typeof(lines_snapshot) = 'array'),
  gross_amount_rial BIGINT NOT NULL CHECK (gross_amount_rial >= 0),
  deduction_amount_rial BIGINT NOT NULL CHECK (deduction_amount_rial >= 0),
  net_amount_rial BIGINT NOT NULL CHECK (net_amount_rial >= 0),
  paid_amount_rial BIGINT NOT NULL DEFAULT 0 CHECK (paid_amount_rial >= 0),
  payable_amount_rial BIGINT NOT NULL CHECK (payable_amount_rial >= 0),
  issued_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  issued_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (payroll_period_id, staff_id, revision),
  CHECK (gross_amount_rial + (SELECT 0) >= deduction_amount_rial),
  CHECK (net_amount_rial = gross_amount_rial - deduction_amount_rial),
  CHECK (paid_amount_rial + payable_amount_rial = net_amount_rial)
);
CREATE INDEX payroll_statements_staff_period_idx
  ON dr.payroll_statements (staff_id, period_key DESC, revision DESC);

CREATE TABLE dr.employee_payroll_payments (
  id UUID PRIMARY KEY,
  statement_id UUID NOT NULL REFERENCES dr.payroll_statements(id) ON DELETE RESTRICT,
  staff_id UUID NOT NULL REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  staff_name_snapshot TEXT NOT NULL,
  period_key TEXT NOT NULL,
  amount_rial BIGINT NOT NULL CHECK (amount_rial > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash','card','transfer','other')),
  tracking_reference TEXT CHECK (tracking_reference IS NULL OR length(btrim(tracking_reference)) BETWEEN 1 AND 120),
  payment_date_jalali dr.jalali_date NOT NULL,
  payment_date_gregorian DATE NOT NULL,
  paid_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  paid_by_label_snapshot TEXT NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX employee_payroll_payments_statement_idx ON dr.employee_payroll_payments (statement_id, payment_date_gregorian);

CREATE FUNCTION dr.prevent_payroll_history_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'PAYROLL_HISTORY_IS_APPEND_ONLY' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER payroll_adjustments_append_only
  BEFORE UPDATE OR DELETE ON dr.payroll_adjustments
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_payroll_history_mutation();
CREATE TRIGGER payroll_statements_append_only
  BEFORE UPDATE OR DELETE ON dr.payroll_statements
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_payroll_history_mutation();
CREATE TRIGGER payroll_payments_append_only
  BEFORE UPDATE OR DELETE ON dr.employee_payroll_payments
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_payroll_history_mutation();
CREATE TRIGGER staff_shifts_append_only
  BEFORE UPDATE OR DELETE ON dr.staff_shifts
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_payroll_history_mutation();
CREATE TRIGGER shift_doctor_assignments_append_only
  BEFORE UPDATE OR DELETE ON dr.shift_doctor_assignments
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_payroll_history_mutation();

REVOKE ALL PRIVILEGES ON TABLE dr.staff_compensation_terms, dr.staff_shifts, dr.shift_doctor_assignments,
  dr.payroll_adjustments, dr.payroll_periods, dr.payroll_statements, dr.employee_payroll_payments
  FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.staff_compensation_terms, dr.staff_shifts, dr.shift_doctor_assignments,
  dr.payroll_adjustments, dr.payroll_periods, dr.payroll_statements, dr.employee_payroll_payments
  TO dr_host_runtime;
GRANT INSERT ON TABLE dr.staff_compensation_terms, dr.staff_shifts, dr.shift_doctor_assignments,
  dr.payroll_adjustments, dr.payroll_statements, dr.employee_payroll_payments TO dr_host_runtime;
GRANT INSERT, UPDATE (status, issued_by_user_id, issued_at_utc) ON TABLE dr.payroll_periods TO dr_host_runtime;
