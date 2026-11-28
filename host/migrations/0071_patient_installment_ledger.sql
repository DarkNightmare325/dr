-- Patient installment plans use the existing append-only finance ledger.
-- Plan transfers reduce ordinary receivables and create a separate installment
-- receivable; every payment/reversal/void is represented by a compensating entry.

ALTER TABLE dr.finance_ledger_entries
  DROP CONSTRAINT finance_ledger_entries_account_type_check,
  DROP CONSTRAINT finance_ledger_entries_entry_type_check,
  DROP CONSTRAINT finance_ledger_entries_check,
  DROP CONSTRAINT finance_payment_metadata_consistency;

ALTER TABLE dr.finance_ledger_entries
  ADD CONSTRAINT finance_ledger_entries_account_type_check
    CHECK (account_type IN ('patient_receivable','insurer_receivable','patient_installment_receivable')),
  ADD CONSTRAINT finance_ledger_entries_entry_type_check
    CHECK (entry_type IN (
      'treatment_charge','patient_payment','installment_plan_transfer','installment_downpayment',
      'installment_payment','installment_payment_reversal',
      'installment_plan_void','installment_plan_void_restore'
    )),
  ADD CONSTRAINT finance_ledger_entries_kind_consistency CHECK (
    (entry_type = 'treatment_charge' AND direction = 'debit'
      AND treatment_id IS NOT NULL AND account_type IN ('patient_receivable','insurer_receivable'))
    OR (entry_type = 'patient_payment' AND direction = 'credit'
      AND account_type = 'patient_receivable' AND treatment_id IS NULL)
    OR (entry_type = 'installment_plan_transfer' AND treatment_id IS NULL AND (
      (account_type = 'patient_receivable' AND direction = 'credit')
      OR (account_type = 'patient_installment_receivable' AND direction = 'debit')
    ))
    OR (entry_type = 'installment_downpayment' AND direction = 'credit'
      AND account_type = 'patient_installment_receivable' AND treatment_id IS NULL)
    OR (entry_type = 'installment_payment' AND direction = 'credit'
      AND account_type = 'patient_installment_receivable' AND treatment_id IS NULL)
    OR (entry_type = 'installment_payment_reversal' AND direction = 'debit'
      AND account_type = 'patient_installment_receivable' AND treatment_id IS NULL)
    OR (entry_type = 'installment_plan_void' AND direction = 'credit'
      AND account_type = 'patient_installment_receivable' AND treatment_id IS NULL)
    OR (entry_type = 'installment_plan_void_restore' AND direction = 'debit'
      AND account_type = 'patient_receivable' AND treatment_id IS NULL)
  ),
  ADD CONSTRAINT finance_payment_metadata_consistency CHECK (
    (entry_type IN ('patient_payment','installment_downpayment','installment_payment') AND payment_method IS NOT NULL
      AND payment_method IN ('cash','card','transfer','other'))
    OR (entry_type NOT IN ('patient_payment','installment_downpayment','installment_payment')
      AND payment_method IS NULL AND payment_reference IS NULL)
  );

DROP INDEX dr.finance_payment_reference_unique_idx;
CREATE UNIQUE INDEX finance_payment_reference_unique_idx
  ON dr.finance_ledger_entries (patient_id, payment_reference)
  WHERE entry_type IN ('patient_payment','installment_downpayment','installment_payment')
    AND payment_reference IS NOT NULL;

CREATE INDEX finance_installment_receivable_patient_idx
  ON dr.finance_ledger_entries (patient_id, created_at_utc DESC, id)
  WHERE account_type = 'patient_installment_receivable';

CREATE SEQUENCE dr.patient_installment_plan_number_seq
  AS BIGINT START WITH 1 MINVALUE 1 NO MAXVALUE CACHE 1;
CREATE SEQUENCE dr.patient_installment_receipt_number_seq
  AS BIGINT START WITH 1 MINVALUE 1 NO MAXVALUE CACHE 1;
