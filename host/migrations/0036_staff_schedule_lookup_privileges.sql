-- The appointment and treatment projections need only the minimal staff identity fields.
-- HR and compensation fields remain unavailable to the runtime role.
GRANT SELECT (id, full_name, status)
  ON TABLE dr.staff_members TO dr_host_runtime;
