-- Archiving is a soft state transition; physical deletion remains unavailable.
GRANT UPDATE (is_active, updated_at_utc)
ON TABLE dr.patients TO dr_host_runtime;
