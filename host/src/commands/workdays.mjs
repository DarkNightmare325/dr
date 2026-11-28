import { randomUUID } from 'node:crypto';
import { getCurrentJalaliDate, jalaliToGregorianIsoDate, normalizeJalaliDateInput } from '../calendar/jalali-date.mjs';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';

const MAX_REASON_LENGTH = 500;

function fail(code, status = 400) {
  throw new CommandAuthorizationError(code, status);
}

function exactObject(value, allowed, code) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype
    || Object.keys(value).some((key) => !allowed.includes(key))) fail(code);
}

function normalizeReason(value) {
  if (typeof value !== 'string') fail('INVALID_WORKDAY_REOPEN_REASON');
  const reason = value.normalize('NFC').trim();
  if (reason.length < 3 || reason.length > MAX_REASON_LENGTH
    || /[\u0000-\u001f\u007f]/.test(reason)) fail('INVALID_WORKDAY_REOPEN_REASON');
  return reason;
}

function localClock(now, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).format(now);
  } catch {
    fail('CLINIC_TIME_ZONE_UNAVAILABLE', 500);
  }
}

async function currentClinicDay(client, clock) {
  const clinic = await client.query(
    'SELECT time_zone FROM dr.clinic_instance WHERE singleton = TRUE',
  );
  if (clinic.rowCount !== 1 || typeof clinic.rows[0].time_zone !== 'string'
    || !clinic.rows[0].time_zone.trim()) fail('CLINIC_TIME_ZONE_UNAVAILABLE', 500);

  const now = clock();
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) fail('WORKDAY_CLOCK_UNAVAILABLE', 500);
  const timeZone = clinic.rows[0].time_zone;
  let dateJalali;
  try {
    dateJalali = getCurrentJalaliDate({ timeZone, now });
  } catch {
    fail('CLINIC_TIME_ZONE_UNAVAILABLE', 500);
  }
  return {
    dateJalali,
    dateGregorian: jalaliToGregorianIsoDate(dateJalali),
    timeZone,
    localTime: localClock(now, timeZone),
  };
}

async function appendWorkdayEvent(client, {
  workdayId, kind, previousState, newState, actor, actorLabel,
  dateJalali, localTime, reason = null, snapshotVersion = null,
}) {
  await client.query(
    'INSERT INTO dr.workday_events ' +
    '(id, work_day_id, event_kind, previous_state, new_state, actor_user_id, actor_label_snapshot, ' +
    'business_date_jalali, local_time, reason, snapshot_version) ' +
    'VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid, $7, $8::dr.jalali_date, $9::time, $10, $11)',
    [randomUUID(), workdayId, kind, previousState, newState, actor?.userId ?? null,
      actorLabel, dateJalali, localTime, reason, snapshotVersion],
  );
}

async function lockCurrentWorkday(client, clock, lockMode, requestedDateJalali = null) {
  if (!['SHARE', 'UPDATE'].includes(lockMode)) throw new TypeError('Invalid workday row lock mode.');
  const current = await currentClinicDay(client, clock);
  let businessDateJalali;
  try { businessDateJalali = requestedDateJalali == null ? current.dateJalali : normalizeJalaliDateInput(requestedDateJalali); }
  catch { fail('INVALID_WORKDAY_DATE'); }
  if (businessDateJalali > current.dateJalali) fail('WORKDAY_DATE_IN_FUTURE', 409);
  const businessDateGregorian = jalaliToGregorianIsoDate(businessDateJalali);
  const inserted = await client.query(
    'INSERT INTO dr.work_days ' +
    '(id, business_date_jalali, state, opened_local_time, opened_at_utc) ' +
    'VALUES ($1::uuid, $2::dr.jalali_date, \'open\', $3::time, clock_timestamp()) ' +
    'ON CONFLICT (business_date_jalali) DO NOTHING RETURNING id::text AS id',
    [randomUUID(), businessDateJalali, current.localTime],
  );
  if (inserted.rowCount === 1) {
    await appendWorkdayEvent(client, {
      workdayId: inserted.rows[0].id,
      kind: 'system_opened',
      previousState: null,
      newState: 'open',
      actor: null,
      actorLabel: 'سیستم',
      dateJalali: businessDateJalali,
      localTime: current.localTime,
    });
  }

  const day = await client.query(
    'SELECT id::text AS id, business_date_jalali::text AS business_date_jalali, state, ' +
    'opened_local_time::text AS opened_local_time, closed_local_time::text AS closed_local_time, ' +
    'closed_at_utc, closed_by_user_id::text AS closed_by_user_id ' +
    'FROM dr.work_days WHERE business_date_jalali = $1::dr.jalali_date FOR ' + lockMode,
    [businessDateJalali],
  );
  if (day.rowCount !== 1) fail('WORKDAY_UNAVAILABLE', 500);
  return { current, day: day.rows[0], businessDateJalali, businessDateGregorian };
}

