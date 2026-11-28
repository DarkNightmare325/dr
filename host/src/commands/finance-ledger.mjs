import { randomUUID } from 'node:crypto';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';
import { hasPatientResourceScope, hasInsurerResourceScope } from '../security/resource-scope.mjs';
import { assertCurrentWorkdayOpen, assertWorkdaysOpen as assertOpenWorkdays } from './workdays.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_RIAL = 9223372036854775807n;
function fail(code, status = 400) { throw new CommandAuthorizationError(code, status); }
function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) fail('INVALID_FINANCE_PAYLOAD');
}
function rial(value, code) {
  const s = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof s !== 'string' || !/^[1-9][0-9]{0,18}$/.test(s) || BigInt(s) > MAX_RIAL) fail(code);
  return s;
}
function nonNegativeRial(value, code) {
  const s = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof s !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(s) || BigInt(s) > MAX_RIAL) fail(code);
  return s;
}
function optionalText(value, code, max) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > max || /[\u0000-\u001f\u007f]/.test(value)) fail(code);
  return value.trim() || null;
}
function register(registry, id, operation) {
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Finance command registry collision.');
  registry.set(id, Object.freeze({ permissionId: id, entityType: 'finance', resource: 'patient_finance', maxExecutionMs: 7000, assertScope: async () => true, operation }));
}
function parseTreatmentPayload(payload) {
  object(payload);
  if (Object.keys(payload).some((k) => !['treatmentId','patientAmountRial','insurerAmountRial','grossAmountRial','patientShareBeforeDiscountRial','treatmentDiscountRial','isFullDiscount','discountCategory','discountReason'].includes(k))) fail('UNEXPECTED_FINANCE_FIELD');
  if (typeof payload.treatmentId !== 'string' || !UUID.test(payload.treatmentId)) fail('INVALID_TREATMENT_ID');
  const patientAmount = payload.patientAmountRial == null ? null : nonNegativeRial(payload.patientAmountRial, 'INVALID_PATIENT_AMOUNT');
  const insurerAmount = payload.insurerAmountRial == null ? null : nonNegativeRial(payload.insurerAmountRial, 'INVALID_INSURER_AMOUNT');
  const grossAmount = payload.grossAmountRial == null ? null : nonNegativeRial(payload.grossAmountRial, 'INVALID_GROSS_AMOUNT');
  const patientShareBeforeDiscount = payload.patientShareBeforeDiscountRial == null ? null : nonNegativeRial(payload.patientShareBeforeDiscountRial, 'INVALID_PATIENT_SHARE_BEFORE_DISCOUNT');
  const treatmentDiscount = payload.treatmentDiscountRial == null ? '0' : nonNegativeRial(payload.treatmentDiscountRial, 'INVALID_TREATMENT_DISCOUNT');
  if (payload.isFullDiscount !== undefined && typeof payload.isFullDiscount !== 'boolean') fail('INVALID_FULL_DISCOUNT_FLAG');
  return { treatmentId: payload.treatmentId, patientAmount, insurerAmount, grossAmount, patientShareBeforeDiscount, treatmentDiscount, isFullDiscount: payload.isFullDiscount === true, discountCategory: optionalText(payload.discountCategory, 'INVALID_DISCOUNT_CATEGORY', 80), discountReason: optionalText(payload.discountReason, 'INVALID_DISCOUNT_REASON', 500) };
}
function resolveModeDAmounts(treatment) {
  const total = treatment.tariff_contract_price_rial_snapshot;
  if (total === null) fail('MODE_D_CONTRACT_PRICE_MISSING');
  const contract = BigInt(total);
  let patient = treatment.tariff_patient_share_rial_snapshot === null ? null : BigInt(treatment.tariff_patient_share_rial_snapshot);
  let insurer = treatment.tariff_insurer_share_rial_snapshot === null ? null : BigInt(treatment.tariff_insurer_share_rial_snapshot);
  const patientPercent = treatment.tariff_patient_share_percent_snapshot === null ? null : Number(treatment.tariff_patient_share_percent_snapshot);
  const insurerPercent = treatment.tariff_insurer_share_percent_snapshot === null ? null : Number(treatment.tariff_insurer_share_percent_snapshot);
  if (patient === null && patientPercent !== null) patient = (contract * BigInt(Math.round(patientPercent * 100)) + 5000n) / 10000n;
  if (insurer === null && insurerPercent !== null) insurer = (contract * BigInt(Math.round(insurerPercent * 100)) + 5000n) / 10000n;
  if (patient === null && insurer !== null) patient = contract - insurer;
  if (insurer === null && patient !== null) insurer = contract - patient;
  if (patient === null || insurer === null || patient < 0n || insurer < 0n || patient + insurer !== contract) fail('MODE_D_SHARE_SPLIT_INCOMPLETE_OR_MISMATCHED');
  return { patient: patient.toString(), insurer: insurer.toString() };
}
async function postTreatment({ client, actor, payload, assertWorkdayOpen = assertCurrentWorkdayOpen }) {
  const value = parseTreatmentPayload(payload);
  const treatmentIdentity = await client.query(
    'SELECT patient_id::text AS patient_id, service_date_jalali::text AS service_date_jalali FROM dr.treatment_events WHERE id = $1::uuid',
    [value.treatmentId],
  );
  if (treatmentIdentity.rowCount !== 1) fail('PERFORMED_TREATMENT_NOT_FOUND', 404);
  if (!(await hasPatientResourceScope(client, actor, treatmentIdentity.rows[0].patient_id))) fail('RESOURCE_SCOPE_DENIED', 403);
  const patientLock = await client.query('SELECT id FROM dr.patients WHERE id = $1::uuid AND is_active = TRUE FOR UPDATE', [treatmentIdentity.rows[0].patient_id]);
  if (patientLock.rowCount !== 1) fail('ACTIVE_PATIENT_NOT_FOUND', 404);
  const treatmentResult = await client.query(
    "SELECT id::text AS id, patient_id::text AS patient_id, service_date_jalali::text AS service_date_jalali, treatment_mode, status, performed_service_name_snapshot, tariff_contract_price_rial_snapshot::text, tariff_patient_share_rial_snapshot::text, tariff_patient_share_percent_snapshot::text, tariff_insurer_share_rial_snapshot::text, tariff_insurer_share_percent_snapshot::text FROM dr.treatment_events WHERE id = $1::uuid AND patient_id = $2::uuid FOR UPDATE",
    [value.treatmentId, treatmentIdentity.rows[0].patient_id],
  );
  if (treatmentResult.rowCount !== 1 || treatmentResult.rows[0].status !== 'performed') fail('PERFORMED_TREATMENT_NOT_FOUND', 404);
  const treatment = treatmentResult.rows[0];
  await assertWorkdayOpen(client, { dateJalali: treatment.service_date_jalali });
  let amounts;
  let financial;
  if (treatment.treatment_mode === 'D') {
    if (value.patientAmount !== null || value.insurerAmount !== null || value.grossAmount !== null
      || value.patientShareBeforeDiscount !== null || value.treatmentDiscount !== '0'
      || value.isFullDiscount || value.discountCategory || value.discountReason) fail('MODE_D_AMOUNTS_ARE_SNAPSHOT_DERIVED');
    amounts = resolveModeDAmounts(treatment);
    financial = {
      gross: treatment.tariff_contract_price_rial_snapshot,
      patientBefore: amounts.patient, patientAfter: amounts.patient,
      insurer: amounts.insurer, discount: '0', fullDiscount: false,
      discountCategory: null, discountReason: null,
    };
  } else {
    if (value.grossAmount === null || value.patientShareBeforeDiscount === null) fail('TREATMENT_FINANCIAL_SNAPSHOT_REQUIRED');
    if (value.insurerAmount !== null && value.insurerAmount !== '0') fail('INSURER_AMOUNT_ONLY_ALLOWED_FOR_MODE_D');
    const discount = BigInt(value.treatmentDiscount);
    const patientBefore = BigInt(value.patientShareBeforeDiscount);
    if (discount > patientBefore) fail('TREATMENT_DISCOUNT_EXCEEDS_PATIENT_SHARE');
    if (BigInt(value.grossAmount) !== patientBefore) fail('GROSS_AMOUNT_MUST_MATCH_PATIENT_SHARE_FOR_NON_INSURANCE');
    const patientAfter = patientBefore - discount;
    if (value.patientAmount !== null && value.patientAmount !== patientAfter.toString()) fail('PATIENT_AMOUNT_MISMATCH');
    const isFullDiscount = value.isFullDiscount;
    if (isFullDiscount !== (patientAfter === 0n && discount === BigInt(value.grossAmount))) fail('FULL_DISCOUNT_FLAG_MISMATCH');
    if (discount > 0n && !value.discountReason) fail('TREATMENT_DISCOUNT_REASON_REQUIRED');
    amounts = { patient: patientAfter.toString(), insurer: '0' };
    financial = { gross: value.grossAmount, patientBefore: value.patientShareBeforeDiscount,
      patientAfter: patientAfter.toString(), insurer: '0', discount: value.treatmentDiscount,
      fullDiscount: isFullDiscount, discountCategory: value.discountCategory, discountReason: value.discountReason };
  }
  const exists = await client.query("SELECT 1 FROM dr.finance_ledger_entries WHERE source_key IN ($1, $2) UNION ALL SELECT 1 FROM dr.treatment_financial_snapshots WHERE treatment_id = $3::uuid LIMIT 1", ['treatment:' + value.treatmentId, 'treatment-insurer:' + value.treatmentId, value.treatmentId]);
  if (exists.rowCount) fail('TREATMENT_ALREADY_POSTED', 409);
  const financialSnapshotId = randomUUID();
  await client.query(
    'INSERT INTO dr.treatment_financial_snapshots (id,treatment_id,gross_amount_rial,patient_share_before_discount_rial,patient_share_after_discount_rial,insurer_share_rial,treatment_discount_rial,is_full_discount,discount_category,discount_reason,currency_code,created_by_user_id) VALUES ($1::uuid,$2::uuid,$3::bigint,$4::bigint,$5::bigint,$6::bigint,$7::bigint,$8,$9,$10,\'IRR\',$11::uuid)',
    [financialSnapshotId,value.treatmentId,financial.gross,financial.patientBefore,financial.patientAfter,financial.insurer,financial.discount,financial.fullDiscount,financial.discountCategory,financial.discountReason,actor.userId],
  );
  const createdIds = [];
  if (BigInt(amounts.patient) > 0n) {
    const id = randomUUID();
    await client.query(
      "INSERT INTO dr.finance_ledger_entries (id, patient_id, account_type, entry_type, direction, amount_rial, treatment_id, source_key, description_snapshot, created_by_user_id) VALUES ($1::uuid, $2::uuid, 'patient_receivable', 'treatment_charge', 'debit', $3::bigint, $4::uuid, $5, $6, $7::uuid)",
      [id, treatment.patient_id, amounts.patient, value.treatmentId, 'treatment:' + value.treatmentId, treatment.performed_service_name_snapshot, actor.userId],
    );
    createdIds.push(id);
    let remaining = BigInt(amounts.patient);
    const credits = await client.query(
      "SELECT e.id::text AS id, e.amount_rial::text AS amount_rial, COALESCE((SELECT sum(a.amount_rial) FROM dr.finance_payment_allocations a WHERE a.payment_entry_id = e.id),0)::text AS allocated FROM dr.finance_ledger_entries e WHERE e.patient_id = $1::uuid AND e.account_type = 'patient_receivable' AND e.entry_type = 'patient_payment' ORDER BY e.created_at_utc, e.id FOR UPDATE",
      [treatment.patient_id],
    );
    for (const credit of credits.rows) {
      const available = BigInt(credit.amount_rial) - BigInt(credit.allocated);
      if (available <= 0n || remaining <= 0n) continue;
      const applied = available < remaining ? available : remaining;
      await client.query(
        'INSERT INTO dr.finance_payment_allocations (id, payment_entry_id, charge_entry_id, amount_rial) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::bigint)',
        [randomUUID(), credit.id, id, applied.toString()],
      );
      remaining -= applied;
    }
  }
  if (BigInt(amounts.insurer) > 0n) {
    const id = randomUUID();
    await client.query(
      "INSERT INTO dr.finance_ledger_entries (id, patient_id, account_type, entry_type, direction, amount_rial, treatment_id, source_key, description_snapshot, created_by_user_id) VALUES ($1::uuid, $2::uuid, 'insurer_receivable', 'treatment_charge', 'debit', $3::bigint, $4::uuid, $5, $6, $7::uuid)",
      [id, treatment.patient_id, amounts.insurer, value.treatmentId, 'treatment-insurer:' + value.treatmentId, treatment.performed_service_name_snapshot, actor.userId],
    );
    createdIds.push(id);
  }
  if (!createdIds.length && !financial.fullDiscount) fail('ZERO_VALUE_TREATMENT_NOT_POSTABLE');
  return { entityId: createdIds[0] ?? financialSnapshotId, financialSnapshotId, treatmentId: value.treatmentId, grossAmountRial: financial.gross, patientAmountRial: amounts.patient, insurerAmountRial: amounts.insurer, treatmentDiscountRial: financial.discount, isFullDiscount: financial.fullDiscount, status: 'posted' };
}
async function recordPatientPayment({ client, actor, payload, assertWorkdayOpen = assertCurrentWorkdayOpen }) {
  object(payload);
  if (Object.keys(payload).some((k) => !['patientId','amountRial','method','reference'].includes(k))) fail('UNEXPECTED_PAYMENT_FIELD');
  if (typeof payload.patientId !== 'string' || !UUID.test(payload.patientId)) fail('INVALID_PATIENT_ID');
  if (!(await hasPatientResourceScope(client, actor, payload.patientId))) fail('RESOURCE_SCOPE_DENIED', 403);
  const amount = rial(payload.amountRial, 'INVALID_PAYMENT_AMOUNT');
  if (!['cash','card','transfer','other'].includes(payload.method)) fail('INVALID_PAYMENT_METHOD');
  if (payload.reference !== undefined && payload.reference !== null
    && (typeof payload.reference !== 'string' || payload.reference.trim().length < 1 || payload.reference.trim().length > 120 || /[\u0000-\u001f\u007f]/.test(payload.reference))) fail('INVALID_PAYMENT_REFERENCE');
  const reference = payload.reference == null ? null : payload.reference.trim();
  await assertWorkdayOpen(client);
  const patientLock = await client.query('SELECT id FROM dr.patients WHERE id = $1::uuid AND is_active = TRUE FOR UPDATE', [payload.patientId]);
  if (patientLock.rowCount !== 1) fail('ACTIVE_PATIENT_NOT_FOUND', 404);
  if (reference !== null) {
    const duplicate = await client.query('SELECT id FROM dr.finance_ledger_entries WHERE patient_id = $1::uuid AND entry_type = \'patient_payment\' AND payment_reference = $2 FOR UPDATE', [payload.patientId, reference]);
    if (duplicate.rowCount) fail('DUPLICATE_PAYMENT_REFERENCE', 409);
  }
  const id = randomUUID();
  const result = await client.query(
    "INSERT INTO dr.finance_ledger_entries (id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id, payment_method, payment_reference) SELECT $1::uuid, p.id, 'patient_receivable', 'patient_payment', 'credit', $2::bigint, $3, $4, $5::uuid, $6, $7 FROM dr.patients p WHERE p.id = $8::uuid AND p.is_active = TRUE RETURNING id::text AS id",
    [id, amount, 'payment:' + id, 'دریافت وجه (' + payload.method + ')' + (reference ? ' - ' + reference : ''), actor.userId, payload.method, reference, payload.patientId],
  );
  if (result.rowCount !== 1) fail('ACTIVE_PATIENT_NOT_FOUND', 404);
  let remaining = BigInt(amount);
  const charges = await client.query(
    "SELECT e.id::text AS id, e.amount_rial::text AS amount_rial, COALESCE((SELECT sum(a.amount_rial) FROM dr.finance_payment_allocations a WHERE a.charge_entry_id = e.id),0)::text AS allocated FROM dr.finance_ledger_entries e WHERE e.patient_id = $1::uuid AND e.account_type = 'patient_receivable' AND e.entry_type = 'treatment_charge' ORDER BY e.created_at_utc, e.id FOR UPDATE",
    [payload.patientId],
  );
  let allocatedTotal = 0n;
  for (const charge of charges.rows) {
    const due = BigInt(charge.amount_rial) - BigInt(charge.allocated);
    if (due <= 0n || remaining <= 0n) continue;
    const applied = due < remaining ? due : remaining;
    await client.query(
      'INSERT INTO dr.finance_payment_allocations (id, payment_entry_id, charge_entry_id, amount_rial) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::bigint)',
      [randomUUID(), id, charge.id, applied.toString()],
    );
    remaining -= applied;
    allocatedTotal += applied;
  }
  return { entityId: id, patientId: payload.patientId, amountRial: amount, allocatedRial: allocatedTotal.toString(), creditRial: remaining.toString(), status: 'recorded' };
}

