-- Preserve payment metadata separately and make external references idempotent per patient.
ALTER TABLE dr.finance_ledger_entries
  ADD COLUMN payment_method TEXT CHECK (payment_method IS NULL OR payment_method IN ('cash','card','transfer','other')),
  ADD COLUMN payment_reference TEXT CHECK (payment_reference IS NULL OR length(btrim(payment_reference)) BETWEEN 1 AND 120),
  ADD CONSTRAINT finance_payment_metadata_consistency CHECK (
    (entry_type = 'patient_payment' AND payment_method IS NOT NULL)
    OR (entry_type = 'treatment_charge' AND payment_method IS NULL AND payment_reference IS NULL)
  );
CREATE UNIQUE INDEX finance_payment_reference_unique_idx
  ON dr.finance_ledger_entries (patient_id, payment_reference)
  WHERE entry_type = 'patient_payment' AND payment_reference IS NOT NULL;
GRANT INSERT (payment_method, payment_reference) ON TABLE dr.finance_ledger_entries TO dr_host_runtime;
