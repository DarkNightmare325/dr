-- Payroll period creation and issuance operate at clinic-wide scope.
-- Neither is delegated to an ordinary account because period issuance snapshots
-- every active employee in one transaction and cannot be limited to one staff row.
INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES (
  'payroll.period.create',
  'ایجاد دورهٔ حقوق سراسری مطب — Create a clinic-wide payroll period; fixed Manager-only operation.',
  FALSE,
  'v1.0'
)
ON CONFLICT (permission_id) DO UPDATE SET assignable = FALSE;

UPDATE dr.permission_catalogue
SET assignable = FALSE
WHERE permission_id = 'payroll.period.manage';