GRANT USAGE, SELECT ON SEQUENCE
  dr.patient_installment_plan_number_seq,
  dr.patient_installment_receipt_number_seq
TO dr_host_runtime;

CREATE TABLE dr.patient_installment_plans (
  id UUID PRIMARY KEY,
  plan_number BIGINT NOT NULL UNIQUE CHECK (plan_number > 0),
  patient_id UUID NOT NULL REFERENCES dr.patients(id) ON DELETE RESTRICT,
  total_amount_rial BIGINT NOT NULL CHECK (total_amount_rial > 0),
  downpayment_amount_rial BIGINT NOT NULL DEFAULT 0
    CHECK (downpayment_amount_rial >= 0 AND downpayment_amount_rial < total_amount_rial),
  installment_count INTEGER NOT NULL CHECK (installment_count BETWEEN 2 AND 20),
  first_due_date_jalali dr.jalali_date NOT NULL,
  first_due_date_gregorian DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','voided')),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 1000),
  created_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  creator_label_snapshot TEXT NOT NULL CHECK (length(btrim(creator_label_snapshot)) BETWEEN 1 AND 160),
  created_date_jalali dr.jalali_date NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX patient_installment_plans_patient_idx
  ON dr.patient_installment_plans (patient_id, plan_number DESC, id DESC);
CREATE INDEX patient_installment_plans_status_idx
  ON dr.patient_installment_plans (status, plan_number DESC, id DESC);

CREATE TABLE dr.patient_installments (
  id UUID PRIMARY KEY,
  plan_id UUID NOT NULL REFERENCES dr.patient_installment_plans(id) ON DELETE RESTRICT,
  installment_index INTEGER NOT NULL CHECK (installment_index BETWEEN 1 AND 20),
  due_date_jalali dr.jalali_date NOT NULL,
  due_date_gregorian DATE NOT NULL,
  amount_rial BIGINT NOT NULL CHECK (amount_rial > 0),
  paid_amount_rial BIGINT NOT NULL DEFAULT 0 CHECK (paid_amount_rial >= 0 AND paid_amount_rial <= amount_rial),
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','partial','paid')),
  paid_date_jalali dr.jalali_date,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (plan_id, installment_index),
  CHECK (
    (paid_amount_rial = 0 AND status = 'unpaid' AND paid_date_jalali IS NULL)
    OR (paid_amount_rial > 0 AND paid_amount_rial < amount_rial AND status = 'partial' AND paid_date_jalali IS NOT NULL)
    OR (paid_amount_rial = amount_rial AND status = 'paid' AND paid_date_jalali IS NOT NULL)
  )
);
CREATE INDEX patient_installments_due_idx
  ON dr.patient_installments (due_date_gregorian, plan_id, installment_index);
CREATE INDEX patient_installments_plan_status_idx
  ON dr.patient_installments (plan_id, status, installment_index);

CREATE TABLE dr.patient_installment_receipts (
  ledger_entry_id UUID PRIMARY KEY REFERENCES dr.finance_ledger_entries(id) ON DELETE RESTRICT,
  receipt_number BIGINT NOT NULL UNIQUE CHECK (receipt_number > 0),
  plan_id UUID NOT NULL REFERENCES dr.patient_installment_plans(id) ON DELETE RESTRICT,
  installment_id UUID REFERENCES dr.patient_installments(id) ON DELETE RESTRICT,
  receipt_kind TEXT NOT NULL CHECK (receipt_kind IN ('downpayment','installment')),
  amount_rial BIGINT NOT NULL CHECK (amount_rial > 0),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (
    (receipt_kind = 'downpayment' AND installment_id IS NULL)
    OR (receipt_kind = 'installment' AND installment_id IS NOT NULL)
  )
);
CREATE UNIQUE INDEX patient_installment_one_downpayment_idx
  ON dr.patient_installment_receipts (plan_id) WHERE receipt_kind = 'downpayment';
CREATE INDEX patient_installment_receipts_plan_idx
  ON dr.patient_installment_receipts (plan_id, created_at_utc, receipt_number);
CREATE INDEX patient_installment_receipts_installment_idx
  ON dr.patient_installment_receipts (installment_id, created_at_utc)
  WHERE installment_id IS NOT NULL;

CREATE TABLE dr.patient_installment_payment_reversals (
  original_ledger_entry_id UUID PRIMARY KEY
    REFERENCES dr.patient_installment_receipts(ledger_entry_id) ON DELETE RESTRICT,
  reversal_ledger_entry_id UUID NOT NULL UNIQUE
    REFERENCES dr.finance_ledger_entries(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  actor_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  actor_label_snapshot TEXT NOT NULL CHECK (length(btrim(actor_label_snapshot)) BETWEEN 1 AND 160),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE dr.patient_installment_plan_events (
  id UUID PRIMARY KEY,
  plan_id UUID NOT NULL REFERENCES dr.patient_installment_plans(id) ON DELETE RESTRICT,
  event_kind TEXT NOT NULL CHECK (event_kind IN (
    'plan_created','plan_edited','payment_recorded','payment_reversed','plan_voided'
  )),
  amount_rial BIGINT CHECK (amount_rial IS NULL OR amount_rial > 0),
  reason TEXT CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 500),
  actor_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  actor_label_snapshot TEXT NOT NULL CHECK (length(btrim(actor_label_snapshot)) BETWEEN 1 AND 160),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX patient_installment_plan_events_plan_idx
  ON dr.patient_installment_plan_events (plan_id, created_at_utc DESC, id DESC);

CREATE OR REPLACE FUNCTION dr.validate_finance_payment_allocation() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, dr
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
    OR payment_row.entry_type NOT IN ('patient_payment','installment_plan_transfer')
    OR payment_row.direction <> 'credit'
    OR payment_row.account_type <> 'patient_receivable'
    OR charge_row.entry_type NOT IN ('treatment_charge','installment_plan_void_restore')
    OR charge_row.direction <> 'debit'
    OR charge_row.account_type <> 'patient_receivable'
    OR (charge_row.entry_type = 'treatment_charge' AND charge_row.treatment_id IS NULL)
    OR (charge_row.entry_type = 'installment_plan_void_restore' AND charge_row.treatment_id IS NOT NULL)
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

CREATE OR REPLACE FUNCTION dr.validate_insurer_settlement_allocation() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, dr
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
REVOKE ALL ON FUNCTION dr.validate_insurer_settlement_allocation() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dr.validate_insurer_settlement_allocation() TO dr_host_runtime;

CREATE OR REPLACE FUNCTION dr.validate_installment_plan_schedule()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, dr
AS $installment$
DECLARE
  target_plan_id UUID;
  expected_total BIGINT;
  expected_downpayment BIGINT;
  expected_count INTEGER;
  actual_count INTEGER;
  actual_total BIGINT;
  actual_min_index INTEGER;
  actual_max_index INTEGER;
BEGIN
  IF TG_ARGV[0] = 'plan' THEN
    target_plan_id := NEW.id;
  ELSIF TG_ARGV[0] = 'installment' THEN
    target_plan_id := NEW.plan_id;
  ELSE
    RAISE EXCEPTION 'INVALID_INSTALLMENT_SCHEDULE_TRIGGER' USING ERRCODE = '23514';
  END IF;

  SELECT p.total_amount_rial, p.downpayment_amount_rial, p.installment_count
    INTO expected_total, expected_downpayment, expected_count
    FROM dr.patient_installment_plans p
    WHERE p.id = target_plan_id;

  IF expected_total IS NULL OR expected_downpayment IS NULL OR expected_count IS NULL THEN
    RAISE EXCEPTION 'INSTALLMENT_PLAN_SCHEDULE_PARENT_MISSING' USING ERRCODE = '23514';
  END IF;

  SELECT count(*)::integer, COALESCE(sum(i.amount_rial), 0)::bigint,
         min(i.installment_index), max(i.installment_index)
    INTO actual_count, actual_total, actual_min_index, actual_max_index
    FROM dr.patient_installments i
    WHERE i.plan_id = target_plan_id;

  IF actual_count <> expected_count
    OR actual_total <> expected_total - expected_downpayment
    OR actual_min_index IS DISTINCT FROM 1
    OR actual_max_index IS DISTINCT FROM expected_count THEN
    RAISE EXCEPTION 'INSTALLMENT_PLAN_SCHEDULE_TOTAL_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$installment$;
REVOKE ALL ON FUNCTION dr.validate_installment_plan_schedule() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dr.validate_installment_plan_schedule() TO dr_host_runtime;
CREATE CONSTRAINT TRIGGER patient_installment_plan_schedule_check
  AFTER INSERT ON dr.patient_installment_plans
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION dr.validate_installment_plan_schedule('plan');
CREATE CONSTRAINT TRIGGER patient_installment_schedule_rows_check
  AFTER INSERT ON dr.patient_installments
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION dr.validate_installment_plan_schedule('installment');

CREATE OR REPLACE FUNCTION dr.validate_installment_receipt_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, dr
AS $installment$
DECLARE
  plan_patient_id UUID;
  plan_downpayment BIGINT;
  plan_status TEXT;
  ledger_patient_id UUID;
  ledger_account_type TEXT;
  ledger_entry_type TEXT;
  ledger_direction TEXT;
  ledger_amount BIGINT;
  schedule_remaining BIGINT;
BEGIN
  SELECT p.patient_id, p.downpayment_amount_rial, p.status
    INTO plan_patient_id, plan_downpayment, plan_status
    FROM dr.patient_installment_plans p
    WHERE p.id = NEW.plan_id
    FOR UPDATE;
  SELECT e.patient_id, e.account_type, e.entry_type, e.direction, e.amount_rial
    INTO ledger_patient_id, ledger_account_type, ledger_entry_type, ledger_direction, ledger_amount
    FROM dr.finance_ledger_entries e
    WHERE e.id = NEW.ledger_entry_id;

  IF plan_patient_id IS NULL OR ledger_patient_id IS NULL
    OR plan_status <> 'active'
    OR ledger_patient_id <> plan_patient_id
    OR ledger_account_type <> 'patient_installment_receivable'
    OR ledger_direction <> 'credit'
    OR ledger_amount <> NEW.amount_rial THEN
    RAISE EXCEPTION 'INSTALLMENT_RECEIPT_LEDGER_MISMATCH' USING ERRCODE = '23514';
  END IF;

  IF NEW.receipt_kind = 'downpayment' THEN
    IF ledger_entry_type <> 'installment_downpayment'
      OR NEW.installment_id IS NOT NULL
      OR NEW.amount_rial <> plan_downpayment THEN
      RAISE EXCEPTION 'INSTALLMENT_DOWNPAYMENT_MISMATCH' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.receipt_kind = 'installment' THEN
    IF ledger_entry_type <> 'installment_payment' OR NEW.installment_id IS NULL THEN
      RAISE EXCEPTION 'INSTALLMENT_PAYMENT_RECEIPT_MISMATCH' USING ERRCODE = '23514';
    END IF;
    SELECT (i.amount_rial - i.paid_amount_rial)
      INTO schedule_remaining
      FROM dr.patient_installments i
      WHERE i.id = NEW.installment_id AND i.plan_id = NEW.plan_id
      FOR UPDATE;
    IF schedule_remaining IS NULL OR NEW.amount_rial > schedule_remaining THEN
      RAISE EXCEPTION 'INSTALLMENT_RECEIPT_EXCEEDS_SCHEDULE_BALANCE' USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'INVALID_INSTALLMENT_RECEIPT_KIND' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$installment$;
REVOKE ALL ON FUNCTION dr.validate_installment_receipt_insert() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dr.validate_installment_receipt_insert() TO dr_host_runtime;
CREATE TRIGGER patient_installment_receipt_validate
  BEFORE INSERT ON dr.patient_installment_receipts
  FOR EACH ROW EXECUTE FUNCTION dr.validate_installment_receipt_insert();

CREATE OR REPLACE FUNCTION dr.validate_installment_payment_reversal_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, dr
AS $installment$
DECLARE
  original_patient_id UUID;
  original_amount BIGINT;
  reversal_patient_id UUID;
  reversal_account_type TEXT;
  reversal_entry_type TEXT;
  reversal_direction TEXT;
  reversal_amount BIGINT;
BEGIN
  SELECT original.patient_id, original.amount_rial
    INTO original_patient_id, original_amount
    FROM dr.patient_installment_receipts receipt
    JOIN dr.finance_ledger_entries original ON original.id = receipt.ledger_entry_id
    WHERE receipt.ledger_entry_id = NEW.original_ledger_entry_id;
  SELECT reversal.patient_id, reversal.account_type, reversal.entry_type,
         reversal.direction, reversal.amount_rial
    INTO reversal_patient_id, reversal_account_type, reversal_entry_type,
         reversal_direction, reversal_amount
    FROM dr.finance_ledger_entries reversal
    WHERE reversal.id = NEW.reversal_ledger_entry_id;

  IF original_patient_id IS NULL OR reversal_patient_id IS NULL
    OR reversal_patient_id <> original_patient_id
    OR reversal_account_type <> 'patient_installment_receivable'
    OR reversal_entry_type <> 'installment_payment_reversal'
    OR reversal_direction <> 'debit'
    OR reversal_amount <> original_amount THEN
    RAISE EXCEPTION 'INSTALLMENT_REVERSAL_LEDGER_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$installment$;
REVOKE ALL ON FUNCTION dr.validate_installment_payment_reversal_insert() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dr.validate_installment_payment_reversal_insert() TO dr_host_runtime;
CREATE TRIGGER patient_installment_payment_reversal_validate
  BEFORE INSERT ON dr.patient_installment_payment_reversals
  FOR EACH ROW EXECUTE FUNCTION dr.validate_installment_payment_reversal_insert();

CREATE OR REPLACE FUNCTION dr.validate_installment_ledger_links_deferred()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, dr
AS $installment$
DECLARE
  counterpart_exists BOOLEAN := FALSE;
BEGIN
  IF NEW.entry_type IN ('installment_downpayment','installment_payment') THEN
    SELECT EXISTS (
      SELECT 1
      FROM dr.patient_installment_receipts receipt
      WHERE receipt.ledger_entry_id = NEW.id
        AND receipt.amount_rial = NEW.amount_rial
        AND receipt.receipt_kind = CASE
          WHEN NEW.entry_type = 'installment_downpayment' THEN 'downpayment'
          ELSE 'installment'
        END
    ) INTO counterpart_exists;
    IF NOT counterpart_exists THEN
      RAISE EXCEPTION 'INSTALLMENT_PAYMENT_LEDGER_REQUIRES_RECEIPT' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.entry_type = 'installment_payment_reversal' THEN
    SELECT EXISTS (
      SELECT 1
      FROM dr.patient_installment_payment_reversals reversal
      WHERE reversal.reversal_ledger_entry_id = NEW.id
    ) INTO counterpart_exists;
    IF NOT counterpart_exists THEN
      RAISE EXCEPTION 'INSTALLMENT_REVERSAL_LEDGER_REQUIRES_REVERSAL_RECORD' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.entry_type = 'installment_plan_transfer' THEN
    SELECT EXISTS (
      SELECT 1
      FROM dr.finance_ledger_entries peer
      WHERE peer.source_key = NEW.source_key
        AND peer.patient_id = NEW.patient_id
        AND peer.entry_type = 'installment_plan_transfer'
        AND peer.account_type <> NEW.account_type
        AND peer.direction <> NEW.direction
        AND peer.amount_rial = NEW.amount_rial
    ) INTO counterpart_exists;
    IF NOT counterpart_exists THEN
      RAISE EXCEPTION 'INSTALLMENT_TRANSFER_REQUIRES_MATCHING_LEDGER_ENTRY' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.entry_type = 'installment_plan_void_restore' THEN
    SELECT EXISTS (
      SELECT 1
      FROM dr.finance_ledger_entries peer
      WHERE peer.source_key = NEW.source_key
        AND peer.patient_id = NEW.patient_id
        AND peer.entry_type = 'installment_plan_void'
        AND peer.account_type = 'patient_installment_receivable'
        AND peer.direction = 'credit'
        AND peer.amount_rial = NEW.amount_rial
    ) INTO counterpart_exists;
    IF NOT counterpart_exists THEN
      RAISE EXCEPTION 'INSTALLMENT_VOID_RESTORE_REQUIRES_MATCHING_LEDGER_ENTRY' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.entry_type = 'installment_plan_void' THEN
    SELECT EXISTS (
      SELECT 1
      FROM dr.finance_ledger_entries peer
      WHERE peer.source_key = NEW.source_key
        AND peer.patient_id = NEW.patient_id
        AND peer.entry_type = 'installment_plan_void_restore'
        AND peer.account_type = 'patient_receivable'
        AND peer.direction = 'debit'
        AND peer.amount_rial = NEW.amount_rial
    ) INTO counterpart_exists;
    IF NOT counterpart_exists THEN
      RAISE EXCEPTION 'INSTALLMENT_VOID_REQUIRES_MATCHING_RESTORE_ENTRY' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NULL;
END;
$installment$;
REVOKE ALL ON FUNCTION dr.validate_installment_ledger_links_deferred() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dr.validate_installment_ledger_links_deferred() TO dr_host_runtime;
CREATE CONSTRAINT TRIGGER finance_ledger_installment_links
  AFTER INSERT ON dr.finance_ledger_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.entry_type IN (
    'installment_downpayment','installment_payment','installment_payment_reversal',
    'installment_plan_transfer','installment_plan_void','installment_plan_void_restore'
  ))
  EXECUTE FUNCTION dr.validate_installment_ledger_links_deferred();

CREATE FUNCTION dr.prevent_installment_receipt_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Installment receipts are append-only.' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER patient_installment_receipts_append_only
  BEFORE UPDATE OR DELETE ON dr.patient_installment_receipts
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_installment_receipt_mutation();

CREATE FUNCTION dr.prevent_installment_history_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Installment payment reversals and plan events are append-only.' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER patient_installment_reversals_append_only
  BEFORE UPDATE OR DELETE ON dr.patient_installment_payment_reversals
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_installment_history_mutation();
CREATE TRIGGER patient_installment_plan_events_append_only
  BEFORE UPDATE OR DELETE ON dr.patient_installment_plan_events
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_installment_history_mutation();

CREATE FUNCTION dr.prevent_installment_plan_identity_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.plan_number IS DISTINCT FROM OLD.plan_number
    OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
    OR NEW.total_amount_rial IS DISTINCT FROM OLD.total_amount_rial
    OR NEW.downpayment_amount_rial IS DISTINCT FROM OLD.downpayment_amount_rial
    OR NEW.installment_count IS DISTINCT FROM OLD.installment_count
    OR NEW.first_due_date_jalali IS DISTINCT FROM OLD.first_due_date_jalali
    OR NEW.first_due_date_gregorian IS DISTINCT FROM OLD.first_due_date_gregorian
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.creator_label_snapshot IS DISTINCT FROM OLD.creator_label_snapshot
    OR NEW.created_date_jalali IS DISTINCT FROM OLD.created_date_jalali
    OR NEW.created_at_utc IS DISTINCT FROM OLD.created_at_utc THEN
    RAISE EXCEPTION 'Installment plan identity and financial terms are immutable.' USING ERRCODE = '55000';
  END IF;
  IF NOT (
    (OLD.status = 'active' AND NEW.status IN ('active','completed','voided'))
    OR (OLD.status = 'completed' AND NEW.status IN ('completed','active','voided'))
    OR (OLD.status = 'voided' AND NEW.status = 'voided')
  ) THEN
    RAISE EXCEPTION 'Invalid installment plan status transition.' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'completed' AND EXISTS (
    SELECT 1 FROM dr.patient_installments i
    WHERE i.plan_id = NEW.id AND i.paid_amount_rial <> i.amount_rial
  ) THEN
    RAISE EXCEPTION 'An installment plan cannot complete with unpaid installments.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER patient_installment_plans_guard
  BEFORE UPDATE ON dr.patient_installment_plans
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_installment_plan_identity_mutation();

CREATE FUNCTION dr.prevent_installment_item_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Installment schedule rows cannot be deleted.' USING ERRCODE = '55000';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.plan_id IS DISTINCT FROM OLD.plan_id
    OR NEW.installment_index IS DISTINCT FROM OLD.installment_index
    OR NEW.due_date_jalali IS DISTINCT FROM OLD.due_date_jalali
    OR NEW.due_date_gregorian IS DISTINCT FROM OLD.due_date_gregorian
    OR NEW.amount_rial IS DISTINCT FROM OLD.amount_rial
    OR NEW.created_at_utc IS DISTINCT FROM OLD.created_at_utc THEN
    RAISE EXCEPTION 'Installment schedule and amount are immutable.' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER patient_installments_guard
  BEFORE UPDATE OR DELETE ON dr.patient_installments
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_installment_item_mutation();

REVOKE ALL PRIVILEGES ON TABLE
  dr.patient_installment_plans,
  dr.patient_installments,
  dr.patient_installment_receipts,
  dr.patient_installment_payment_reversals,
  dr.patient_installment_plan_events
FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE
  dr.patient_installment_plans,
  dr.patient_installments,
  dr.patient_installment_receipts,
  dr.patient_installment_payment_reversals,
  dr.patient_installment_plan_events
TO dr_host_runtime;
GRANT INSERT (
  id, plan_number, patient_id, total_amount_rial, downpayment_amount_rial,
  installment_count, first_due_date_jalali, first_due_date_gregorian,
  status, notes, created_by_user_id, creator_label_snapshot, created_date_jalali,
  created_at_utc, updated_at_utc
) ON TABLE dr.patient_installment_plans TO dr_host_runtime;
GRANT UPDATE (notes, status, updated_at_utc)
  ON TABLE dr.patient_installment_plans TO dr_host_runtime;
GRANT INSERT (
  id, plan_id, installment_index, due_date_jalali, due_date_gregorian,
  amount_rial, paid_amount_rial, status, paid_date_jalali, created_at_utc, updated_at_utc
) ON TABLE dr.patient_installments TO dr_host_runtime;
GRANT UPDATE (paid_amount_rial, status, paid_date_jalali, updated_at_utc)
  ON TABLE dr.patient_installments TO dr_host_runtime;
GRANT INSERT (
  ledger_entry_id, receipt_number, plan_id, installment_id,
  receipt_kind, amount_rial, created_at_utc
) ON TABLE dr.patient_installment_receipts TO dr_host_runtime;
GRANT INSERT (
  original_ledger_entry_id, reversal_ledger_entry_id, reason,
  actor_user_id, actor_label_snapshot, created_at_utc
) ON TABLE dr.patient_installment_payment_reversals TO dr_host_runtime;
GRANT INSERT (
  id, plan_id, event_kind, amount_rial, reason,
  actor_user_id, actor_label_snapshot, created_at_utc
) ON TABLE dr.patient_installment_plan_events TO dr_host_runtime;

GRANT INSERT (
  id, patient_id, account_type, entry_type, direction, amount_rial,
  treatment_id, source_key, description_snapshot, created_by_user_id,
  created_at_utc, payment_method, payment_reference
) ON TABLE dr.finance_ledger_entries TO dr_host_runtime;
REVOKE ALL ON FUNCTION dr.validate_finance_payment_allocation() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dr.validate_finance_payment_allocation() TO dr_host_runtime;
