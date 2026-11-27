-- Patient-specific insurance referrals are the authoritative source for Mode D.
INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES ('insurance.referral.create', 'ثبت معرفی‌نامه بیمه برای پرونده بیمار — Create a patient-scoped insurer referral.', TRUE, 'v0.4')
ON CONFLICT (permission_id) DO NOTHING;

CREATE TABLE dr.patient_insurance_referrals (
  id UUID PRIMARY KEY,
  patient_id UUID NOT NULL REFERENCES dr.patients(id) ON DELETE RESTRICT,
  insurer_id UUID NOT NULL REFERENCES dr.insurers(id) ON DELETE RESTRICT,
  contract_id UUID REFERENCES dr.insurance_contracts(id) ON DELETE RESTRICT,
  referral_number TEXT NOT NULL CHECK (length(btrim(referral_number)) BETWEEN 1 AND 120),
  policy_number TEXT NOT NULL CHECK (length(btrim(policy_number)) BETWEEN 1 AND 120),
  issued_date_jalali dr.jalali_date NOT NULL,
  expiry_date_jalali dr.jalali_date NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','exhausted','cancelled')),
  notes TEXT,
  created_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (expiry_date_jalali >= issued_date_jalali),
  UNIQUE (insurer_id, referral_number)
);
CREATE INDEX patient_insurance_referrals_patient_idx ON dr.patient_insurance_referrals (patient_id, status, expiry_date_jalali DESC);
ALTER TABLE dr.treatment_events
  ADD CONSTRAINT treatment_events_referral_fk FOREIGN KEY (referral_id) REFERENCES dr.patient_insurance_referrals(id) ON DELETE RESTRICT,
  ADD CONSTRAINT treatment_mode_d_requires_referral CHECK (treatment_mode <> 'D' OR referral_id IS NOT NULL);
REVOKE ALL PRIVILEGES ON TABLE dr.patient_insurance_referrals FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.patient_insurance_referrals TO dr_host_runtime;
GRANT INSERT (id, patient_id, insurer_id, contract_id, referral_number, policy_number, issued_date_jalali, expiry_date_jalali, status, notes, created_by_user_id, created_at_utc)
  ON TABLE dr.patient_insurance_referrals TO dr_host_runtime;
