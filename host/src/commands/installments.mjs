import { randomUUID } from 'node:crypto';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { hasPatientResourceScope } from '../security/resource-scope.mjs';
import { addJalaliMonths, getCurrentJalaliDate, jalaliToGregorianIsoDate, normalizeJalaliDateInput } from '../calendar/jalali-date.mjs';
import { assertCurrentWorkdayOpen } from './workdays.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_RIAL = 9223372036854775807n;
const METHODS = new Set(['cash','card','transfer','other']);

function fail(code, status = 400) {
  throw new CommandAuthorizationError(code, status);
}

function exactObject(value, allowed, code) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype
    || Object.keys(value).some((key) => !allowed.includes(key))) fail(code);
}

function uuid(value, code) {
  if (typeof value !== 'string' || !UUID.test(value)) fail(code);
  return value;
}

function amount(value, code, { allowZero = false } = {}) {
  const raw = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  const pattern = allowZero ? /^(0|[1-9][0-9]{0,18})$/ : /^[1-9][0-9]{0,18}$/;
  if (typeof raw !== 'string' || !pattern.test(raw)) fail(code);
  let parsed;
  try { parsed = BigInt(raw); } catch { fail(code); }
  if (parsed > MAX_RIAL) fail(code);
  return parsed;
}

function optionalText(value, code, max) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) fail(code);
  const normalized = value.normalize('NFC').trim();
  return normalized || null;
}

function reason(value, code = 'INVALID_INSTALLMENT_REASON') {
  if (typeof value !== 'string') fail(code);
  const normalized = value.normalize('NFC').trim();
  if (normalized.length < 3 || normalized.length > 500 || /[\u0000-\u001f\u007f]/.test(normalized)) fail(code);
  return normalized;
}

function calculateInstallments(total, count) {
  if (total <= 0n || count < 2 || count > 20 || BigInt(count) > total) fail('INVALID_INSTALLMENT_SCHEDULE');
  const average = total / BigInt(count);
  const unit = average >= 10000n ? 1000n : average >= 1000n ? 100n : average >= 10n ? 10n : 1n;
  const regular = (average / unit) * unit;
  const first = total - regular * BigInt(count - 1);
  if (regular <= 0n || first < regular) fail('INVALID_INSTALLMENT_SCHEDULE');
  return [first, ...Array.from({ length: count - 1 }, () => regular)];
}

async function currentClinicDate(client, clock) {
  const result = await client.query('SELECT time_zone FROM dr.clinic_instance WHERE singleton = TRUE');
  const timeZone = result.rows?.[0]?.time_zone;
  const now = clock();
  if (result.rowCount !== 1 || typeof timeZone !== 'string' || !timeZone.trim()
    || !(now instanceof Date) || Number.isNaN(now.getTime())) fail('CLINIC_TIME_ZONE_UNAVAILABLE', 500);
  try {
    return getCurrentJalaliDate({ timeZone, now });
  } catch {
    fail('CLINIC_TIME_ZONE_UNAVAILABLE', 500);
  }
}

async function lockActivePatient(client, patientId) {
  const result = await client.query(
    'SELECT id::text AS patient_id FROM dr.patients WHERE id = $1::uuid AND is_active = TRUE FOR UPDATE',
    [patientId],
  );
  if (result.rowCount !== 1) fail('ACTIVE_PATIENT_NOT_FOUND', 404);
}

async function patientReceivableBalance(client, patientId) {
  const result = await client.query(
    "SELECT COALESCE(sum(CASE WHEN direction = 'debit' THEN amount_rial ELSE -amount_rial END),0)::text AS balance_rial " +
    "FROM dr.finance_ledger_entries WHERE patient_id = $1::uuid AND account_type = 'patient_receivable'",
    [patientId],
  );
  try { return BigInt(result.rows?.[0]?.balance_rial ?? '0'); } catch { fail('PATIENT_BALANCE_UNAVAILABLE', 500); }
}

async function allocatePatientReceivableCredit(client, patientId, paymentEntryId, creditAmount) {
  let remaining = creditAmount;
  if (remaining === 0n) return;
  const charges = await client.query(
    "SELECT e.id::text AS id, e.amount_rial::text AS amount_rial, " +
    "COALESCE((SELECT sum(a.amount_rial) FROM dr.finance_payment_allocations a WHERE a.charge_entry_id = e.id),0)::text AS allocated " +
    "FROM dr.finance_ledger_entries e WHERE e.patient_id = $1::uuid " +
    "AND e.account_type = 'patient_receivable' AND e.entry_type IN ('treatment_charge','installment_plan_void_restore') " +
    "ORDER BY e.created_at_utc, e.id",
    [patientId],
  );
  for (const charge of charges.rows) {
    const due = BigInt(charge.amount_rial) - BigInt(charge.allocated);
    if (due <= 0n || remaining <= 0n) continue;
    const applied = due < remaining ? due : remaining;
    await client.query(
      'INSERT INTO dr.finance_payment_allocations (id, payment_entry_id, charge_entry_id, amount_rial) ' +
      'VALUES ($1::uuid, $2::uuid, $3::uuid, $4::bigint)',
      [randomUUID(), paymentEntryId, charge.id, applied.toString()],
    );
    remaining -= applied;
  }
  if (remaining !== 0n) fail('PATIENT_RECEIVABLE_ALLOCATION_INSUFFICIENT', 409);
}

