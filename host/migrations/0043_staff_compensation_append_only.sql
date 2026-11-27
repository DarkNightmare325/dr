-- Compensation history is immutable; changes are represented by a new effective-dated row.
CREATE TRIGGER staff_compensation_terms_append_only
  BEFORE UPDATE OR DELETE ON dr.staff_compensation_terms
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_payroll_history_mutation();
