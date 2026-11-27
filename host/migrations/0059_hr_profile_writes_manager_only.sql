-- HR profile writes remain Manager-only until per-staff row scopes and their
-- Manager assignment UI are implemented. The safe read-only staff projection
-- (staff.directory.view) remains independently assignable.
UPDATE dr.permission_catalogue
SET assignable = FALSE
WHERE permission_id = ANY (ARRAY[
  'staff.profile.create',
  'staff.profile.edit',
  'staff.profile.deactivate'
]::text[]);