async function appendPlanEvent(client, {
  planId, kind, amountRial = null, reasonText = null, actor,
}) {
  await client.query(
    'INSERT INTO dr.patient_installment_plan_events ' +
    '(id, plan_id, event_kind, amount_rial, reason, actor_user_id, actor_label_snapshot) ' +
    'VALUES ($1::uuid, $2::uuid, $3, $4::bigint, $5, $6::uuid, $7)',
    [randomUUID(), planId, kind, amountRial, reasonText, actor.userId, actor.displayName],
  );
}

async function createPlan({ client, actor, payload, assertWorkdayOpen, clock }) {
  exactObject(payload, [
    'patientId','totalAmountRial','downpaymentAmountRial','installmentCount',
    'firstDueDateJalali','downpaymentMethod','downpaymentReference','notes',
  ], 'INVALID_INSTALLMENT_PLAN_PAYLOAD');
  const patientId = uuid(payload.patientId, 'INVALID_PATIENT_ID');
  if (!(await hasPatientResourceScope(client, actor, patientId))) fail('RESOURCE_SCOPE_DENIED', 403);

  const total = amount(payload.totalAmountRial, 'INVALID_INSTALLMENT_TOTAL');
  const downpayment = amount(
    payload.downpaymentAmountRial ?? '0',
    'INVALID_INSTALLMENT_DOWNPAYMENT',
    { allowZero: true },
  );
  const count = payload.installmentCount;
  if (!Number.isSafeInteger(count) || count < 2 || count > 20 || downpayment >= total) {
    fail('INVALID_INSTALLMENT_PLAN_TERMS');
  }

  let firstDueDate;
  try {
    firstDueDate = normalizeJalaliDateInput(payload.firstDueDateJalali);
  } catch {
    fail('INVALID_INSTALLMENT_FIRST_DUE_DATE');
  }

  const method = payload.downpaymentMethod ?? null;
  if (downpayment > 0n) {
    if (!METHODS.has(method)) fail('INVALID_INSTALLMENT_DOWNPAYMENT_METHOD');
  } else if (method !== null || payload.downpaymentReference != null) {
    fail('UNEXPECTED_INSTALLMENT_DOWNPAYMENT');
  }
  const reference = optionalText(
    payload.downpaymentReference,
    'INVALID_INSTALLMENT_PAYMENT_REFERENCE',
    120,
  );
  if (method === 'card' && !reference) fail('INSTALLMENT_CARD_REFERENCE_REQUIRED');
  const notes = optionalText(payload.notes, 'INVALID_INSTALLMENT_NOTES', 1000);

  const installmentTotal = total - downpayment;
  const amounts = calculateInstallments(installmentTotal, count);
  const dueDates = amounts.map((_value, index) => {
    try {
      return addJalaliMonths(firstDueDate, index);
    } catch {
      fail('INSTALLMENT_DUE_DATE_OUT_OF_RANGE');
    }
  });
  const dueGregorian = dueDates.map((date) => jalaliToGregorianIsoDate(date));

  await assertWorkdayOpen(client);
  await lockActivePatient(client, patientId);
  const balance = await patientReceivableBalance(client, patientId);
  if (balance <= 0n || total > balance) fail('INSTALLMENT_EXCEEDS_PATIENT_BALANCE', 409);

  const createdDate = await currentClinicDate(client, clock);
  if (firstDueDate < createdDate) fail('INSTALLMENT_FIRST_DUE_DATE_IN_PAST', 409);

  const planId = randomUUID();
  const numberResult = await client.query(
    "SELECT nextval('dr.patient_installment_plan_number_seq')::text AS plan_number",
  );
  const planNumber = numberResult.rows?.[0]?.plan_number;
  if (typeof planNumber !== 'string' || !/^[1-9][0-9]{0,18}$/.test(planNumber)
    || BigInt(planNumber) > MAX_RIAL) {
    fail('INSTALLMENT_PLAN_NUMBER_UNAVAILABLE', 500);
  }

  await client.query(
    'INSERT INTO dr.patient_installment_plans ' +
    '(id, plan_number, patient_id, total_amount_rial, downpayment_amount_rial, installment_count, ' +
    'first_due_date_jalali, first_due_date_gregorian, notes, created_by_user_id, creator_label_snapshot, created_date_jalali) ' +
    'VALUES ($1::uuid, $2::bigint, $3::uuid, $4::bigint, $5::bigint, $6, $7::dr.jalali_date, $8::date, $9, $10::uuid, $11, $12::dr.jalali_date)',
    [planId, planNumber, patientId, total.toString(), downpayment.toString(), count,
      firstDueDate, dueGregorian[0], notes, actor.userId, actor.displayName, createdDate],
  );

  for (let index = 0; index < count; index += 1) {
    await client.query(
      'INSERT INTO dr.patient_installments ' +
      '(id, plan_id, installment_index, due_date_jalali, due_date_gregorian, amount_rial) ' +
      'VALUES ($1::uuid, $2::uuid, $3, $4::dr.jalali_date, $5::date, $6::bigint)',
      [randomUUID(), planId, index + 1, dueDates[index], dueGregorian[index], amounts[index].toString()],
    );
  }

  // A down-payment is a receipt inside the installment account. The entire
  // original debt is transferred once; the receipt reduces the installment
  // account and must not be counted again as an ordinary patient payment.
  if (downpayment > 0n) {
    const ledgerEntryId = randomUUID();
    try {
      await client.query(
        'INSERT INTO dr.finance_ledger_entries ' +
        '(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, ' +
        'created_by_user_id, payment_method, payment_reference) ' +
        "VALUES ($1::uuid, $2::uuid, 'patient_installment_receivable', 'installment_downpayment', 'credit', $3::bigint, $4, $5, $6::uuid, $7, $8)",
        [ledgerEntryId, patientId, downpayment.toString(), 'installment-downpayment:' + planId,
          'پیش‌پرداخت طرح اقساط ' + planNumber, actor.userId, method, reference],
      );
    } catch (error) {
      if (error?.code === '23505' && error?.constraint === 'finance_payment_reference_unique_idx') {
        fail('DUPLICATE_INSTALLMENT_PAYMENT_REFERENCE', 409);
      }
      throw error;
    }

    const receiptNumber = await client.query(
      "SELECT nextval('dr.patient_installment_receipt_number_seq')::text AS receipt_number",
    );
    const receiptNumberValue = receiptNumber.rows?.[0]?.receipt_number;
    if (typeof receiptNumberValue !== 'string' || !/^[1-9][0-9]{0,18}$/.test(receiptNumberValue)
      || BigInt(receiptNumberValue) > MAX_RIAL) {
      fail('INSTALLMENT_RECEIPT_NUMBER_UNAVAILABLE', 500);
    }
    await client.query(
      'INSERT INTO dr.patient_installment_receipts ' +
      '(ledger_entry_id, receipt_number, plan_id, receipt_kind, amount_rial) ' +
      "VALUES ($1::uuid, $2::bigint, $3::uuid, 'downpayment', $4::bigint)",
      [ledgerEntryId, receiptNumberValue, planId, downpayment.toString()],
    );
  }

  const transferCreditId = randomUUID();
  const transferDebitId = randomUUID();
  const sourceKey = 'installment-plan-transfer:' + planId;
  await client.query(
    'INSERT INTO dr.finance_ledger_entries ' +
    '(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id) ' +
    "VALUES ($1::uuid, $2::uuid, 'patient_receivable', 'installment_plan_transfer', 'credit', $3::bigint, $4, $5, $6::uuid)",
    [transferCreditId, patientId, total.toString(), sourceKey,
      'انتقال مانده بدهی به طرح اقساط ' + planNumber, actor.userId],
  );
  await client.query(
    'INSERT INTO dr.finance_ledger_entries ' +
    '(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id) ' +
    "VALUES ($1::uuid, $2::uuid, 'patient_installment_receivable', 'installment_plan_transfer', 'debit', $3::bigint, $4, $5, $6::uuid)",
    [transferDebitId, patientId, total.toString(), sourceKey,
      'ایجاد بدهی اقساط طرح ' + planNumber, actor.userId],
  );
  await allocatePatientReceivableCredit(client, patientId, transferCreditId, total);

  await appendPlanEvent(client, { planId, kind: 'plan_created', amountRial: total.toString(), actor });
  return {
    entityId: planId, planId, planNumber, patientId,
    totalAmountRial: total.toString(), downpaymentAmountRial: downpayment.toString(),
    installmentAmountRial: installmentTotal.toString(), installmentCount: count, status: 'active',
  };
}

