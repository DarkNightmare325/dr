import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';
import { hasAnyDoctorResourceScope, hasDoctorResourceScope } from '../security/resource-scope.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function invalid(code) { throw new QueryAuthorizationError(code, 400); }

function normalizeCriteria(criteria) {
  if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)
    || Object.getPrototypeOf(criteria) !== Object.prototype
    || Object.keys(criteria).some((key) => !['startDateJalali', 'endDateJalali', 'doctorStaffId'].includes(key))) {
    invalid('INVALID_DOCTOR_REPORT_CRITERIA');
  }
  let startDateJalali;
  let endDateJalali;
  try {
    startDateJalali = normalizeJalaliDateInput(criteria.startDateJalali);
    endDateJalali = normalizeJalaliDateInput(criteria.endDateJalali);
  } catch { invalid('INVALID_DOCTOR_REPORT_DATE'); }
  const startDateGregorian = jalaliToGregorianIsoDate(startDateJalali);
  const endDateGregorian = jalaliToGregorianIsoDate(endDateJalali);
  const days = (Date.parse(endDateGregorian + 'T00:00:00Z') - Date.parse(startDateGregorian + 'T00:00:00Z')) / 86400000;
  if (days < 0 || days > 366) invalid('DOCTOR_REPORT_RANGE_MUST_BE_WITHIN_367_DAYS');
  const doctorStaffId = criteria.doctorStaffId ?? null;
  if (doctorStaffId !== null && (typeof doctorStaffId !== 'string' || !UUID.test(doctorStaffId))) invalid('INVALID_DOCTOR_STAFF_ID');
  return { startDateJalali, endDateJalali, startDateGregorian, endDateGregorian, doctorStaffId };
}
function encodeCursor(row) {
  return Buffer.from(JSON.stringify({ version: 1, date: row.service_date_gregorian, id: row.treatment_id }), 'utf8').toString('base64url');
}
function decodeCursor(value) {
  if (value === null) return null;
  try {
    const json = Buffer.from(value, 'base64url').toString('utf8');
    const decoded = JSON.parse(json);
    if (Buffer.from(json, 'utf8').toString('base64url') !== value || decoded.version !== 1
      || !/^\d{4}-\d{2}-\d{2}$/.test(decoded.date) || !UUID.test(decoded.id)) throw new Error();
    return decoded;
  } catch { invalid('INVALID_DOCTOR_REPORT_CURSOR'); }
}

