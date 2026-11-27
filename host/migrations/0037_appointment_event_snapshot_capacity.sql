-- Preserve full bounded before/after appointment text changes in immutable event snapshots.
DO $migration$
DECLARE
  constraint_name TEXT;
BEGIN
  FOR constraint_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'dr.appointment_events'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%pg_column_size(change_snapshot)%'
  LOOP
    EXECUTE format('ALTER TABLE dr.appointment_events DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END;
$migration$;

ALTER TABLE dr.appointment_events
  ADD CONSTRAINT appointment_events_change_snapshot_size
  CHECK (pg_column_size(change_snapshot) <= 65536);