async function paymentPlanIdentity(client, planId) {
  const result = await client.query(
    'SELECT patient_id::text AS patient_id FROM dr.patient_installment_plans WHERE id = $1::uuid',
    [planId],
  );
  if (result.rowCount !== 1) fail('INSTALLMENT_PLAN_NOT_FOUND', 404);
  return result.rows[0].patient_id;
}

async function recordInstallmentPayment({ client, actor, payload, assertWorkdayOpen, clock }) {
  exactObject(payload, ['planId','installmentId','amountRial','method','reference'], 'INVALID_INSTALLMENT_PAYMENT_PAYLOAD');
  const planId = uuid(payload.planId, 'INVALID_INSTALLMENT_PLAN_ID');
  const installmentId = uuid(payload.installmentId, 'INVALID_INSTALLMENT_ID');
  const patientId = await paymentPlanIdentity(client, planId);
  if (!(await hasPatientResourceScope(client, actor, patientId))) fail('RESOURCE_SCOPE_DENIED', 403);
  const paymentAmount = amount(payload.amountRial, 'INVALID_INSTALLMENT_PAYMENT_AMOUNT');
  const method = payload.method;
  if (!METHODS.has(method)) fail('INVALID_INSTALLMENT_PAYMENT_METHOD');
  const reference = optionalText(payload.reference, 'INVALID_INSTALLMENT_PAYMENT_REFERENCE', 120);
  if (method === 'card' && !reference) fail('INSTALLMENT_CARD_REFERENCE_REQUIRED');

  await assertWorkdayOpen(client);
  await lockActivePatient(client, patientId);
  const selected = await client.query(
    'SELECT p.status AS plan_status, p.plan_number::text AS plan_number, i.amount_rial::text AS amount_rial, ' +
    'i.paid_amount_rial::text AS paid_amount_rial, i.status AS installment_status ' +
    'FROM dr.patient_installment_plans p JOIN dr.patient_installments i ON i.plan_id = p.id ' +
    'WHERE p.id = $1::uuid AND i.id = $2::uuid FOR UPDATE OF p, i',
    [planId, installmentId],
  );
  if (selected.rowCount !== 1) fail('INSTALLMENT_NOT_FOUND', 404);
  const row = selected.rows[0];
  if (row.plan_status !== 'active') fail('INSTALLMENT_PLAN_NOT_ACTIVE', 409);
  const due = BigInt(row.amount_rial) - BigInt(row.paid_amount_rial);
  if (due <= 0n || paymentAmount > due) fail('INSTALLMENT_PAYMENT_EXCEEDS_REMAINING', 409);
  const dateJalali = await currentClinicDate(client, clock);
  const ledgerEntryId = randomUUID();
  try {
    await client.query(
    "INSERT INTO dr.finance_ledger_entries " +
    "(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, " +
    "created_by_user_id, payment_method, payment_reference) " +
    "VALUES ($1::uuid, $2::uuid, 'patient_installment_receivable', 'installment_payment', 'credit', $3::bigint, $4, $5, $6::uuid, $7, $8)",
    [ledgerEntryId, patientId, paymentAmount.toString(), 'installment-payment:' + ledgerEntryId,
      'پرداخت قسط طرح ' + row.plan_number, actor.userId, method, reference],
    );

  } catch (error) {
    if (error?.code === '23505' && error?.constraint === 'finance_payment_reference_unique_idx') {
      fail('DUPLICATE_INSTALLMENT_PAYMENT_REFERENCE', 409);
    }
    throw error;
  }
  const receiptNumberResult = await client.query(
    "SELECT nextval('dr.patient_installment_receipt_number_seq')::text AS receipt_number",
  );
  const receiptNumber = receiptNumberResult.rows?.[0]?.receipt_number;
  if (typeof receiptNumber !== 'string' || !/^[1-9][0-9]{0,18}$/.test(receiptNumber)) {
    fail('INSTALLMENT_RECEIPT_NUMBER_UNAVAILABLE', 500);
  }
  await client.query(
    'INSERT INTO dr.patient_installment_receipts ' +
    '(ledger_entry_id, receipt_number, plan_id, installment_id, receipt_kind, amount_rial) ' +
    'VALUES ($1::uuid, $2::bigint, $3::uuid, $4::uuid, \'installment\', $5::bigint)',
    [ledgerEntryId, receiptNumber, planId, installmentId, paymentAmount.toString()],
  );

  const nextPaid = BigInt(row.paid_amount_rial) + paymentAmount;
  const nextStatus = nextPaid === BigInt(row.amount_rial) ? 'paid' : 'partial';
  await client.query(
    'UPDATE dr.patient_installments SET paid_amount_rial = $3::bigint, status = $4, ' +
    'paid_date_jalali = $5::dr.jalali_date, updated_at_utc = clock_timestamp() WHERE id = $1::uuid AND plan_id = $2::uuid',
    [installmentId, planId, nextPaid.toString(), nextStatus, dateJalali],
  );
  const remainingItems = await client.query(
    'SELECT EXISTS (SELECT 1 FROM dr.patient_installments WHERE plan_id = $1::uuid AND paid_amount_rial < amount_rial) AS has_remaining',
    [planId],
  );
  const nextPlanStatus = remainingItems.rows?.[0]?.has_remaining === false ? 'completed' : 'active';
  await client.query(
    'UPDATE dr.patient_installment_plans SET status = $2, updated_at_utc = clock_timestamp() WHERE id = $1::uuid',
    [planId, nextPlanStatus],
  );
  await appendPlanEvent(client, { planId, kind: 'payment_recorded', amountRial: paymentAmount.toString(), actor });
  return {
    entityId: ledgerEntryId, receiptId: ledgerEntryId, receiptNumber, planId, installmentId,
    amountRial: paymentAmount.toString(), remainingAmountRial: (due - paymentAmount).toString(),
    installmentStatus: nextStatus, planStatus: nextPlanStatus, status: 'recorded',
  };
}

