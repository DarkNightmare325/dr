import { CommandAuthorizationError } from '../security/command-authorization.mjs';
const ADD_ID = 'clinic.options.add';
const EDIT_ID = 'clinic.options.edit';
const OPTION_SETS = Object.freeze({
  education: Object.freeze({ databaseKey: 'education', maxLength: 120, errorCode: 'INVALID_EDUCATION' }),
  maritalStatus: Object.freeze({ databaseKey: 'marital_status', maxLength: 80, errorCode: 'INVALID_MARITAL_STATUS' }),
  acquaintance: Object.freeze({ databaseKey: 'acquaintance', maxLength: 200, errorCode: 'INVALID_ACQUAINTANCE' }),
});
function fail(code, status = 400) { throw new CommandAuthorizationError(code, status); }
function requireManager(actor) { if (actor?.isManager !== true) fail('MANAGER_REQUIRED', 403); }
function exactObject(value, keys, code) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype
    || Object.keys(value).sort().join(',') !== [...keys].sort().join(',')) fail(code);
}
function normalizeOptionValue(value, optionSet) {
  if (typeof optionSet !== 'string' || !Object.hasOwn(OPTION_SETS, optionSet) || typeof value !== 'string') fail('INVALID_PATIENT_OPTION_SET');
  const definition = OPTION_SETS[optionSet];
  if (/[\u0000-\u001f\u007f]/.test(value)) fail(definition.errorCode);
  const normalized = value.normalize('NFC').trim();
  if (normalized.length < 1 || normalized.length > definition.maxLength) fail(definition.errorCode);
  return normalized;
}
function normalizeBatch(payload) {
  exactObject(payload, Object.keys(OPTION_SETS), 'INVALID_PATIENT_FORM_OPTIONS_PAYLOAD');
  const result = {};
  for (const optionSet of Object.keys(OPTION_SETS)) {
    const raw = payload[optionSet];
    if (!Array.isArray(raw) || raw.length > 30) fail('INVALID_PATIENT_FORM_OPTIONS_LIST');
    const seen = new Set();
    result[optionSet] = raw.map((entry) => {
      const value = normalizeOptionValue(entry, optionSet);
      const key = value.toLowerCase();
      if (seen.has(key)) fail('DUPLICATE_PATIENT_FORM_OPTION');
      seen.add(key);
      return value;
    });
  }
  return result;
}
async function addOption({ client, actor, payload }) {
  requireManager(actor);
  exactObject(payload, ['optionSet', 'value'], 'INVALID_PATIENT_FORM_OPTION_PAYLOAD');
  const optionSet = payload.optionSet;
  if (typeof optionSet !== 'string' || !Object.hasOwn(OPTION_SETS, optionSet)) fail('INVALID_PATIENT_OPTION_SET');
  const definition = OPTION_SETS[optionSet];
  const value = normalizeOptionValue(payload.value, optionSet);
  const inserted = await client.query(
    'INSERT INTO dr.patient_profile_options (option_set, option_value, sort_order, is_active) ' +
    'VALUES ($1, $2, COALESCE((SELECT MAX(sort_order) + 10 FROM dr.patient_profile_options WHERE option_set = $1), 10), TRUE) ' +
    'ON CONFLICT (option_set, option_key) DO NOTHING RETURNING option_value',
    [definition.databaseKey, value],
  );
  if (inserted.rowCount !== 1) fail('PATIENT_FORM_OPTION_ALREADY_EXISTS', 409);
  return { result: { optionSet, value: inserted.rows[0].option_value, added: true }, auditDetails: { optionSet, optionAdded: true } };
}
async function editOptions({ client, actor, payload }) {
  requireManager(actor);
  const normalized = normalizeBatch(payload);
  await client.query("UPDATE dr.patient_profile_options SET is_active = FALSE, updated_at_utc = clock_timestamp() WHERE option_set IN ('education', 'marital_status', 'acquaintance') AND is_active = TRUE");
  const counts = {};
  for (const [optionSet, definition] of Object.entries(OPTION_SETS)) {
    const values = normalized[optionSet];
    if (values.length) {
      await client.query(
        'INSERT INTO dr.patient_profile_options (option_set, option_value, sort_order, is_active) ' +
        'SELECT $1, item.option_value, (item.ordinality * 10)::integer, TRUE FROM unnest($2::text[]) WITH ORDINALITY AS item(option_value, ordinality) ' +
        'ON CONFLICT (option_set, option_key) DO UPDATE SET option_value = EXCLUDED.option_value, sort_order = EXCLUDED.sort_order, is_active = TRUE, updated_at_utc = clock_timestamp()',
        [definition.databaseKey, values],
      );
    }
    counts[optionSet] = values.length;
  }
  return { result: { updated: true, activeOptionCounts: counts }, auditDetails: { activeOptionCounts: counts, inactiveValuesRetained: true } };
}
export function registerPatientFormOptionCommands(registry) {
  if (!(registry instanceof Map) || registry.has(ADD_ID) || registry.has(EDIT_ID)) throw new TypeError('A command registry without patient form option commands is required.');
  registry.set(ADD_ID, Object.freeze({ permissionId: ADD_ID, entityType: 'clinic_setting', resource: 'clinic_patient_form_options',
    maxExecutionMs: 5000, assertScope: async ({ actor }) => actor?.isManager === true, operation: addOption }));
  registry.set(EDIT_ID, Object.freeze({ permissionId: EDIT_ID, entityType: 'clinic_setting', resource: 'clinic_patient_form_options',
    maxExecutionMs: 8000, assertScope: async ({ actor }) => actor?.isManager === true, operation: editOptions }));
  return registry;
}
