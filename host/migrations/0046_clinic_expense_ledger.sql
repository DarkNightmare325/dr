-- Clinic operating expenses: append-only, exact Rial values and explicit Jalali business dates.
INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES
 ('finance.expense.record', 'ثبت هزینه‌های جاری کلینیک — Record clinic operating expenses.', TRUE, 'v0.9'),
 ('finance.expense.view', 'مشاهده دفتر هزینه‌های کلینیک — View clinic expense ledger.', TRUE, 'v0.9')
ON CONFLICT (permission_id) DO NOTHING;

CREATE TABLE dr.clinic_expenses (
  id UUID PRIMARY KEY,
  expense_date_jalali dr.jalali_date NOT NULL,
  expense_date_gregorian DATE NOT NULL,
  category_label TEXT NOT NULL CHECK (length(btrim(category_label)) BETWEEN 2 AND 100),
  payee_label TEXT CHECK (payee_label IS NULL OR length(btrim(payee_label)) BETWEEN 1 AND 160),
  description TEXT NOT NULL CHECK (length(btrim(description)) BETWEEN 2 AND 500),
  amount_rial BIGINT NOT NULL CHECK (amount_rial > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash','card','transfer','other')),
  payment_reference TEXT CHECK (payment_reference IS NULL OR length(btrim(payment_reference)) BETWEEN 1 AND 120),
  created_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  creator_label_snapshot TEXT NOT NULL CHECK (length(btrim(creator_label_snapshot)) BETWEEN 1 AND 160),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX clinic_expenses_date_idx ON dr.clinic_expenses (expense_date_gregorian DESC, id DESC);
CREATE INDEX clinic_expenses_category_date_idx ON dr.clinic_expenses (category_label, expense_date_gregorian DESC, id DESC);
CREATE UNIQUE INDEX clinic_expenses_payment_reference_unique_idx
  ON dr.clinic_expenses (payment_reference) WHERE payment_reference IS NOT NULL;

CREATE FUNCTION dr.prevent_clinic_expense_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Clinic expense entries are append-only.' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER clinic_expenses_append_only
  BEFORE UPDATE OR DELETE ON dr.clinic_expenses
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_clinic_expense_mutation();

REVOKE ALL PRIVILEGES ON TABLE dr.clinic_expenses FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.clinic_expenses TO dr_host_runtime;
GRANT INSERT (id, expense_date_jalali, expense_date_gregorian, category_label, payee_label, description, amount_rial, payment_method, payment_reference, created_by_user_id, creator_label_snapshot, created_at_utc)
  ON TABLE dr.clinic_expenses TO dr_host_runtime;