async function reverseInstallmentPayment({ client, actor, payload, assertWorkdayOpen, clock }) {
  exactObject(payload, ['receiptId','reason'], 'INVALID_INSTALLMENT_REVERSAL_PAYLOAD');
  const receiptId = uuid(payload.receiptId, 'INVALID_INSTALLMENT_RECEIPT_ID');
  const reasonText = reason(payload.reason, 'INVALID_INSTALLMENT_REVERSAL_REASON');
  const receiptIdentity = await client.query(
    'SELECT r.plan_id::text AS plan_id, r.installment_id::text AS installment_id, ' +
    'r.receipt_kind, p.patient_id::text AS patient_id ' +
    'FROM dr.patient_installment_receipts r JOIN dr.patient_installment_plans p ON p.id = r.plan_id ' +
    'WHERE r.ledger_entry_id = $1::uuid',
    [receiptId],
  );
  if (receiptIdentity.rowCount !== 1) fail('INSTALLMENT_RECEIPT_NOT_FOUND', 404);
  const {
    plan_id: planId, installment_id: installmentId,
    receipt_kind: receiptKind, patient_id: patientId,
  } = receiptIdentity.rows[0];
  if (!['installment','downpayment'].includes(receiptKind)) fail('INSTALLMENT_RECEIPT_NOT_FOUND', 404);
  if (!(await hasPatientResourceScope(client, actor, patientId))) fail('RESOURCE_SCOPE_DENIED', 403);
  await assertWorkdayOpen(client);
  await lockActivePatient(client, patientId);

  const plan = await client.query(
    'SELECT status, plan_number::text AS plan_number FROM dr.patient_installment_plans WHERE id = $1::uuid FOR UPDATE',
    [planId],
  );
  if (plan.rowCount !== 1) fail('INSTALLMENT_PLAN_NOT_FOUND', 404);
  const planStatus = plan.rows[0].status;
  if (!['active','completed','voided'].includes(planStatus)) fail('INSTALLMENT_PLAN_NOT_REVERSIBLE', 409);

  const original = await client.query(
    'SELECT e.amount_rial::text AS amount_rial, e.patient_id::text AS patient_id, e.entry_type ' +
    'FROM dr.finance_ledger_entries e JOIN dr.patient_installment_receipts r ON r.ledger_entry_id = e.id ' +
    'WHERE e.id = $1::uuid AND r.receipt_kind = $2',
    [receiptId, receiptKind],
  );
  const expectedEntryType = receiptKind === 'downpayment' ? 'installment_downpayment' : 'installment_payment';
  if (original.rowCount !== 1 || original.rows[0].patient_id !== patientId
    || original.rows[0].entry_type !== expectedEntryType) fail('INSTALLMENT_RECEIPT_NOT_FOUND', 404);

  const alreadyReversed = await client.query(
    'SELECT 1 FROM dr.patient_installment_payment_reversals WHERE original_ledger_entry_id = $1::uuid',
    [receiptId],
  );
  if (alreadyReversed.rowCount) fail('INSTALLMENT_RECEIPT_ALREADY_REVERSED', 409);
  const reverseAmount = BigInt(original.rows[0].amount_rial);
  if (reverseAmount <= 0n) fail('INSTALLMENT_REVERSAL_EXCEEDS_PAID', 409);

  const dateJalali = await currentClinicDate(client, clock);
  const reversalEntryId = randomUUID();
  await client.query(
    "INSERT INTO dr.finance_ledger_entries " +
    "(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id) " +
    "VALUES ($1::uuid, $2::uuid, 'patient_installment_receivable', 'installment_payment_reversal', 'debit', $3::bigint, $4, $5, $6::uuid)",
    [reversalEntryId, patientId, reverseAmount.toString(), 'installment-payment-reversal:' + receiptId,
      receiptKind === 'downpayment' ? 'برگشت پیش‌پرداخت طرح اقساط' : 'برگشت پرداخت قسط', actor.userId],
  );
  await client.query(
    'INSERT INTO dr.patient_installment_payment_reversals ' +
    '(original_ledger_entry_id, reversal_ledger_entry_id, reason, actor_user_id, actor_label_snapshot) ' +
    'VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5)',
    [receiptId, reversalEntryId, reasonText, actor.userId, actor.displayName],
  );

  if (receiptKind === 'downpayment') {
    // A down-payment cannot be detached from a live schedule. Reversing it
    // closes the plan and moves the remaining obligation back to the ordinary
    // patient receivable, including already-voided plans without double restore.
    let scheduleOutstanding = 0n;
    if (planStatus !== 'voided') {
      const items = await client.query(
        'SELECT amount_rial::text AS amount_rial, paid_amount_rial::text AS paid_amount_rial ' +
        'FROM dr.patient_installments WHERE plan_id = $1::uuid ORDER BY installment_index FOR UPDATE',
        [planId],
      );
      for (const item of items.rows) {
        const remaining = BigInt(item.amount_rial) - BigInt(item.paid_amount_rial);
        if (remaining < 0n) fail('INSTALLMENT_BALANCE_CORRUPT', 500);
        scheduleOutstanding += remaining;
      }
    }
    const restoreAmount = scheduleOutstanding + reverseAmount;
    const sourceKey = 'installment-downpayment-reversal:' + receiptId;
    await client.query(
      "INSERT INTO dr.finance_ledger_entries " +
      "(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id) " +
      "VALUES ($1::uuid, $2::uuid, 'patient_receivable', 'installment_plan_void_restore', 'debit', $3::bigint, $4, $5, $6::uuid)",
      [randomUUID(), patientId, restoreAmount.toString(), sourceKey,
        'بازگشت بدهی پس از برگشت پیش‌پرداخت طرح ' + plan.rows[0].plan_number, actor.userId],
    );
    await client.query(
      "INSERT INTO dr.finance_ledger_entries " +
      "(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id) " +
      "VALUES ($1::uuid, $2::uuid, 'patient_installment_receivable', 'installment_plan_void', 'credit', $3::bigint, $4, $5, $6::uuid)",
      [randomUUID(), patientId, restoreAmount.toString(), sourceKey,
        'تسویه مانده طرح پس از برگشت پیش‌پرداخت ' + plan.rows[0].plan_number, actor.userId],
    );
    await client.query(
      "UPDATE dr.patient_installment_plans SET status = 'voided', updated_at_utc = clock_timestamp() WHERE id = $1::uuid",
      [planId],
    );
    await appendPlanEvent(client, {
      planId, kind: 'payment_reversed', amountRial: reverseAmount.toString(), reasonText, actor,
    });
    if (planStatus !== 'voided') {
      await appendPlanEvent(client, {
        planId, kind: 'plan_voided', amountRial: restoreAmount.toString(), reasonText, actor,
      });
    }
    return {
      entityId: reversalEntryId, reversalEntryId, originalReceiptId: receiptId,
      planId, amountRial: reverseAmount.toString(), restoredPatientDebtRial: restoreAmount.toString(),
      status: 'downpayment_reversed_and_plan_voided',
    };
  }

  const item = await client.query(
    'SELECT amount_rial::text AS amount_rial, paid_amount_rial::text AS paid_amount_rial ' +
    'FROM dr.patient_installments WHERE id = $1::uuid AND plan_id = $2::uuid FOR UPDATE',
    [installmentId, planId],
  );
  if (item.rowCount !== 1) fail('INSTALLMENT_NOT_FOUND', 404);
  const paid = BigInt(item.rows[0].paid_amount_rial);
  if (paid < reverseAmount) fail('INSTALLMENT_REVERSAL_EXCEEDS_PAID', 409);
  const nextPaid = paid - reverseAmount;
  const nextStatus = nextPaid === 0n ? 'unpaid'
    : nextPaid === BigInt(item.rows[0].amount_rial) ? 'paid' : 'partial';
  await client.query(
    'UPDATE dr.patient_installments SET paid_amount_rial = $2::bigint, status = $3, ' +
    'paid_date_jalali = $4::dr.jalali_date, updated_at_utc = clock_timestamp() WHERE id = $1::uuid',
    [installmentId, nextPaid.toString(), nextStatus, nextPaid === 0n ? null : dateJalali],
  );

  if (planStatus === 'voided') {
    const sourceKey = 'installment-voided-payment-reversal:' + receiptId;
    await client.query(
      "INSERT INTO dr.finance_ledger_entries " +
      "(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id) " +
      "VALUES ($1::uuid, $2::uuid, 'patient_receivable', 'installment_plan_void_restore', 'debit', $3::bigint, $4, $5, $6::uuid)",
      [randomUUID(), patientId, reverseAmount.toString(), sourceKey,
        'بازگشت بدهی پس از برگشت قسط طرح ' + plan.rows[0].plan_number, actor.userId],
    );
    await client.query(
      "INSERT INTO dr.finance_ledger_entries " +
      "(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id) " +
      "VALUES ($1::uuid, $2::uuid, 'patient_installment_receivable', 'installment_plan_void', 'credit', $3::bigint, $4, $5, $6::uuid)",
      [randomUUID(), patientId, reverseAmount.toString(), sourceKey,
        'تسویه برگشت قسط طرح ' + plan.rows[0].plan_number, actor.userId],
    );
  } else {
    const remainingItems = await client.query(
      'SELECT EXISTS (SELECT 1 FROM dr.patient_installments WHERE plan_id = $1::uuid AND paid_amount_rial < amount_rial) AS has_remaining',
      [planId],
    );
    const nextPlanStatus = remainingItems.rows?.[0]?.has_remaining === false ? 'completed' : 'active';
    await client.query(
      'UPDATE dr.patient_installment_plans SET status = $2, updated_at_utc = clock_timestamp() WHERE id = $1::uuid',
      [planId, nextPlanStatus],
    );
  }
  await appendPlanEvent(client, {
    planId, kind: 'payment_reversed', amountRial: reverseAmount.toString(), reasonText, actor,
  });
  return {
    entityId: reversalEntryId, reversalEntryId, originalReceiptId: receiptId,
    planId, installmentId, amountRial: reverseAmount.toString(), status: 'reversed',
  };
}

