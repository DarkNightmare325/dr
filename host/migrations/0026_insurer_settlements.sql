-- Insurer remittances are independent of patient payments and allocate only to that insurer's receivables.
INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES ('finance.insurer_payment.record', 'ثبت تسویه دریافتی از بیمه و تخصیص به مطالبات — Record insurer remittance.', TRUE, 'v0.5')
ON CONFLICT (permission_id) DO NOTHING;

CREATE TABLE dr.insurer_settlements (
  id UUID PRIMARY KEY,
  insurer_id UUID NOT NULL REFERENCES dr.insurers(id) ON DELETE RESTRICT,
  amount_rial BIGINT NOT NULL CHECK (amount_rial > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash','card','transfer','other')),
  payment_reference TEXT CHECK (payment_reference IS NULL OR length(btrim(payment_reference)) BETWEEN 1 AND 120),
  description TEXT NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 300),
  created_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX insurer_settlement_reference_unique_idx
  ON dr.insurer_settlements (insurer_id, payment_reference)
  WHERE payment_reference IS NOT NULL;

CREATE TABLE dr.insurer_settlement_allocations (
  id UUID PRIMARY KEY,
  settlement_id UUID NOT NULL REFERENCES dr.insurer_settlements(id) ON DELETE RESTRICT,
  receivable_entry_id UUID NOT NULL REFERENCES dr.finance_ledger_entries(id) ON DELETE RESTRICT,
  amount_rial BIGINT NOT NULL CHECK (amount_rial > 0),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (settlement_id, receivable_entry_id)
);
CREATE INDEX insurer_settlement_allocations_receivable_idx
  ON dr.insurer_settlement_allocations (receivable_entry_id);

CREATE FUNCTION dr.validate_insurer_settlement_allocation() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  settlement_row dr.insurer_settlements%ROWTYPE;
  receivable_row dr.finance_ledger_entries%ROWTYPE;
  receivable_insurer UUID;
  settlement_allocated BIGINT;
  receivable_allocated BIGINT;
BEGIN
  SELECT * INTO settlement_row FROM dr.insurer_settlements WHERE id = NEW.settlement_id FOR UPDATE;
  SELECT * INTO receivable_row FROM dr.finance_ledger_entries WHERE id = NEW.receivable_entry_id FOR UPDATE;
  SELECT t.insurer_id INTO receivable_insurer
    FROM dr.treatment_events t WHERE t.id = receivable_row.treatment_id;
  IF settlement_row.id IS NULL OR receivable_row.id IS NULL
    OR receivable_row.account_type <> 'insurer_receivable'
    OR receivable_row.entry_type <> 'treatment_charge'
    OR receivable_row.direction <> 'debit'
    OR receivable_insurer IS DISTINCT FROM settlement_row.insurer_id THEN
    RAISE EXCEPTION 'INVALID_INSURER_SETTLEMENT_ALLOCATION' USING ERRCODE = '23514';
  END IF;
  SELECT COALESCE(sum(amount_rial), 0) INTO settlement_allocated
    FROM dr.insurer_settlement_allocations WHERE settlement_id = NEW.settlement_id;
  SELECT COALESCE(sum(amount_rial), 0) INTO receivable_allocated
    FROM dr.insurer_settlement_allocations WHERE receivable_entry_id = NEW.receivable_entry_id;
  IF settlement_allocated + NEW.amount_rial > settlement_row.amount_rial
    OR receivable_allocated + NEW.amount_rial > receivable_row.amount_rial THEN
    RAISE EXCEPTION 'INSURER_SETTLEMENT_ALLOCATION_EXCEEDS_BALANCE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER insurer_settlement_allocation_validate
  BEFORE INSERT ON dr.insurer_settlement_allocations
  FOR EACH ROW EXECUTE FUNCTION dr.validate_insurer_settlement_allocation();

REVOKE ALL PRIVILEGES ON TABLE dr.insurer_settlements, dr.insurer_settlement_allocations FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.insurer_settlements, dr.insurer_settlement_allocations TO dr_host_runtime;
GRANT INSERT (id, insurer_id, amount_rial, payment_method, payment_reference, description, created_by_user_id, created_at_utc)
  ON TABLE dr.insurer_settlements TO dr_host_runtime;
GRANT INSERT (id, settlement_id, receivable_entry_id, amount_rial, created_at_utc)
  ON TABLE dr.insurer_settlement_allocations TO dr_host_runtime;
