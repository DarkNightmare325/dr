-- Per-staff scope grants now exist, so ordinary accounts may receive the
-- narrowly-scoped edit/deactivate commands. Creating a new staff identity remains
-- Manager-only because no staff row exists yet to scope the creator against.
UPDATE dr.permission_catalogue
SET assignable = TRUE
WHERE permission_id IN ('staff.profile.edit', 'staff.profile.deactivate');

UPDATE dr.permission_catalogue
SET assignable = FALSE
WHERE permission_id = 'staff.profile.create';