async function voidPlan({ client, actor, payload, assertWorkdayOpen }) {
  exactObject(payload, ['planId','reason'], 'INVALID_INSTALLMENT_VOID_PAYLOAD');
  const planId = uuid(payload.planId, 'INVALID_INSTALLMENT_PLAN_ID');
  const reasonText = reason(payload.reason, 'INVALID_INSTALLMENT_VOID_REASON');
  const patientId = await paymentPlanIdentity(client, planId);
  if (!(await hasPatientResourceScope(client, actor, patientId))) fail('RESOURCE_SCOPE_DENIED', 403);
  await assertWorkdayOpen(client);
  await lockActivePatient(client, patientId);
  const plan = await client.query(
    'SELECT status, plan_number::text AS plan_number FROM dr.patient_installment_plans WHERE id = $1::uuid FOR UPDATE',
    [planId],
  );
  if (plan.rowCount !== 1) fail('INSTALLMENT_PLAN_NOT_FOUND', 404);
  if (plan.rows[0].status !== 'active') fail('INSTALLMENT_PLAN_NOT_ACTIVE', 409);
  const items = await client.query(
    'SELECT amount_rial::text AS amount_rial, paid_amount_rial::text AS paid_amount_rial ' +
    'FROM dr.patient_installments WHERE plan_id = $1::uuid ORDER BY installment_index FOR UPDATE',
    [planId],
  );
  let outstanding = 0n;
  for (const item of items.rows) {
    const remaining = BigInt(item.amount_rial) - BigInt(item.paid_amount_rial);
    if (remaining < 0n) fail('INSTALLMENT_BALANCE_CORRUPT', 500);
    outstanding += remaining;
  }
  if (outstanding <= 0n) fail('INSTALLMENT_PLAN_HAS_NO_OUTSTANDING_BALANCE', 409);

  const entryId = randomUUID();
  const sourceKey = 'installment-plan-void:' + planId;
  await client.query(
    "INSERT INTO dr.finance_ledger_entries " +
    "(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id) " +
    "VALUES ($1::uuid, $2::uuid, 'patient_receivable', 'installment_plan_void_restore', 'debit', $3::bigint, $4, $5, $6::uuid)",
    [entryId, patientId, outstanding.toString(), sourceKey,
      'بازگشت مانده پرداخت‌نشده طرح اقساط ' + plan.rows[0].plan_number, actor.userId],
  );
  const installmentEntryId = randomUUID();
  await client.query(
    "INSERT INTO dr.finance_ledger_entries " +
    "(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id) " +
    "VALUES ($1::uuid, $2::uuid, 'patient_installment_receivable', 'installment_plan_void', 'credit', $3::bigint, $4, $5, $6::uuid)",
    [installmentEntryId, patientId, outstanding.toString(), sourceKey,
      'لغو مانده پرداخت‌نشده طرح اقساط ' + plan.rows[0].plan_number, actor.userId],
  );
  await client.query(
    "UPDATE dr.patient_installment_plans SET status = 'voided', updated_at_utc = clock_timestamp() WHERE id = $1::uuid",
    [planId],
  );
  await appendPlanEvent(client, {
    planId, kind: 'plan_voided', amountRial: outstanding.toString(), reasonText, actor,
  });
  return { entityId: planId, planId, restoredPatientDebtRial: outstanding.toString(), status: 'voided' };
}

