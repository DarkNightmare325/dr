-- Capture the actual business date of insurer remittances for Jalali-quarter commission accounting.
-- Existing rows remain NULL: their historical local receipt date must be reconciled, not guessed from UTC timestamps.
ALTER TABLE dr.insurer_settlements
  ADD COLUMN payment_date_jalali dr.jalali_date,
  ADD COLUMN payment_date_gregorian DATE,
  ADD CONSTRAINT insurer_settlement_payment_dates_pair CHECK (
    (payment_date_jalali IS NULL AND payment_date_gregorian IS NULL)
    OR (payment_date_jalali IS NOT NULL AND payment_date_gregorian IS NOT NULL)
  );

CREATE INDEX insurer_settlement_business_date_idx
  ON dr.insurer_settlements (insurer_id, payment_date_gregorian, id)
  WHERE payment_date_gregorian IS NOT NULL;

GRANT INSERT (payment_date_jalali, payment_date_gregorian)
  ON TABLE dr.insurer_settlements TO dr_host_runtime;

COMMENT ON COLUMN dr.insurer_settlements.payment_date_jalali IS
  'Actual clinic-local Jalali date on which the insurer remittance was received; NULL only for legacy rows awaiting reconciliation.';
