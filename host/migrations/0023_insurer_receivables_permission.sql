INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES ('finance.insurer_receivables.view', 'مشاهده مطالبات بیمه‌ها — View insurer receivables by insurer.', TRUE, 'v0.5')
ON CONFLICT (permission_id) DO NOTHING;