export function registerDoctorPerformanceReportQuery(registry) {
  const id = 'report.doctor_performance.view';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Doctor report query registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id, resource: 'doctor_performance_report', maxExecutionMs: 9000,
    assertScope: async ({ client, actor, criteria }) => {
      if (actor?.isManager===true) return true;
      const normalized=normalizeCriteria(criteria);
      return normalized.doctorStaffId
        ? hasDoctorResourceScope(client,actor,normalized.doctorStaffId)
        : hasAnyDoctorResourceScope(client,actor);
    },
    query: async ({ client, actor, criteria, page }) => {
      const f = normalizeCriteria(criteria);
      const cursor = decodeCursor(page.cursor);
      const params = [f.startDateGregorian, f.endDateGregorian, f.doctorStaffId, actor?.isManager===true, actor?.userId??null];
      const where = "t.status = 'performed' AND t.service_date_gregorian BETWEEN $1::date AND $2::date " +
        "AND ($3::uuid IS NULL OR t.doctor_staff_id = $3::uuid) " +
        "AND ($4::boolean OR EXISTS (SELECT 1 FROM dr.user_doctor_scope_grants ds WHERE ds.user_id=$5::uuid AND ds.doctor_staff_id=t.doctor_staff_id))";
      const summary = await client.query(
        "WITH selected AS (SELECT t.id, t.performed_service_name_snapshot AS service_name FROM dr.treatment_events t WHERE " + where + "), " +
        "charges AS (SELECT e.treatment_id, e.account_type, e.amount_rial FROM dr.finance_ledger_entries e JOIN selected s ON s.id=e.treatment_id WHERE e.entry_type='treatment_charge') " +
        "SELECT count(*)::text AS treatment_count, " +
        "COALESCE((SELECT sum(amount_rial) FROM charges WHERE account_type='patient_receivable'),0)::text AS patient_charged, " +
        "COALESCE((SELECT sum(amount_rial) FROM charges WHERE account_type='insurer_receivable'),0)::text AS insurer_charged, " +
        "COALESCE((SELECT sum(a.amount_rial) FROM dr.finance_payment_allocations a JOIN dr.finance_ledger_entries charge ON charge.id=a.charge_entry_id JOIN selected selected_treatment ON selected_treatment.id=charge.treatment_id WHERE charge.account_type='patient_receivable'),0)::text AS patient_received, " +
        "COALESCE((SELECT sum(a.amount_rial) FROM dr.insurer_settlement_allocations a JOIN dr.finance_ledger_entries charge ON charge.id=a.receivable_entry_id JOIN selected selected_treatment ON selected_treatment.id=charge.treatment_id WHERE charge.account_type='insurer_receivable'),0)::text AS insurer_received, " +
        "(SELECT COALESCE(json_agg(x ORDER BY x.service_name),'[]'::json) FROM (SELECT service_name,count(*)::text AS treatment_count FROM selected GROUP BY service_name) x) AS service_breakdown " +
        "FROM selected",
        params,
      );
      const details = await client.query(
        "SELECT t.id::text AS treatment_id,t.service_date_gregorian::text AS service_date_gregorian,t.service_date_jalali::text AS service_date_jalali," +
        "t.performed_service_name_snapshot AS service_name,t.treatment_mode,t.doctor_staff_id::text AS doctor_staff_id,sm.full_name AS doctor_name," +
        "COALESCE(pc.amount_rial,0)::text AS patient_charged,COALESCE(pp.amount_rial,0)::text AS patient_received," +
        "COALESCE(ic.amount_rial,0)::text AS insurer_charged,COALESCE(ip.amount_rial,0)::text AS insurer_received " +
        "FROM dr.treatment_events t JOIN dr.staff_members sm ON sm.id=t.doctor_staff_id " +
        "LEFT JOIN LATERAL (SELECT sum(e.amount_rial) amount_rial FROM dr.finance_ledger_entries e WHERE e.treatment_id=t.id AND e.account_type='patient_receivable' AND e.entry_type='treatment_charge') pc ON TRUE " +
        "LEFT JOIN LATERAL (SELECT sum(a.amount_rial) amount_rial FROM dr.finance_payment_allocations a JOIN dr.finance_ledger_entries e ON e.id=a.charge_entry_id WHERE e.treatment_id=t.id AND e.account_type='patient_receivable') pp ON TRUE " +
        "LEFT JOIN LATERAL (SELECT sum(e.amount_rial) amount_rial FROM dr.finance_ledger_entries e WHERE e.treatment_id=t.id AND e.account_type='insurer_receivable' AND e.entry_type='treatment_charge') ic ON TRUE " +
        "LEFT JOIN LATERAL (SELECT sum(a.amount_rial) amount_rial FROM dr.insurer_settlement_allocations a JOIN dr.finance_ledger_entries e ON e.id=a.receivable_entry_id WHERE e.treatment_id=t.id) ip ON TRUE " +
        "WHERE " + where + " AND ($6::date IS NULL OR t.service_date_gregorian<$6::date OR (t.service_date_gregorian=$6::date AND t.id<$7::uuid)) " +
        "ORDER BY t.service_date_gregorian DESC,t.id DESC LIMIT $8",
        [...params, cursor?.date ?? null, cursor?.id ?? null, page.limit + 1],
      );
      const total = summary.rows[0];
      const visible = details.rows.slice(0, page.limit);
      const treatments = visible.map((r) => ({
        treatmentId: r.treatment_id, serviceDateJalali: r.service_date_jalali, serviceName: r.service_name,
        treatmentMode: r.treatment_mode, doctorStaffId: r.doctor_staff_id, doctorName: r.doctor_name,
        patientChargedRial: r.patient_charged, patientReceivedRial: r.patient_received,
        patientOutstandingRial: (BigInt(r.patient_charged)-BigInt(r.patient_received)).toString(),
        insurerChargedRial: r.insurer_charged, insurerReceivedRial: r.insurer_received,
        insurerOutstandingRial: (BigInt(r.insurer_charged)-BigInt(r.insurer_received)).toString(),
      }));
      return {
        items: [{
          reportType: 'doctor_performance', startDateJalali: f.startDateJalali, endDateJalali: f.endDateJalali,
          doctorStaffId: f.doctorStaffId, treatmentCount: total.treatment_count,
          patientChargedRial: total.patient_charged, patientReceivedRial: total.patient_received,
          patientOutstandingRial: (BigInt(total.patient_charged)-BigInt(total.patient_received)).toString(),
          insurerChargedRial: total.insurer_charged, insurerReceivedRial: total.insurer_received,
          insurerOutstandingRial: (BigInt(total.insurer_charged)-BigInt(total.insurer_received)).toString(),
          serviceBreakdown: total.service_breakdown, treatments,
        }],
        nextCursor: details.rows.length > page.limit && visible.length ? encodeCursor(visible[visible.length-1]) : null,
      };
    },
  }));
  return registry;
}
