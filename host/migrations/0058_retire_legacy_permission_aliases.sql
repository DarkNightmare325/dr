-- Retire pre-matrix permission aliases after canonical operation IDs were registered.
-- Existing rows/grants are retained for history and Manager review, but these IDs
-- cannot be granted again and no current Host registry exposes them.
UPDATE dr.permission_catalogue
SET assignable = FALSE
WHERE permission_id = ANY (ARRAY[
  'insurance.referral.directory.view',
  'report.doctor.performance.view',
  'staff.directory.manage',
  'payroll.statement.view',
  'payroll.payment.record',
  'payroll.compensation.manage',
  'payroll.adjustment.manage',
  'staff.shift.manage',
  'staff.shift.correct',
  'payroll.doctor.commission.view',
  'payroll.doctor.commission.manage',
  'payroll.doctor.commission.pay'
]::text[]);
