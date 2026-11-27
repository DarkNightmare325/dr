-- Expose the staff position code only to the payroll Host workflows.
GRANT SELECT (id, full_name, position_code, status)
  ON TABLE dr.staff_members TO dr_host_runtime;
