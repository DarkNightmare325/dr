-- Insurance referral expiry snapshots also retain an internal Gregorian equivalent.
ALTER TABLE dr.treatment_events
  ADD COLUMN referral_expiry_snapshot_gregorian DATE;

GRANT INSERT (referral_expiry_snapshot_gregorian)
  ON TABLE dr.treatment_events TO dr_host_runtime;
GRANT UPDATE (referral_expiry_snapshot_gregorian)
  ON TABLE dr.treatment_events TO dr_host_runtime;
