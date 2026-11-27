INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES ('insurance.referral.directory.view', 'مشاهده معرفی‌نامه‌های بیمه پرونده — View patient-scoped insurance referrals.', TRUE, 'v0.5')
ON CONFLICT (permission_id) DO NOTHING;