async function recordInsurerSettlement({ client, actor, payload, assertWorkdayOpen = assertCurrentWorkdayOpen }) {
  object(payload);
  if (Object.keys(payload).some((k) => !['insurerId','amountRial','method','reference','paymentDateJalali'].includes(k))) fail('UNEXPECTED_INSURER_PAYMENT_FIELD');
  if (typeof payload.insurerId !== 'string' || !UUID.test(payload.insurerId)) fail('INVALID_INSURER_ID');
  if (!(await hasInsurerResourceScope(client, actor, payload.insurerId))) fail('RESOURCE_SCOPE_DENIED', 403);
  const amount = rial(payload.amountRial, 'INVALID_PAYMENT_AMOUNT');
  let paymentDateJalali;
  try { paymentDateJalali = normalizeJalaliDateInput(payload.paymentDateJalali); } catch { fail('INVALID_INSURER_PAYMENT_DATE'); }
  const paymentDateGregorian = jalaliToGregorianIsoDate(paymentDateJalali);
  if (!['cash','card','transfer','other'].includes(payload.method)) fail('INVALID_PAYMENT_METHOD');
  if (payload.reference !== undefined && payload.reference !== null
    && (typeof payload.reference !== 'string' || payload.reference.trim().length < 1 || payload.reference.trim().length > 120 || /[\u0000-\u001f\u007f]/.test(payload.reference))) fail('INVALID_PAYMENT_REFERENCE');
  const reference = payload.reference == null ? null : payload.reference.trim();
  await assertWorkdayOpen(client, { dateJalali: paymentDateJalali });
  const insurer = await client.query("SELECT id FROM dr.insurers WHERE id = $1::uuid AND status = 'active' FOR UPDATE", [payload.insurerId]);
  if (insurer.rowCount !== 1) fail('ACTIVE_INSURER_NOT_FOUND', 404);
  if (reference !== null) {
    const duplicate = await client.query('SELECT id FROM dr.insurer_settlements WHERE insurer_id = $1::uuid AND payment_reference = $2 FOR UPDATE', [payload.insurerId, reference]);
    if (duplicate.rowCount) fail('DUPLICATE_INSURER_PAYMENT_REFERENCE', 409);
  }
  const id = randomUUID();
  await client.query(
    'INSERT INTO dr.insurer_settlements (id, insurer_id, amount_rial, payment_method, payment_reference, description, created_by_user_id, payment_date_jalali, payment_date_gregorian) VALUES ($1::uuid, $2::uuid, $3::bigint, $4, $5, $6, $7::uuid, $8::dr.jalali_date, $9::date)',
    [id, payload.insurerId, amount, payload.method, reference, 'تسویه بیمه (' + payload.method + ')' + (reference ? ' - ' + reference : ''), actor.userId, paymentDateJalali, paymentDateGregorian],
  );
  let remaining = BigInt(amount);
  let allocatedTotal = 0n;
  const receivables = await client.query(
    "SELECT e.id::text AS id, e.amount_rial::text AS amount_rial, COALESCE((SELECT sum(a.amount_rial) FROM dr.insurer_settlement_allocations a WHERE a.receivable_entry_id = e.id),0)::text AS allocated FROM dr.finance_ledger_entries e JOIN dr.treatment_events t ON t.id = e.treatment_id WHERE t.insurer_id = $1::uuid AND e.account_type = 'insurer_receivable' AND e.entry_type = 'treatment_charge' ORDER BY e.created_at_utc, e.id FOR UPDATE OF e",
    [payload.insurerId],
  );
  for (const receivable of receivables.rows) {
    const due = BigInt(receivable.amount_rial) - BigInt(receivable.allocated);
    if (due <= 0n || remaining <= 0n) continue;
    const applied = due < remaining ? due : remaining;
    await client.query(
      'INSERT INTO dr.insurer_settlement_allocations (id, settlement_id, receivable_entry_id, amount_rial) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::bigint)',
      [randomUUID(), id, receivable.id, applied.toString()],
    );
    remaining -= applied;
    allocatedTotal += applied;
  }
  return { entityId: id, insurerId: payload.insurerId, amountRial: amount, allocatedRial: allocatedTotal.toString(), unappliedCreditRial: remaining.toString(), status: 'recorded' };
}


