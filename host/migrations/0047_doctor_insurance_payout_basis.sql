-- Manager-controlled doctor insurance commission settlement basis.
-- Collection reporting remains independent: the insurer receivable ledger always
-- exposes claimed, collected and outstanding amounts; this field controls only
-- which amount is eligible for doctor commission calculation.
ALTER TABLE dr.doctor_commission_rate_history
  ADD COLUMN insurance_payout_basis TEXT NOT NULL DEFAULT 'collected_only'
  CHECK (insurance_payout_basis IN ('collected_only','full_claimed'));

COMMENT ON COLUMN dr.doctor_commission_rate_history.insurance_payout_basis IS
  'Whether doctor insurance commission is calculated on insurer receipts only or on the full insurer receivable, including unpaid claims.';