/**
 * Serializes a daily mutation against close/reopen. SHARE locks allow normal
 * clinic writes to proceed concurrently, but a close's UPDATE lock waits for
 * all in-flight mutations and blocks later writes until the close commits.
 */
export async function assertCurrentWorkdayOpen(client, { clock = () => new Date(), dateJalali = null } = {}) {
  const { current, day, businessDateJalali } = await lockCurrentWorkday(client, clock, 'SHARE', dateJalali);
  if (day.state !== 'open') fail('WORKDAY_CLOSED', 409);
  return { workdayId: day.id, businessDateJalali, localTime: current.localTime };
}

export async function assertWorkdaysOpen(client, { clock = () => new Date(), datesJalali = [] } = {}) {
  if (!Array.isArray(datesJalali) || datesJalali.length > 8) fail('INVALID_WORKDAY_DATES');
  const normalized = [...new Set(datesJalali.map((value) => {
    try { return normalizeJalaliDateInput(value); } catch { fail('INVALID_WORKDAY_DATE'); }
  }))].sort();
  for (const dateJalali of normalized) await assertCurrentWorkdayOpen(client, { clock, dateJalali });
  return normalized;
}

const CLOSE_SNAPSHOT_SQL = `
WITH insurer_settlement_business_dates AS (
  SELECT st.id, st.amount_rial, st.payment_method,
    COALESCE(reconciled.payment_date_jalali, st.payment_date_jalali) AS payment_date_jalali
  FROM dr.insurer_settlements st
  LEFT JOIN LATERAL (
    SELECT r.payment_date_jalali
    FROM dr.insurer_settlement_date_reconciliations r
    WHERE r.settlement_id = st.id
    ORDER BY r.created_at_utc DESC, r.id DESC
    LIMIT 1
  ) reconciled ON TRUE
)
SELECT 'appointment_count'::text AS total_code, NULL::bigint AS amount_rial,
  COUNT(*)::bigint AS record_count, NULL::numeric(24,3) AS quantity_value
FROM dr.appointments
WHERE appointment_date_jalali = $1::dr.jalali_date AND archived_at_utc IS NULL

UNION ALL
SELECT 'performed_treatment_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.treatment_events
WHERE service_date_jalali = $1::dr.jalali_date AND status = 'performed'

UNION ALL
SELECT 'performed_treatment_without_financial_snapshot_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.treatment_events t
WHERE t.service_date_jalali = $1::dr.jalali_date AND t.status = 'performed'
  AND NOT EXISTS (SELECT 1 FROM dr.treatment_financial_snapshots fs WHERE fs.treatment_id = t.id)

UNION ALL
SELECT 'treatment_gross_amount_rial', COALESCE(SUM(fs.gross_amount_rial),0)::bigint,
  COUNT(fs.treatment_id)::bigint, NULL::numeric(24,3)
FROM dr.treatment_events t
JOIN dr.treatment_financial_snapshots fs ON fs.treatment_id = t.id
WHERE t.service_date_jalali = $1::dr.jalali_date AND t.status = 'performed'

UNION ALL
SELECT 'treatment_patient_share_rial', COALESCE(SUM(fs.patient_share_after_discount_rial),0)::bigint,
  COUNT(fs.treatment_id)::bigint, NULL::numeric(24,3)
FROM dr.treatment_events t
JOIN dr.treatment_financial_snapshots fs ON fs.treatment_id = t.id
WHERE t.service_date_jalali = $1::dr.jalali_date AND t.status = 'performed'

UNION ALL
SELECT 'treatment_insurer_share_rial', COALESCE(SUM(fs.insurer_share_rial),0)::bigint,
  COUNT(fs.treatment_id)::bigint, NULL::numeric(24,3)
FROM dr.treatment_events t
JOIN dr.treatment_financial_snapshots fs ON fs.treatment_id = t.id
WHERE t.service_date_jalali = $1::dr.jalali_date AND t.status = 'performed'

UNION ALL
SELECT 'patient_payment_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'patient_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'patient_payment_amount_rial', COALESCE(SUM(e.amount_rial),0)::bigint,
  COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'patient_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'patient_payment_cash_rial', COALESCE(SUM(e.amount_rial) FILTER (WHERE e.payment_method = 'cash'),0)::bigint,
  COUNT(*) FILTER (WHERE e.payment_method = 'cash')::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'patient_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'patient_payment_card_rial', COALESCE(SUM(e.amount_rial) FILTER (WHERE e.payment_method = 'card'),0)::bigint,
  COUNT(*) FILTER (WHERE e.payment_method = 'card')::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'patient_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'patient_payment_transfer_rial', COALESCE(SUM(e.amount_rial) FILTER (WHERE e.payment_method = 'transfer'),0)::bigint,
  COUNT(*) FILTER (WHERE e.payment_method = 'transfer')::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'patient_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'patient_payment_other_rial', COALESCE(SUM(e.amount_rial) FILTER (WHERE e.payment_method = 'other'),0)::bigint,
  COUNT(*) FILTER (WHERE e.payment_method = 'other')::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'patient_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'insurer_receipt_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM insurer_settlement_business_dates
WHERE payment_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'insurer_receipt_amount_rial', COALESCE(SUM(amount_rial),0)::bigint,
  COUNT(*)::bigint, NULL::numeric(24,3)
FROM insurer_settlement_business_dates
WHERE payment_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'insurer_receipt_cash_rial', COALESCE(SUM(amount_rial) FILTER (WHERE payment_method = 'cash'),0)::bigint,
  COUNT(*) FILTER (WHERE payment_method = 'cash')::bigint, NULL::numeric(24,3)
FROM insurer_settlement_business_dates
WHERE payment_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'insurer_receipt_card_rial', COALESCE(SUM(amount_rial) FILTER (WHERE payment_method = 'card'),0)::bigint,
  COUNT(*) FILTER (WHERE payment_method = 'card')::bigint, NULL::numeric(24,3)
FROM insurer_settlement_business_dates
WHERE payment_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'insurer_receipt_transfer_rial', COALESCE(SUM(amount_rial) FILTER (WHERE payment_method = 'transfer'),0)::bigint,
  COUNT(*) FILTER (WHERE payment_method = 'transfer')::bigint, NULL::numeric(24,3)
FROM insurer_settlement_business_dates
WHERE payment_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'insurer_receipt_other_rial', COALESCE(SUM(amount_rial) FILTER (WHERE payment_method = 'other'),0)::bigint,
  COUNT(*) FILTER (WHERE payment_method = 'other')::bigint, NULL::numeric(24,3)
FROM insurer_settlement_business_dates
WHERE payment_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'unassigned_legacy_insurer_settlement_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM insurer_settlement_business_dates
WHERE payment_date_jalali IS NULL

UNION ALL
SELECT 'unassigned_legacy_insurer_settlement_amount_rial', COALESCE(SUM(amount_rial),0)::bigint,
  COUNT(*)::bigint, NULL::numeric(24,3)
FROM insurer_settlement_business_dates
WHERE payment_date_jalali IS NULL

UNION ALL
SELECT 'expense_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.expenses
WHERE expense_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'expense_amount_rial', COALESCE(SUM(amount_rial),0)::bigint,
  COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.expenses
WHERE expense_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'expense_cash_rial', COALESCE(SUM(amount_rial) FILTER (WHERE method_code = 'cash'),0)::bigint,
  COUNT(*) FILTER (WHERE method_code = 'cash')::bigint, NULL::numeric(24,3)
FROM dr.expenses
WHERE expense_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'expense_card_rial', COALESCE(SUM(amount_rial) FILTER (WHERE method_code = 'card'),0)::bigint,
  COUNT(*) FILTER (WHERE method_code = 'card')::bigint, NULL::numeric(24,3)
FROM dr.expenses
WHERE expense_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'expense_transfer_rial', COALESCE(SUM(amount_rial) FILTER (WHERE method_code = 'transfer'),0)::bigint,
  COUNT(*) FILTER (WHERE method_code = 'transfer')::bigint, NULL::numeric(24,3)
FROM dr.expenses
WHERE expense_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'expense_other_rial', COALESCE(SUM(amount_rial) FILTER (WHERE method_code = 'other'),0)::bigint,
  COUNT(*) FILTER (WHERE method_code = 'other')::bigint, NULL::numeric(24,3)
FROM dr.expenses
WHERE expense_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'inventory_movement_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.inventory_movements
WHERE movement_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'inventory_opening_quantity', NULL::bigint, NULL::bigint,
  COALESCE(SUM(quantity) FILTER (WHERE movement_kind = 'opening'),0)::numeric(24,3)
FROM dr.inventory_movements
WHERE movement_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'inventory_inbound_quantity', NULL::bigint, NULL::bigint,
  COALESCE(SUM(quantity) FILTER (WHERE movement_kind = 'inbound'),0)::numeric(24,3)
FROM dr.inventory_movements
WHERE movement_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'inventory_outbound_quantity', NULL::bigint, NULL::bigint,
  COALESCE(SUM(quantity) FILTER (WHERE movement_kind = 'outbound'),0)::numeric(24,3)
FROM dr.inventory_movements
WHERE movement_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'inventory_correction_in_quantity', NULL::bigint, NULL::bigint,
  COALESCE(SUM(ABS(signed_quantity)) FILTER (WHERE movement_kind = 'correction' AND signed_quantity > 0),0)::numeric(24,3)
FROM dr.inventory_movements
WHERE movement_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'inventory_correction_out_quantity', NULL::bigint, NULL::bigint,
  COALESCE(SUM(ABS(signed_quantity)) FILTER (WHERE movement_kind = 'correction' AND signed_quantity < 0),0)::numeric(24,3)
FROM dr.inventory_movements
WHERE movement_date_jalali = $1::dr.jalali_date
`;

