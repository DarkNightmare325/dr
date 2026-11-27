-- Append-only clinic finance ledger. All monetary values are integer IRR.
INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES
 ('finance.treatment.post', 'ثبت بدهی درمان و سهم بیمه بر پایه تعرفه ثبت‌شده — Post immutable treatment receivables.', TRUE, 'v0.5'),
 ('finance.patient_payment.record', 'ثبت پرداخت بیمار و اعتبار پیش‌پرداخت — Record patient payments and unapplied credit.', TRUE, 'v0.5'),
 ('finance.patient_ledger.view', 'مشاهده گردش حساب بیمار — View patient financial ledger and outstanding balance.', TRUE, 'v0.5')
ON CONFLICT (permission_id) DO NOTHING;

CREATE TABLE dr.finance_ledger_entries (
  id UUID PRIMARY KEY,
  patient_id UUID NOT NULL REFERENCES dr.patients(id) ON DELETE RESTRICT,
  account_type TEXT NOT NULL CHECK (account_type IN ('patient_receivable','insurer_receivable')),
  entry_type TEXT NOT NULL CHECK (entry_type IN ('treatment_charge','patient_payment')),
  direction TEXT NOT NULL CHECK (direction IN ('debit','credit')),
  amount_rial BIGINT NOT NULL CHECK (amount_rial > 0),
  treatment_id UUID REFERENCES dr.treatment_events(id) ON DELETE RESTRICT,
  source_key TEXT NOT NULL CHECK (length(btrim(source_key)) BETWEEN 1 AND 160),
  description_snapshot TEXT NOT NULL CHECK (length(btrim(description_snapshot)) BETWEEN 1 AND 300),
  created_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (
    (entry_type = 'treatment_charge' AND direction = 'debit' AND treatment_id IS NOT NULL)
    OR (entry_type = 'patient_payment' AND direction = 'credit' AND account_type = 'patient_receivable' AND treatment_id IS NULL)
  ),
  UNIQUE (account_type, source_key)
);
CREATE INDEX finance_ledger_patient_created_idx ON dr.finance_ledger_entries (patient_id, created_at_utc DESC, id);
CREATE INDEX finance_ledger_treatment_idx ON dr.finance_ledger_entries (treatment_id) WHERE treatment_id IS NOT NULL;

CREATE TABLE dr.finance_payment_allocations (
  id UUID PRIMARY KEY,
  payment_entry_id UUID NOT NULL REFERENCES dr.finance_ledger_entries(id) ON DELETE RESTRICT,
  charge_entry_id UUID NOT NULL REFERENCES dr.finance_ledger_entries(id) ON DELETE RESTRICT,
  amount_rial BIGINT NOT NULL CHECK (amount_rial > 0),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (payment_entry_id, charge_entry_id),
  CHECK (payment_entry_id <> charge_entry_id)
);
CREATE INDEX finance_allocations_charge_idx ON dr.finance_payment_allocations (charge_entry_id);

CREATE FUNCTION dr.validate_finance_payment_allocation() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  payment_row dr.finance_ledger_entries%ROWTYPE;
  charge_row dr.finance_ledger_entries%ROWTYPE;
  payment_allocated BIGINT;
  charge_allocated BIGINT;
BEGIN
  SELECT * INTO payment_row FROM dr.finance_ledger_entries WHERE id = NEW.payment_entry_id FOR UPDATE;
  SELECT * INTO charge_row FROM dr.finance_ledger_entries WHERE id = NEW.charge_entry_id FOR UPDATE;
  IF payment_row.id IS NULL OR charge_row.id IS NULL
    OR payment_row.entry_type <> 'patient_payment' OR payment_row.direction <> 'credit'
    OR payment_row.account_type <> 'patient_receivable'
    OR charge_row.entry_type <> 'treatment_charge' OR charge_row.direction <> 'debit'
    OR charge_row.account_type <> 'patient_receivable'
    OR payment_row.patient_id <> charge_row.patient_id THEN
    RAISE EXCEPTION 'INVALID_FINANCE_ALLOCATION' USING ERRCODE = '23514';
  END IF;
  SELECT COALESCE(sum(amount_rial), 0) INTO payment_allocated
    FROM dr.finance_payment_allocations WHERE payment_entry_id = NEW.payment_entry_id;
  SELECT COALESCE(sum(amount_rial), 0) INTO charge_allocated
    FROM dr.finance_payment_allocations WHERE charge_entry_id = NEW.charge_entry_id;
  IF payment_allocated + NEW.amount_rial > payment_row.amount_rial
    OR charge_allocated + NEW.amount_rial > charge_row.amount_rial THEN
    RAISE EXCEPTION 'FINANCE_ALLOCATION_EXCEEDS_BALANCE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER finance_payment_allocation_validate
  BEFORE INSERT ON dr.finance_payment_allocations
  FOR EACH ROW EXECUTE FUNCTION dr.validate_finance_payment_allocation();

REVOKE ALL PRIVILEGES ON TABLE dr.finance_ledger_entries, dr.finance_payment_allocations FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.finance_ledger_entries, dr.finance_payment_allocations TO dr_host_runtime;
GRANT INSERT (id, patient_id, account_type, entry_type, direction, amount_rial, treatment_id, source_key, description_snapshot, created_by_user_id, created_at_utc)
  ON TABLE dr.finance_ledger_entries TO dr_host_runtime;
GRANT INSERT (id, payment_entry_id, charge_entry_id, amount_rial, created_at_utc)
  ON TABLE dr.finance_payment_allocations TO dr_host_runtime;
