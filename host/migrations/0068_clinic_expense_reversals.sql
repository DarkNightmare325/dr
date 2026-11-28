-- Manager-only, append-only partial reversals for clinic operating expenses.
INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES ('expense.reverse', 'برگشت جزئی یا کامل هزینه با ثبت دلیل — Record a reasoned partial or full expense reversal.', FALSE, 'v1.0')
ON CONFLICT (permission_id) DO UPDATE SET assignable = FALSE;

CREATE TABLE dr.expense_reversals (
  id UUID PRIMARY KEY,
  expense_id UUID NOT NULL REFERENCES dr.expenses(id) ON DELETE RESTRICT,
  reversal_date_jalali dr.jalali_date NOT NULL,
  reversal_date_gregorian DATE NOT NULL,
  amount_rial BIGINT NOT NULL CHECK (amount_rial > 0),
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  created_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  creator_label_snapshot TEXT NOT NULL CHECK (length(btrim(creator_label_snapshot)) BETWEEN 1 AND 160),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX expense_reversals_expense_date_idx
  ON dr.expense_reversals (expense_id, reversal_date_gregorian, id);
CREATE INDEX expense_reversals_business_date_idx
  ON dr.expense_reversals (reversal_date_jalali, id);

CREATE FUNCTION dr.validate_expense_reversal()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  original_amount BIGINT;
  original_date DATE;
  already_reversed NUMERIC;
  active_manager BOOLEAN;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('expense-reversal:' || NEW.expense_id::text, 0));
  SELECT amount_rial, expense_date_gregorian INTO original_amount, original_date
    FROM dr.expenses WHERE id = NEW.expense_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense to reverse does not exist.' USING ERRCODE = '23503';
  END IF;
  SELECT (is_active AND is_manager) INTO active_manager
    FROM dr.users WHERE user_id = NEW.created_by_user_id;
  IF COALESCE(active_manager, FALSE) IS NOT TRUE THEN
    RAISE EXCEPTION 'Only an active Manager may reverse an expense.' USING ERRCODE = '42501';
  END IF;
  IF NEW.reversal_date_gregorian < original_date THEN
    RAISE EXCEPTION 'Expense reversal date cannot precede the original expense.' USING ERRCODE = '23514';
  END IF;
  SELECT COALESCE(SUM(amount_rial), 0) INTO already_reversed
    FROM dr.expense_reversals WHERE expense_id = NEW.expense_id;
  IF already_reversed + NEW.amount_rial > original_amount THEN
    RAISE EXCEPTION 'Expense reversals cannot exceed the original amount.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION dr.validate_expense_reversal() FROM PUBLIC;
CREATE TRIGGER expense_reversals_validate_before_insert
  BEFORE INSERT ON dr.expense_reversals
  FOR EACH ROW EXECUTE FUNCTION dr.validate_expense_reversal();

CREATE FUNCTION dr.prevent_expense_reversal_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Expense reversal entries are append-only.' USING ERRCODE = '55000';
END;
$$;
REVOKE ALL ON FUNCTION dr.prevent_expense_reversal_mutation() FROM PUBLIC;
CREATE TRIGGER expense_reversals_append_only
  BEFORE UPDATE OR DELETE ON dr.expense_reversals
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_expense_reversal_mutation();

REVOKE ALL PRIVILEGES ON TABLE dr.expense_reversals FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.expense_reversals TO dr_host_runtime;
GRANT INSERT (
  id, expense_id, reversal_date_jalali, reversal_date_gregorian, amount_rial,
  reason, created_by_user_id, creator_label_snapshot
) ON TABLE dr.expense_reversals TO dr_host_runtime;
GRANT USAGE ON TYPE dr.jalali_date TO dr_host_runtime;