function serializeTotals(rows) {
  return rows.map((row) => ({
    totalCode: row.total_code,
    amountRial: row.amount_rial == null ? null : String(row.amount_rial),
    recordCount: row.record_count == null ? null : String(row.record_count),
    quantity: row.quantity_value == null ? null : String(row.quantity_value),
  }));
}

function requireManager(actor) {
  if (actor?.isManager !== true) fail('MANAGER_REQUIRED', 403);
}

async function closeCurrentWorkday({ client, actor, payload }, clock) {
  requireManager(actor);
  exactObject(payload, ['dateJalali'], 'INVALID_WORKDAY_CLOSE_PAYLOAD');
  if (typeof payload.dateJalali !== 'string') fail('INVALID_WORKDAY_DATE');
  let requestedDate;
  try { requestedDate = normalizeJalaliDateInput(payload.dateJalali); } catch { fail('INVALID_WORKDAY_DATE'); }
  const { current, day, businessDateJalali, businessDateGregorian } = await lockCurrentWorkday(client, clock, 'UPDATE', requestedDate);
  if (day.state !== 'open') fail('WORKDAY_ALREADY_CLOSED', 409);

  const latest = await client.query(
    'SELECT COALESCE(MAX(snapshot_version), 0)::text AS latest_version ' +
    'FROM dr.workday_close_totals WHERE work_day_id = $1::uuid',
    [day.id],
  );
  const latestVersion = BigInt(latest.rows[0]?.latest_version ?? '0');
  if (latestVersion >= 2147483647n) fail('WORKDAY_SNAPSHOT_VERSION_OVERFLOW', 409);
  const snapshotVersion = Number(latestVersion + 1n);

  const captured = await client.query(CLOSE_SNAPSHOT_SQL, [
    businessDateJalali, businessDateGregorian, current.timeZone,
  ]);
  if (!Array.isArray(captured.rows) || captured.rows.length < 1) fail('WORKDAY_SNAPSHOT_UNAVAILABLE', 500);
  const totals = serializeTotals(captured.rows);
  await client.query(
    'INSERT INTO dr.workday_close_totals ' +
    '(work_day_id, snapshot_version, total_code, amount_rial, record_count, quantity_value) ' +
    'SELECT $1::uuid, $2::integer, x.total_code, x.amount_rial, x.record_count, x.quantity_value ' +
    'FROM jsonb_to_recordset($3::jsonb) AS x(total_code text, amount_rial bigint, record_count bigint, quantity_value numeric)',
    [day.id, snapshotVersion, JSON.stringify(captured.rows)],
  );
  await client.query(
    'UPDATE dr.work_days SET state = \'closed\', closed_local_time = $2::time, ' +
    'closed_at_utc = clock_timestamp(), closed_by_user_id = $3::uuid, ' +
    'closed_by_label_snapshot = $4, reopened_by_user_id = NULL, reopen_reason = NULL, ' +
    'updated_at_utc = clock_timestamp() WHERE id = $1::uuid',
    [day.id, current.localTime, actor.userId, actor.displayName],
  );
  await appendWorkdayEvent(client, {
    workdayId: day.id, kind: 'closed', previousState: 'open', newState: 'closed',
    actor, actorLabel: actor.displayName, dateJalali: businessDateJalali,
    localTime: current.localTime, snapshotVersion,
  });
  return {
    entityId: day.id,
    businessDateJalali,
    state: 'closed',
    snapshotVersion,
    totals,
    status: 'closed',
  };
}