async function editPlan({ client, actor, payload, assertWorkdayOpen }) {
  exactObject(payload, ['planId','notes'], 'INVALID_INSTALLMENT_EDIT_PAYLOAD');
  const planId = uuid(payload.planId, 'INVALID_INSTALLMENT_PLAN_ID');
  const notes = optionalText(payload.notes, 'INVALID_INSTALLMENT_NOTES', 1000);
  const patientId = await paymentPlanIdentity(client, planId);
  if (!(await hasPatientResourceScope(client, actor, patientId))) fail('RESOURCE_SCOPE_DENIED', 403);
  await assertWorkdayOpen(client);
  await lockActivePatient(client, patientId);
  const plan = await client.query(
    'SELECT status FROM dr.patient_installment_plans WHERE id = $1::uuid FOR UPDATE',
    [planId],
  );
  if (plan.rowCount !== 1) fail('INSTALLMENT_PLAN_NOT_FOUND', 404);
  if (plan.rows[0].status === 'voided') fail('INSTALLMENT_PLAN_NOT_EDITABLE', 409);
  await client.query(
    'UPDATE dr.patient_installment_plans SET notes = $2, updated_at_utc = clock_timestamp() WHERE id = $1::uuid',
    [planId, notes],
  );
  await appendPlanEvent(client, { planId, kind: 'plan_edited', actor });
  return { entityId: planId, planId, status: 'updated' };
}

