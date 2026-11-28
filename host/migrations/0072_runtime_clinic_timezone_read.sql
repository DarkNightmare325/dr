-- Daily workday and installment commands calculate business dates using the clinic timezone.
-- Grant only the required setting; Runtime must not read other clinic configuration fields.
GRANT SELECT (singleton, time_zone) ON TABLE dr.clinic_instance TO dr_host_runtime;
