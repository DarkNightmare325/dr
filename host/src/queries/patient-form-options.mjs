import { QueryAuthorizationError } from '../security/query-authorization.mjs';
const QUERY_ID = 'patient.form_options.view';
const OPTION_SETS = Object.freeze([
  { optionSet: 'education', databaseKey: 'education' },
  { optionSet: 'maritalStatus', databaseKey: 'marital_status' },
  { optionSet: 'acquaintance', databaseKey: 'acquaintance' },
]);
export function registerPatientFormOptionsQuery(registry) {
  if (!(registry instanceof Map) || registry.has(QUERY_ID)) throw new TypeError('A query registry without patient form options is required.');
  registry.set(QUERY_ID, Object.freeze({
    permissionId: QUERY_ID, resource: 'patient_profile_options', maxExecutionMs: 3000, assertScope: async () => true,
    query: async ({ client, criteria, page }) => {
      if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)
        || Object.getPrototypeOf(criteria) !== Object.prototype || Object.keys(criteria).length !== 0) {
        throw new QueryAuthorizationError('INVALID_PATIENT_FORM_OPTIONS_CRITERIA', 400);
      }
      if (!page || page.limit < OPTION_SETS.length) throw new QueryAuthorizationError('INVALID_PATIENT_FORM_OPTIONS_PAGE', 400);
      const result = await client.query(
        'SELECT option_set, option_value, sort_order FROM (SELECT option_set, option_value, sort_order, option_key, ' +
        'row_number() OVER (PARTITION BY option_set ORDER BY sort_order, option_key) AS option_rank ' +
        'FROM dr.patient_profile_options WHERE is_active = TRUE) AS active_options ' +
        'WHERE option_rank <= 31 ORDER BY option_set, sort_order, option_key',
      );
      const grouped = new Map(OPTION_SETS.map((set) => [set.databaseKey, []]));
      for (const row of result.rows) {
        const bucket = grouped.get(row.option_set);
        if (!bucket) throw new QueryAuthorizationError('INVALID_PATIENT_FORM_OPTIONS_DATA', 500);
        bucket.push({ value: row.option_value, sortOrder: row.sort_order });
      }
      if ([...grouped.values()].some((items) => items.length > 30)) throw new QueryAuthorizationError('PATIENT_FORM_OPTIONS_LIMIT_EXCEEDED', 500);
      return { items: OPTION_SETS.map((set) => ({ optionSet: set.optionSet, options: grouped.get(set.databaseKey) })), nextCursor: null };
    },
  }));
  return registry;
}