async function reopenCurrentWorkday({ client, actor, payload }, clock) {
  requireManager(actor);
  exactObject(payload, ['dateJalali', 'reason'], 'INVALID_WORKDAY_REOPEN_PAYLOAD');
  const reason = normalizeReason(payload.reason);
  let requestedDate;
  try { requestedDate = normalizeJalaliDateInput(payload.dateJalali); } catch { fail('INVALID_WORKDAY_DATE'); }
  const { current, businessDateJalali } = await lockCurrentWorkday(client, clock, 'UPDATE', requestedDate);
  const dayResult = await client.query(
    'SELECT id::text AS id, state FROM dr.work_days ' +
    'WHERE business_date_jalali = $1::dr.jalali_date FOR UPDATE',
    [businessDateJalali],
  );
  if (dayResult.rowCount !== 1 || dayResult.rows[0].state !== 'closed') fail('WORKDAY_NOT_CLOSED', 409);
  const day = dayResult.rows[0];
  const latest = await client.query(
    'SELECT COALESCE(MAX(snapshot_version), 0)::text AS latest_version ' +
    'FROM dr.workday_close_totals WHERE work_day_id = $1::uuid',
    [day.id],
  );
  const snapshotVersion = Number(BigInt(latest.rows[0]?.latest_version ?? '0'));
  if (!Number.isSafeInteger(snapshotVersion) || snapshotVersion < 1) fail('WORKDAY_CLOSE_SNAPSHOT_MISSING', 500);

  await client.query(
    'UPDATE dr.work_days SET state = \'open\', reopened_by_user_id = $2::uuid, ' +
    'reopen_reason = $3, updated_at_utc = clock_timestamp() WHERE id = $1::uuid',
    [day.id, actor.userId, reason],
  );
  await appendWorkdayEvent(client, {
    workdayId: day.id, kind: 'reopened', previousState: 'closed', newState: 'open',
    actor, actorLabel: actor.displayName, dateJalali: businessDateJalali,
    localTime: current.localTime, reason, snapshotVersion,
  });
  return {
    entityId: day.id,
    businessDateJalali,
    state: 'open',
    snapshotVersion,
    reason,
    status: 'reopened',
  };
}