async function assertCreatePlanScope({ client, actor, payload }) {
  if (actor?.isManager === true) return true;
  const patientId = payload?.patientId;
  if (typeof patientId !== 'string' || !UUID.test(patientId)) return false;
  return hasPatientResourceScope(client, actor, patientId);
}

async function assertPlanPatientScope({ client, actor, payload }) {
  if (actor?.isManager === true) return true;
  const planId = payload?.planId;
  if (typeof planId !== 'string' || !UUID.test(planId)) return false;
  const result = await client.query(
    'SELECT patient_id::text AS patient_id FROM dr.patient_installment_plans WHERE id = $1::uuid',
    [planId],
  );
  if (result.rowCount !== 1) return false;
  return hasPatientResourceScope(client, actor, result.rows[0].patient_id);
}

async function assertReceiptPatientScope({ client, actor, payload }) {
  if (actor?.isManager === true) return true;
  const receiptId = payload?.receiptId;
  if (typeof receiptId !== 'string' || !UUID.test(receiptId)) return false;
  const result = await client.query(
    'SELECT p.patient_id::text AS patient_id FROM dr.patient_installment_receipts r ' +
    'JOIN dr.patient_installment_plans p ON p.id = r.plan_id ' +
    'WHERE r.ledger_entry_id = $1::uuid',
    [receiptId],
  );
  if (result.rowCount !== 1) return false;
  return hasPatientResourceScope(client, actor, result.rows[0].patient_id);
}

