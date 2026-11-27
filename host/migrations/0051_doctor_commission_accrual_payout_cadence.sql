-- Preserve the effective payout cadence on each immutable commission accrual.
-- Historical cadence cannot be reconstructed reliably, so legacy rows are manual.
ALTER TABLE dr.doctor_commission_accruals
  ADD COLUMN payout_cadence TEXT NOT NULL DEFAULT 'manual'
  CHECK (payout_cadence IN ('monthly','quarterly','manual'));

COMMENT ON COLUMN dr.doctor_commission_accruals.payout_cadence IS
  'Immutable snapshot of the effective-dated doctor commission payout cadence; legacy rows default to manual.';
