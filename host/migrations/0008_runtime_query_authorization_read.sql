-- Permit the least-privilege Host Runtime role to read only the
-- authorization metadata required to evaluate registered Host queries.
-- No INSERT, UPDATE or DELETE rights are granted on either table.

GRANT SELECT ON TABLE dr.permission_catalogue TO dr_host_runtime;
GRANT SELECT ON TABLE dr.user_permission_grants TO dr_host_runtime;