export function registerInstallmentCommands(registry, {
  assertWorkdayOpen = assertCurrentWorkdayOpen,
  clock = () => new Date(),
} = {}) {
  const definitions = [
    ['installment.plan.create',
      (context) => createPlan({ ...context, assertWorkdayOpen, clock }),
      assertCreatePlanScope],
    ['installment.plan.edit',
      (context) => editPlan({ ...context, assertWorkdayOpen }),
      assertPlanPatientScope],
    ['installment.plan.void',
      (context) => voidPlan({ ...context, assertWorkdayOpen }),
      assertPlanPatientScope],
    ['installment.payment.record',
      (context) => recordInstallmentPayment({ ...context, assertWorkdayOpen, clock }),
      assertPlanPatientScope],
    ['installment.payment.reverse',
      (context) => reverseInstallmentPayment({ ...context, assertWorkdayOpen, clock }),
      assertReceiptPatientScope],
  ];
  for (const [id] of definitions) {
    if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Installment command registry collision: ' + id);
  }
  for (const [id, operation, assertScope] of definitions) {
    registry.set(id, Object.freeze({
      permissionId: id,
      entityType: 'installment',
      resource: 'patient_installment',
      maxExecutionMs: 7000,
      assertScope,
      operation,
    }));
  }
  return registry;
}
