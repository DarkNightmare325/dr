INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES ('insurance.referral.status.update', 'تغییر وضعیت معرفی‌نامه بیمه با ثبت دلیل — Update referral status with immutable audit.', TRUE, 'v0.5')
ON CONFLICT (permission_id) DO NOTHING;

CREATE TABLE dr.patient_insurance_referral_events (
  id UUID PRIMARY KEY,
  referral_id UUID NOT NULL REFERENCES dr.patient_insurance_referrals(id) ON DELETE RESTRICT,
  previous_status TEXT NOT NULL CHECK (previous_status IN ('active','inactive','exhausted','cancelled')),
  new_status TEXT NOT NULL CHECK (new_status IN ('active','inactive','exhausted','cancelled')),
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  changed_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (previous_status <> new_status)
);
CREATE INDEX patient_insurance_referral_events_referral_idx
  ON dr.patient_insurance_referral_events (referral_id, created_at_utc DESC);
REVOKE ALL PRIVILEGES ON TABLE dr.patient_insurance_referral_events FROM PUBLIC, dr_host_runtime;
GRANT SELECT, INSERT ON TABLE dr.patient_insurance_referral_events TO dr_host_runtime;
