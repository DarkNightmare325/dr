import { CommandAuthorizationError } from './security/command-authorization.mjs';
const OPTION_FIELDS = Object.freeze([
  { field: 'education', column: 'education', optionSet: 'education', errorCode: 'INVALID_EDUCATION' },
  { field: 'maritalStatus', column: 'marital_status', optionSet: 'marital_status', errorCode: 'INVALID_MARITAL_STATUS' },
  { field: 'acquaintance', column: 'acquaintance', optionSet: 'acquaintance', errorCode: 'INVALID_ACQUAINTANCE' },
]);
// New selections must be active. Unchanged historical selections may remain after deactivation.
export async function assertPatientProfileOptionValues(client, values, { currentValues = null } = {}) {
  for (const definition of OPTION_FIELDS) {
    const value = values?.[definition.field];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'string') throw new CommandAuthorizationError(definition.errorCode, 400);
    if (currentValues && currentValues[definition.column] === value) continue;
    const result = await client.query(
      'SELECT 1 FROM dr.patient_profile_options WHERE option_set = $1 AND option_key = lower($2) AND is_active = TRUE FOR SHARE',
      [definition.optionSet, value],
    );
    if (result.rowCount !== 1) throw new CommandAuthorizationError(definition.errorCode, 400);
  }
}