export function registerWorkdayCommands(registry, { clock = () => new Date() } = {}) {
  for (const id of ['workday.close', 'workday.reopen']) {
    if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Workday command registry collision: ' + id);
  }
  registry.set('workday.close', Object.freeze({
    permissionId: 'workday.close',
    entityType: 'workday',
    resource: 'workday',
    maxExecutionMs: 10000,
    assertScope: async ({ actor }) => actor?.isManager === true,
    operation: (context) => closeCurrentWorkday(context, clock),
  }));
  registry.set('workday.reopen', Object.freeze({
    permissionId: 'workday.reopen',
    entityType: 'workday',
    resource: 'workday',
    maxExecutionMs: 5000,
    assertScope: async ({ actor }) => actor?.isManager === true,
    operation: (context) => reopenCurrentWorkday(context, clock),
  }));
  return registry;
}


/**
 * Appointment slots in the future are not tied to an already closable day.
 * For today and historical dates, serialize every appointment mutation with
 * that date's workday state so a closed snapshot cannot be altered afterward.
 */
export async function assertWorkdaysOpenOrFuture(client, { clock = () => new Date(), datesJalali = [] } = {}) {
  if (!Array.isArray(datesJalali) || datesJalali.length > 8) fail('INVALID_WORKDAY_DATES');
  const normalized = [...new Set(datesJalali.map((value) => {
    try { return normalizeJalaliDateInput(value); } catch { fail('INVALID_WORKDAY_DATE'); }
  }))].sort();
  for (const dateJalali of normalized) {
    try {
      await assertCurrentWorkdayOpen(client, { clock, dateJalali });
    } catch (error) {
      if (error?.code !== 'WORKDAY_DATE_IN_FUTURE') throw error;
    }
  }
  return normalized;
}