function reconcileInsurerSettlementBusinessDate(registry, { assertWorkdaysOpen = assertOpenWorkdays } = {}) {
  const id='finance.insurer_payment.date.reconcile';
  if(!(registry instanceof Map) || registry.has(id)) throw new TypeError('Insurer settlement date reconciliation registry collision.');
  registry.set(id,Object.freeze({
    permissionId:id,entityType:'insurer_settlement_date_reconciliation',resource:'insurer_receivable',
    maxExecutionMs:7000,
    assertScope:async ()=>true,
    operation:async ({client,actor,payload})=>{
      object(payload);
      if(Object.keys(payload).some((key)=>!['settlementId','paymentDateJalali','reason'].includes(key))) fail('UNEXPECTED_INSURER_SETTLEMENT_DATE_FIELD');
      if(typeof payload.settlementId!=='string' || !UUID.test(payload.settlementId)) fail('INVALID_INSURER_SETTLEMENT_ID');
      if(typeof payload.paymentDateJalali!=='string') fail('INVALID_INSURER_SETTLEMENT_DATE');
      let paymentDate;
      try { paymentDate=normalizeJalaliDateInput(payload.paymentDateJalali); } catch { fail('INVALID_INSURER_SETTLEMENT_DATE'); }
      if(typeof payload.reason!=='string' || !payload.reason.trim() || payload.reason.trim().length>500 || /[\u0000-\u001f\u007f]/.test(payload.reason)) fail('INVALID_INSURER_SETTLEMENT_DATE_REASON');
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('dr.insurer-settlement-business-date',0))");
      const settlement=await client.query(
        'SELECT id,insurer_id::text AS insurer_id,payment_date_jalali::text AS original_date FROM dr.insurer_settlements WHERE id=$1::uuid',
        [payload.settlementId],
      );
      if(settlement.rowCount!==1) fail('INSURER_SETTLEMENT_NOT_FOUND',404);
      if (!(await hasInsurerResourceScope(client, actor, settlement.rows[0].insurer_id))) fail('RESOURCE_SCOPE_DENIED', 403);
      const latest=await client.query(
        'SELECT payment_date_jalali::text AS reconciled_date FROM dr.insurer_settlement_date_reconciliations WHERE settlement_id=$1::uuid ORDER BY created_at_utc DESC,id DESC LIMIT 1',
        [payload.settlementId],
      );
      const previousDate=latest.rows[0]?.reconciled_date ?? settlement.rows[0].original_date;
      if(previousDate===paymentDate) fail('INSURER_SETTLEMENT_DATE_UNCHANGED',409);
      const affectedDates = previousDate == null ? [paymentDate] : [previousDate, paymentDate];
      await assertWorkdaysOpen(client, { datesJalali: affectedDates });
      const accrued=await client.query("SELECT 1 FROM dr.doctor_commission_accruals WHERE source_version LIKE '%' || ('settlement:' || $1::text) LIMIT 1",[payload.settlementId]);
      if(accrued.rowCount) fail('INSURER_SETTLEMENT_DATE_ALREADY_ACCRUED',409);
      const idValue=randomUUID();
      await client.query(
        'INSERT INTO dr.insurer_settlement_date_reconciliations (id,settlement_id,payment_date_jalali,payment_date_gregorian,reason,actor_user_id,actor_label_snapshot) VALUES ($1::uuid,$2::uuid,$3::dr.jalali_date,$4::date,$5,$6::uuid,$7)',
        [idValue,payload.settlementId,paymentDate,jalaliToGregorianIsoDate(paymentDate),payload.reason.trim(),actor.userId,actor.displayName],
      );
      return {entityId:idValue,settlementId:payload.settlementId,previousDateJalali:previousDate,
        paymentDateJalali:paymentDate,status:previousDate===null?'reconciled':'corrected'};
    },
  }));
  return registry;
}

export function registerFinanceCommands(registry, {
  assertWorkdayOpen = assertCurrentWorkdayOpen,
  assertWorkdaysOpen = assertOpenWorkdays,
} = {}) {
  register(registry, 'finance.treatment.post', (context) => postTreatment({ ...context, assertWorkdayOpen }));
  register(registry, 'finance.patient_payment.record', (context) => recordPatientPayment({ ...context, assertWorkdayOpen }));
  register(registry, 'finance.insurer_payment.record', (context) => recordInsurerSettlement({ ...context, assertWorkdayOpen }));
  reconcileInsurerSettlementBusinessDate(registry, { assertWorkdaysOpen });
  return registry;
}
