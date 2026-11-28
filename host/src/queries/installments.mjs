import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import {
  hasPatientResourceScope,
  hasAnyPatientOrDoctorResourceScope,
} from '../security/resource-scope.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CURSOR_FIELDS = Object.freeze(['planNumber','id']);
const PAYMENT_CURSOR_FIELDS = Object.freeze(['id']);

function fail(code, status = 400) {
  throw new QueryAuthorizationError(code, status);
}

function exactCriteria(criteria, allowed) {
  if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)
    || Object.getPrototypeOf(criteria) !== Object.prototype
    || Object.keys(criteria).some((key) => !allowed.includes(key))) fail('INVALID_QUERY_CRITERIA');
}

function decodeCursor(value) {
  if (value == null) return null;
  let parsed;
  try {
    const json = Buffer.from(value, 'base64url').toString('utf8');
    parsed = JSON.parse(json);
    if (Buffer.from(json, 'utf8').toString('base64url') !== value) throw new Error('non-canonical');
  } catch {
    fail('INVALID_QUERY_CURSOR');
  }
  let planNumber;
  try { planNumber = BigInt(parsed?.planNumber); } catch { fail('INVALID_QUERY_CURSOR'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
    || Object.keys(parsed).sort().join(',') !== CURSOR_FIELDS.slice().sort().join(',')
    || typeof parsed.planNumber !== 'string' || !/^[1-9][0-9]{0,18}$/.test(parsed.planNumber)
    || planNumber > 9223372036854775807n
    || typeof parsed.id !== 'string' || !UUID.test(parsed.id)) fail('INVALID_QUERY_CURSOR');
  return parsed;
}

function encodeCursor(row) {
  return Buffer.from(JSON.stringify({ planNumber: String(row.plan_number), id: row.id }), 'utf8').toString('base64url');
}

function decodePaymentCursor(value) {
  if (value == null) return null;
  let parsed;
  try {
    const json = Buffer.from(value, 'base64url').toString('utf8');
    parsed = JSON.parse(json);
    if (Buffer.from(json, 'utf8').toString('base64url') !== value) throw new Error('non-canonical');
  } catch {
    fail('INVALID_QUERY_CURSOR');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
    || Object.keys(parsed).sort().join(',') !== PAYMENT_CURSOR_FIELDS.join(',')
    || typeof parsed.id !== 'string' || !UUID.test(parsed.id)) fail('INVALID_QUERY_CURSOR');
  return parsed;
}

function encodePaymentCursor(row) {
  return Buffer.from(JSON.stringify({ id: String(row.installment_id) }), 'utf8').toString('base64url');
}


function planProjectionSql() {
  return `
    SELECT p.id::text AS id,
      p.plan_number::text AS plan_number,
      p.patient_id::text AS patient_id,
      p.total_amount_rial::text AS total_amount_rial,
      p.downpayment_amount_rial::text AS downpayment_amount_rial,
      p.installment_count,
      p.first_due_date_jalali::text AS first_due_date_jalali,
      p.status, p.notes, p.creator_label_snapshot,
      p.created_date_jalali::text AS created_date_jalali,
      p.created_at_utc,
      pt.file_number::text AS file_number,
      pt.first_name, pt.last_name,
      COALESCE((SELECT sum(i.amount_rial) FROM dr.patient_installments i WHERE i.plan_id=p.id),0)::text AS scheduled_amount_rial,
      COALESCE((SELECT sum(i.paid_amount_rial) FROM dr.patient_installments i WHERE i.plan_id=p.id),0)::text AS paid_amount_rial,
      (SELECT jsonb_agg(jsonb_build_object(
        'installmentId', i.id::text,
        'installmentIndex', i.installment_index,
        'dueDateJalali', i.due_date_jalali::text,
        'amountRial', i.amount_rial::text,
        'paidAmountRial', i.paid_amount_rial::text,
        'remainingAmountRial', (i.amount_rial-i.paid_amount_rial)::text,
        'status', i.status,
        'paidDateJalali', i.paid_date_jalali::text
      ) ORDER BY i.installment_index)
       FROM dr.patient_installments i WHERE i.plan_id=p.id) AS installments,
      (SELECT jsonb_agg(jsonb_build_object(
        'receiptId', r.ledger_entry_id::text,
        'receiptNumber', r.receipt_number::text,
        'receiptKind', r.receipt_kind,
        'installmentId', r.installment_id::text,
        'amountRial', r.amount_rial::text,
        'paymentMethod', e.payment_method,
        'paymentReference', e.payment_reference,
        'createdAtUtc', r.created_at_utc,
        'reversed', (rv.original_ledger_entry_id IS NOT NULL),
        'reversalReason', rv.reason,
        'reversedBy', rv.actor_label_snapshot,
        'reversedAtUtc', rv.created_at_utc
      ) ORDER BY r.receipt_number)
       FROM dr.patient_installment_receipts r
       JOIN dr.finance_ledger_entries e ON e.id = r.ledger_entry_id
       LEFT JOIN dr.patient_installment_payment_reversals rv ON rv.original_ledger_entry_id = r.ledger_entry_id
       WHERE r.plan_id = p.id) AS receipts,
      (SELECT jsonb_agg(jsonb_build_object(
        'eventId', ev.id::text,
        'eventKind', ev.event_kind,
        'amountRial', ev.amount_rial::text,
        'reason', ev.reason,
        'actor', ev.actor_label_snapshot,
        'createdAtUtc', ev.created_at_utc
      ) ORDER BY ev.created_at_utc, ev.id)
       FROM dr.patient_installment_plan_events ev WHERE ev.plan_id = p.id) AS events
    FROM dr.patient_installment_plans p
    JOIN dr.patients pt ON pt.id=p.patient_id
  `;
}

async function readPlanList({ client, criteria, page, actor, clinicWide }) {
  const allowed = clinicWide ? ['patientId','includeVoided'] : ['patientId','includeVoided'];
  exactCriteria(criteria, allowed);
  const patientId = criteria.patientId ?? null;
  if (!clinicWide && patientId === null) fail('INVALID_PATIENT_ID');
  if (patientId !== null && (typeof patientId !== 'string' || !UUID.test(patientId))) fail('INVALID_PATIENT_ID');
  const includeVoided = criteria.includeVoided ?? false;
  if (typeof includeVoided !== 'boolean') fail('INVALID_QUERY_CRITERIA');
  if (!clinicWide && patientId && !(await hasPatientResourceScope(client, actor, patientId))) fail('RESOURCE_SCOPE_DENIED', 403);
  if (!clinicWide && !patientId && !(await hasAnyPatientOrDoctorResourceScope(client, actor))) fail('RESOURCE_SCOPE_DENIED', 403);
  const cursor = decodeCursor(page.cursor);
  const result = await client.query(
    planProjectionSql() +
    'WHERE ($1::uuid IS NULL OR p.patient_id=$1::uuid) ' +
    'AND ($2::boolean OR p.status <> \'voided\') ' +
    'AND ($3::boolean OR EXISTS (SELECT 1 FROM dr.user_patient_scope_grants ps WHERE ps.user_id=$4::uuid AND ps.patient_id=p.patient_id) ' +
      'OR EXISTS (SELECT 1 FROM dr.user_doctor_scope_grants ds WHERE ds.user_id=$4::uuid AND ds.doctor_staff_id=pt.primary_doctor_id)) ' +
    'AND ($5::bigint IS NULL OR p.plan_number < $5::bigint OR (p.plan_number=$5::bigint AND p.id < $6::uuid)) ' +
    'ORDER BY p.plan_number DESC,p.id DESC LIMIT $7',
    [patientId, includeVoided, actor?.isManager === true || clinicWide === true, actor?.userId ?? null,
      cursor?.planNumber ?? null, cursor?.id ?? null, page.limit + 1],
  );
  const hasMore = result.rows.length > page.limit;
  const visible = result.rows.slice(0, page.limit);
  const items = visible.map((row) => ({
    planId: row.id,
    planNumber: row.plan_number,
    patientId: row.patient_id,
    fileNumber: row.file_number,
    patientName: [row.first_name, row.last_name].filter(Boolean).join(' '),
    totalAmountRial: row.total_amount_rial,
    downpaymentAmountRial: row.downpayment_amount_rial,
    installmentCount: row.installment_count,
    firstDueDateJalali: row.first_due_date_jalali,
    scheduledAmountRial: row.scheduled_amount_rial,
    paidAmountRial: row.paid_amount_rial,
    remainingAmountRial: (BigInt(row.scheduled_amount_rial) - BigInt(row.paid_amount_rial)).toString(),
    status: row.status,
    notes: row.notes,
    createdBy: row.creator_label_snapshot,
    createdDateJalali: row.created_date_jalali,
    createdAtUtc: row.created_at_utc,
    installments: Array.isArray(row.installments) ? row.installments : [],
    receipts: Array.isArray(row.receipts) ? row.receipts : [],
    events: Array.isArray(row.events) ? row.events : [],
  }));
  return {
    items,
    nextCursor: hasMore ? encodeCursor(visible[visible.length - 1]) : null,
  };
}

export function registerInstallmentQueries(registry) {
  const patientViewId = 'installment.patient.view';
  if (!(registry instanceof Map) || registry.has(patientViewId)) throw new TypeError('Installment patient query registry collision.');
  registry.set(patientViewId, Object.freeze({
    permissionId: patientViewId,
    resource: 'patient_installment',
    maxExecutionMs: 5000,
    assertScope: async ({ client, actor, criteria }) => hasPatientResourceScope(client, actor, criteria?.patientId),
    query: (context) => readPlanList({ ...context, clinicWide: false }),
  }));

  const registerId = 'installment.register.view_all';
  if (registry.has(registerId)) throw new TypeError('Installment register query registry collision.');
  registry.set(registerId, Object.freeze({
    permissionId: registerId,
    resource: 'patient_installment',
    maxExecutionMs: 7000,
    // This is an explicit clinic-wide grant. executeAuthorizedQuery checks the exact
    // assignable permission before reaching this query; no role/title inference is used.
    assertScope: async () => true,
    query: (context) => readPlanList({ ...context, clinicWide: true }),
  }));

  const paymentId = 'installment.payment.record';
  if (registry.has(paymentId)) throw new TypeError('Installment payment-options query registry collision.');
  registry.set(paymentId, Object.freeze({
    permissionId: paymentId,
    resource: 'patient_installment',
    maxExecutionMs: 4000,
    assertScope: async ({ client, actor, criteria }) => hasPatientResourceScope(client, actor, criteria?.patientId),
    query: async ({ client, actor, criteria, page }) => {
      exactCriteria(criteria, ['patientId']);
      if (typeof criteria.patientId !== 'string' || !UUID.test(criteria.patientId)) fail('INVALID_PATIENT_ID');
      if (!(await hasPatientResourceScope(client, actor, criteria.patientId)) ) fail('RESOURCE_SCOPE_DENIED', 403);
      const cursor = decodePaymentCursor(page.cursor);
      const result = await client.query(
        'SELECT p.id::text AS plan_id,i.id::text AS installment_id,' +
        '(i.amount_rial-i.paid_amount_rial)::text AS remaining_amount_rial ' +
        'FROM dr.patient_installment_plans p JOIN dr.patient_installments i ON i.plan_id=p.id ' +
        'WHERE p.patient_id=$1::uuid AND p.status=\'active\' AND i.paid_amount_rial<i.amount_rial ' +
        'AND ($2::uuid IS NULL OR i.id > $2::uuid) ' +
        'ORDER BY i.id LIMIT $3',
        [criteria.patientId, cursor?.id ?? null, page.limit + 1],
      );

      // The payment-only projection intentionally excludes plan number, due date,
      // schedule, paid status, historical receipts and every other plan detail.
      const hasMore = result.rows.length > page.limit;
      const visible = result.rows.slice(0, page.limit);
      return {
        items: visible.map((row) => ({
          planId: row.plan_id,
          installmentId: row.installment_id,
          remainingAmountRial: row.remaining_amount_rial,
        })),
        nextCursor: hasMore ? encodePaymentCursor(visible[visible.length - 1]) : null,
      };
    },
  }));
  return registry;
}
