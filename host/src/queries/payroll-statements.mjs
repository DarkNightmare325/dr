import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { hasAnyStaffResourceScope } from '../security/resource-scope.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function invalid(code) { throw new QueryAuthorizationError(code, 400); }
function decodeCursor(value) {
  if (value === null) return null;
  try {
    const json = Buffer.from(value, 'base64url').toString('utf8');
    const cursor = JSON.parse(json);
    if (Buffer.from(json, 'utf8').toString('base64url') !== value
      || !cursor || Object.keys(cursor).sort().join(',') !== 'id,periodKey,revision,staffId'
      || !/^\d{4}-(0[1-9]|1[0-2])$/.test(cursor.periodKey) || !Number.isSafeInteger(cursor.revision)
      || cursor.revision < 1 || !UUID.test(cursor.id) || !UUID.test(cursor.staffId)) throw new Error();
    return cursor;
  } catch { invalid('INVALID_PAYROLL_STATEMENT_CURSOR'); }
}
function encodeCursor(row) {
  return Buffer.from(JSON.stringify({
    periodKey: row.period_key, staffId: row.staff_id, revision: row.revision, id: row.statement_id,
  }), 'utf8').toString('base64url');
}

export function registerPayrollStatementQuery(registry) {
  const id = 'payroll.employee.view';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Payroll statement query registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id, resource: 'payroll_statements', maxExecutionMs: 5000,
    assertScope: async ({ client, actor }) => hasAnyStaffResourceScope(client, actor),
    query: async ({ client, actor, criteria, page }) => {
      if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)
        || Object.getPrototypeOf(criteria) !== Object.prototype
        || Object.keys(criteria).some((key) => !['periodKey', 'staffId'].includes(key))) invalid('INVALID_PAYROLL_STATEMENT_QUERY');
      const periodKey = criteria.periodKey ?? null;
      const staffId = criteria.staffId ?? null;
      if (periodKey !== null && (typeof periodKey !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey))) invalid('INVALID_PAYROLL_PERIOD_KEY');
      if (staffId !== null && (typeof staffId !== 'string' || !UUID.test(staffId))) invalid('INVALID_PAYROLL_STAFF_ID');
      const cursor = decodeCursor(page.cursor);
      const result = await client.query(
        "SELECT s.id::text AS statement_id,s.staff_id::text AS staff_id,s.staff_name_snapshot,s.staff_position_snapshot," +
        "s.period_key,s.revision,s.compensation_snapshot,s.attendance_snapshot,s.lines_snapshot," +
        "s.gross_amount_rial::text AS gross_amount_rial,s.deduction_amount_rial::text AS deduction_amount_rial," +
        "s.net_amount_rial::text AS net_amount_rial,COALESCE(paid.amount_rial,0)::text AS paid_amount_rial," +
        "(s.net_amount_rial-COALESCE(paid.amount_rial,0))::text AS outstanding_amount_rial," +
        "s.issued_at_utc,p.start_date_jalali::text AS start_date_jalali,p.end_date_jalali::text AS end_date_jalali " +
        "FROM dr.payroll_statements s JOIN dr.payroll_periods p ON p.id=s.payroll_period_id " +
        "LEFT JOIN LATERAL (SELECT sum(x.amount_rial) AS amount_rial FROM dr.employee_payroll_payments x WHERE x.statement_id=s.id) paid ON TRUE " +
        "WHERE ($1::text IS NULL OR s.period_key=$1) AND ($2::uuid IS NULL OR s.staff_id=$2::uuid) " +
        "AND ($3::boolean OR EXISTS (SELECT 1 FROM dr.user_staff_scope_grants ss WHERE ss.user_id=$4::uuid AND ss.staff_id=s.staff_id)) " +
        "AND ($5::text IS NULL OR s.period_key<$5 OR (s.period_key=$5 AND s.staff_id>$6::uuid) " +
        "OR (s.period_key=$5 AND s.staff_id=$6::uuid AND s.revision<$7) " +
        "OR (s.period_key=$5 AND s.staff_id=$6::uuid AND s.revision=$7 AND s.id<$8::uuid)) " +
        "ORDER BY s.period_key DESC,s.staff_id ASC,s.revision DESC,s.id DESC LIMIT $9",
        [periodKey, staffId, actor?.isManager===true, actor?.userId??null,
          cursor?.periodKey ?? null, cursor?.staffId ?? null, cursor?.revision ?? null, cursor?.id ?? null, page.limit + 1],
      );
      const visible = result.rows.slice(0, page.limit);
      return {
        items: visible.map((row) => ({
          statementId: row.statement_id, staffId: row.staff_id, staffName: row.staff_name_snapshot,
          staffPosition: row.staff_position_snapshot, periodKey: row.period_key, revision: row.revision,
          startDateJalali: row.start_date_jalali, endDateJalali: row.end_date_jalali,
          compensation: row.compensation_snapshot, attendance: row.attendance_snapshot, lines: row.lines_snapshot,
          grossAmountRial: row.gross_amount_rial, deductionAmountRial: row.deduction_amount_rial,
          netAmountRial: row.net_amount_rial, paidAmountRial: row.paid_amount_rial,
          outstandingAmountRial: row.outstanding_amount_rial, issuedAtUtc: row.issued_at_utc,
        })),
        nextCursor: result.rows.length > page.limit && visible.length ? encodeCursor(visible[visible.length - 1]) : null,
      };
    },
  }));
  return registry;
}
