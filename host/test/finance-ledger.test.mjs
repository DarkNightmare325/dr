import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerFinanceCommands } from '../src/commands/finance-ledger.mjs';
import { registerPatientFinanceQuery, registerInsurerReceivablesQuery } from '../src/queries/patient-finance.mjs';

const patientId = '123e4567-e89b-12d3-a456-426614174000';
const treatmentId = '223e4567-e89b-12d3-a456-426614174000';
const actorId = '323e4567-e89b-12d3-a456-426614174000';
const financeRegistry = () => registerFinanceCommands(new Map(), { assertWorkdayOpen: async () => {}, assertWorkdaysOpen: async () => {} });

test('finance commands register exact per-user permissions without manager-only scope', async () => {
  const registry = financeRegistry();
  for (const id of ['finance.treatment.post','finance.patient_payment.record','finance.insurer_payment.record']) {
    assert.equal(registry.get(id).permissionId, id);
    assert.equal(await registry.get(id).assertScope({ actor: { isManager: false } }), true);
  }
  const reconcile=registry.get('finance.insurer_payment.date.reconcile');
  assert.equal(reconcile.permissionId,'finance.insurer_payment.date.reconcile');
  assert.equal(await reconcile.assertScope({actor:{isManager:true}}),true);
  assert.equal(await reconcile.assertScope({actor:{isManager:false}}),true);
});

test('treatment posting derives Mode D split from immutable tariff snapshots', async () => {
  const registry = financeRegistry();
  const calls = [];
  const result = await registry.get('finance.treatment.post').operation({
    actor: { userId: actorId, isManager: true },
    payload: { treatmentId },
    client: { query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('FROM dr.treatment_events')) return { rowCount: 1, rows: [{ id: treatmentId, patient_id: patientId, treatment_mode: 'D', status: 'performed', performed_service_name_snapshot: 'درمان', tariff_contract_price_rial_snapshot: '1000', tariff_patient_share_rial_snapshot: '300', tariff_patient_share_percent_snapshot: null, tariff_insurer_share_rial_snapshot: '700', tariff_insurer_share_percent_snapshot: null }] };
      if (sql.includes('SELECT 1 FROM dr.finance_ledger_entries')) return { rowCount: 0, rows: [] };
      return { rowCount: 1, rows: [] };
    } },
  });
  assert.equal(result.patientAmountRial, '300');
  assert.equal(result.insurerAmountRial, '700');
  assert.equal(calls.filter((x) => x.sql.includes('INSERT INTO dr.finance_ledger_entries')).length, 2);
  assert.ok(calls.some((x) => x.sql.includes('INSERT INTO dr.treatment_financial_snapshots')));
  assert.equal(calls.find((x) => x.sql.includes('INSERT INTO dr.treatment_financial_snapshots')).params[2], '1000');
  assert.equal(calls.find((x) => x.sql.includes("'patient_receivable', 'treatment_charge'")).params[2], '300');
  assert.equal(calls.find((x) => x.sql.includes("'insurer_receivable', 'treatment_charge'")).params[2], '700');
});

test('Mode D refuses an incomplete split rather than inventing a price', async () => {
  const registry = financeRegistry();
  await assert.rejects(() => registry.get('finance.treatment.post').operation({
    actor: { userId: actorId, isManager: true }, payload: { treatmentId },
    client: { query: async (sql) => sql.includes('FROM dr.treatment_events')
      ? { rowCount: 1, rows: [{ id: treatmentId, patient_id: patientId, treatment_mode: 'D', status: 'performed', performed_service_name_snapshot: 'درمان', tariff_contract_price_rial_snapshot: '1000', tariff_patient_share_rial_snapshot: null, tariff_patient_share_percent_snapshot: null, tariff_insurer_share_rial_snapshot: null, tariff_insurer_share_percent_snapshot: null }] }
      : sql.includes('FROM dr.patients') ? { rowCount: 1, rows: [{ id: patientId }] } : { rowCount: 0, rows: [] } },
  }), (e) => e.code === 'MODE_D_SHARE_SPLIT_INCOMPLETE_OR_MISMATCHED');
});

test('non-insurance treatment requires immutable financial inputs before posting', async () => {
  const registry = financeRegistry();
  await assert.rejects(() => registry.get('finance.treatment.post').operation({
    actor: { userId: actorId, isManager: true }, payload: { treatmentId },
    client: { query: async (sql) => sql.includes('FROM dr.treatment_events') ? ({ rowCount: 1, rows: [{ id: treatmentId, patient_id: patientId, treatment_mode: 'A', status: 'performed', performed_service_name_snapshot: 'درمان' }] }) : sql.includes('FROM dr.patients') ? ({ rowCount: 1, rows: [{ id: patientId }] }) : ({ rowCount: 0, rows: [] }) },
  }), (e) => e.code === 'TREATMENT_FINANCIAL_SNAPSHOT_REQUIRED');
});

test('patient payment allocates FIFO and preserves excess as advance credit', async () => {
  const registry = financeRegistry();
  const inserts = [];
  const result = await registry.get('finance.patient_payment.record').operation({
    actor: { userId: actorId, isManager: true },
    payload: { patientId, amountRial: '900', method: 'card', reference: 'POS-1' },
    client: { query: async (sql, params) => {
      if (sql.includes('SELECT id FROM dr.patients')) return { rowCount: 1, rows: [{ id: patientId }] };
      if (sql.includes('SELECT id FROM dr.finance_ledger_entries')) return { rowCount: 0, rows: [] };
      if (sql.includes('INSERT INTO dr.finance_ledger_entries')) return { rowCount: 1, rows: [{ id: params[0] }] };
      if (sql.includes('SELECT e.id::text AS id')) return { rowCount: 1, rows: [{ id: treatmentId, amount_rial: '500', allocated: '100' }] };
      if (sql.includes('INSERT INTO dr.finance_payment_allocations')) inserts.push(params);
      return { rowCount: 1, rows: [] };
    } },
  });
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0][3], '400');
  assert.equal(result.allocatedRial, '400');
  assert.equal(result.creditRial, '500');
});

test('patient finance query returns balances as exact integer Rial strings', async () => {
  const query = registerPatientFinanceQuery(new Map()).get('finance.patient_ledger.view');
  const result = await query.query({
    criteria: { patientId }, page: { limit: 25 },
    client: { query: async (sql) => sql.includes('AS balance_rial')
      ? { rows: [{ balance_rial: '-250' }] }
      : { rows: [{ entry_id: treatmentId, account_type: 'patient_receivable', entry_type: 'patient_payment', direction: 'credit', amount_rial: '250', allocated_rial: '0', treatment_id: null, description_snapshot: 'پیش‌پرداخت', created_at_utc: '2026-11-27T00:00:00Z' }] } },
  });
  assert.equal(result.items[0].balanceRial, '-250');
  assert.equal(result.items[0].entries[0].amountRial, '250');
});

test('pre-existing advance credit is allocated automatically when a treatment is posted', async () => {
  const registry = financeRegistry();
  const allocations = [];
  const result = await registry.get('finance.treatment.post').operation({
    actor: { userId: actorId, isManager: true }, payload: { treatmentId, grossAmountRial: '500', patientShareBeforeDiscountRial: '500' },
    client: { query: async (sql, params) => {
      if (sql.includes('FROM dr.treatment_events')) return { rowCount: 1, rows: [{ id: treatmentId, patient_id: patientId, treatment_mode: 'A', status: 'performed', performed_service_name_snapshot: 'درمان' }] };
      if (sql.includes('FROM dr.patients')) return { rowCount: 1, rows: [{ id: patientId }] };
      if (sql.includes('SELECT 1 FROM dr.finance_ledger_entries')) return { rowCount: 0, rows: [] };
      if (sql.includes('FROM dr.finance_ledger_entries e') && sql.includes("e.entry_type = 'patient_payment'")) return { rowCount: 1, rows: [{ id: '423e4567-e89b-12d3-a456-426614174000', amount_rial: '700', allocated: '100' }] };
      if (sql.includes('INSERT INTO dr.finance_payment_allocations')) allocations.push(params);
      return { rowCount: 1, rows: [] };
    } },
  });
  assert.equal(result.patientAmountRial, '500');
  assert.equal(allocations.length, 1);
  assert.equal(allocations[0][3], '500');
});

test('insurer receivables are grouped by insurer and returned as IRR strings', async () => {
  const query = registerInsurerReceivablesQuery(new Map()).get('finance.insurer_receivables.view');
  let aggregateSql='';
  const result = await query.query({
    actor: { userId: actorId, isManager: true },
    criteria: {}, page: { limit: 25 },
    client: { query: async (_sql, params) => {
      assert.equal(params[0], null);
      if (_sql.trim().startsWith('SELECT st.id::text AS settlement_id')) return { rows: [{
        settlement_id:'623e4567-e89b-12d3-a456-426614174000',
        insurer_id:'523e4567-e89b-12d3-a456-426614174000',amount_rial:'800000',
        payment_method:'transfer',payment_reference:'BANK-1',recorded_date_jalali:null,
        effective_date_jalali:'1405-02-20',reconciliation_reason:'تطبیق رسید',
        reconciled_by:'مدیر',reconciled_at_utc:'2026-05-10T10:00:00Z',
        allocated_rial:'750000',unapplied_credit_rial:'50000',
      }] };
      aggregateSql=_sql;
      return { rows: [{ insurer_id: '523e4567-e89b-12d3-a456-426614174000', insurer_name: 'بیمه نمونه', treatment_count: 3, claimed_rial: '2000000', collected_rial: '800000', allocated_to_claims_rial: '750000', outstanding_rial: '1250000', receivable_rial: '1250000', unapplied_credit_rial: '50000' }] };
    } },
  });
  assert.match(aggregateSql,/FROM dr\.insurers i LEFT JOIN dr\.treatment_events/);
  assert.equal(result.items[0].claimedRial, '2000000');
  assert.equal(result.items[0].collectedRial, '800000');
  assert.equal(result.items[0].allocatedToClaimsRial, '750000');
  assert.equal(result.items[0].outstandingRial, '1250000');
  assert.equal(result.items[0].unappliedCreditRial, '50000');
  assert.equal(result.items[0].receivableRial, '1250000');
  assert.equal(result.items[0].treatmentCount, 3);
  assert.equal(result.items[0].settlementHistory[0].effectiveDateJalali,'1405-02-20');
  assert.equal(result.items[0].settlementHistory[0].reconciliationReason,'تطبیق رسید');
  assert.equal(result.items[0].settlementHistory[0].allocatedRial,'750000');
});

test('payment metadata is normalized before being persisted', async () => {
  const registry = financeRegistry();
  const calls = [];
  const result = await registry.get('finance.patient_payment.record').operation({
    actor: { userId: actorId, isManager: true },
    payload: { patientId, amountRial: '900', method: 'card', reference: '  POS-22  ' },
    client: { query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('SELECT id FROM dr.patients')) return { rowCount: 1, rows: [{ id: patientId }] };
      if (sql.includes('INSERT INTO dr.finance_ledger_entries')) return { rowCount: 1, rows: [{ id: params[0] }] };
      return { rowCount: 0, rows: [] };
    } },
  });
  const insert = calls.find((x) => x.sql.includes('INSERT INTO dr.finance_ledger_entries'));
  assert.equal(insert.params[5], 'card');
  assert.equal(insert.params[6], 'POS-22');
  assert.equal(result.creditRial, '900');
});

test('duplicate external payment reference is rejected for the same patient', async () => {
  const registry = financeRegistry();
  await assert.rejects(() => registry.get('finance.patient_payment.record').operation({
    actor: { userId: actorId, isManager: true }, payload: { patientId, amountRial: '100', method: 'card', reference: 'POS-22' },
    client: { query: async (sql) => {
      if (sql.includes('SELECT id FROM dr.patients')) return { rowCount: 1, rows: [{ id: patientId }] };
      if (sql.includes('payment_reference =')) return { rowCount: 1, rows: [{ id: treatmentId }] };
      return { rowCount: 0, rows: [] };
    } },
  }), (e) => e.code === 'DUPLICATE_PAYMENT_REFERENCE');
});

test('insurer settlement allocates FIFO against only that insurer receivables', async () => {
  let callsForSettlementDate = null;
  const registry = financeRegistry();
  const allocations = [];
  const result = await registry.get('finance.insurer_payment.record').operation({
    actor: { userId: actorId, isManager: true },
    payload: { insurerId: patientId, amountRial: '1200', method: 'transfer', reference: 'BANK-9', paymentDateJalali: '1405/02/20' },
    client: { query: async (sql, params) => {
      if (sql.includes('FROM dr.insurers')) return { rowCount: 1, rows: [{ id: patientId }] };
      if (sql.includes('FROM dr.insurer_settlements WHERE')) return { rowCount: 0, rows: [] };
      if (sql.includes('INSERT INTO dr.insurer_settlements')) { callsForSettlementDate = params; return { rowCount: 1, rows: [{ id: params[0] }] }; }
      if (sql.includes('FROM dr.finance_ledger_entries e JOIN dr.treatment_events')) return { rowCount: 1, rows: [{ id: treatmentId, amount_rial: '900', allocated: '100' }] };
      if (sql.includes('INSERT INTO dr.insurer_settlement_allocations')) allocations.push(params);
      return { rowCount: 1, rows: [] };
    } },
  });
  assert.equal(allocations[0][3], '800');
  assert.equal(result.allocatedRial, '800');
  assert.equal(result.unappliedCreditRial, '400');
  const settlementInsert = callsForSettlementDate;
  assert.ok(settlementInsert);
  assert.equal(settlementInsert[7], '1405-02-20');
  assert.equal(settlementInsert[8], '2026-05-10');
});


test('insurer settlement requires a valid Jalali business date', async () => {
  const command = financeRegistry().get('finance.insurer_payment.record');
  await assert.rejects(command.operation({
    actor: { userId: actorId, isManager: true },
    payload: { insurerId: patientId, amountRial: '100', method: 'transfer', paymentDateJalali: '1405-13-01' },
    client: { query: async () => ({ rowCount: 1, rows: [{ id: patientId }] }) },
  }), (error) => error.code === 'INVALID_INSURER_PAYMENT_DATE');
});


test('ordinary treatment stores gross, patient discount and net patient receivable separately', async () => {
  const registry = financeRegistry();
  const inserts = [];
  const result = await registry.get('finance.treatment.post').operation({
    actor: { userId: actorId, isManager: true },
    payload: { treatmentId, grossAmountRial: '100000', patientShareBeforeDiscountRial: '100000', treatmentDiscountRial: '15000', discountCategory: 'manager_discount', discountReason: 'تخفیف تأییدشده' },
    client: { query: async (sql, params) => {
      if (sql.includes('FROM dr.treatment_events')) return { rowCount: 1, rows: [{ id: treatmentId, patient_id: patientId, treatment_mode: 'A', status: 'performed', performed_service_name_snapshot: 'درمان' }] };
      if (sql.includes('FROM dr.patients')) return { rowCount: 1, rows: [{ id: patientId }] };
      if (sql.includes('SELECT 1 FROM dr.finance_ledger_entries')) return { rowCount: 0, rows: [] };
      if (sql.includes('INSERT INTO dr.treatment_financial_snapshots')) { inserts.push({ sql, params }); return { rowCount: 1, rows: [] }; }
      if (sql.includes('INSERT INTO dr.finance_ledger_entries')) { inserts.push({ sql, params }); return { rowCount: 1, rows: [] }; }
      return { rowCount: 1, rows: [] };
    } },
  });
  assert.equal(result.grossAmountRial, '100000');
  assert.equal(result.patientAmountRial, '85000');
  assert.equal(result.treatmentDiscountRial, '15000');
  assert.equal(inserts.find((x) => x.sql.includes('treatment_financial_snapshots')).params[4], '85000');
  assert.equal(inserts.find((x) => x.sql.includes('patient_receivable')).params[2], '85000');
});

test('full-discount treatment records gross basis without creating a patient receivable', async () => {
  const registry = financeRegistry();
  const inserts = [];
  const result = await registry.get('finance.treatment.post').operation({
    actor: { userId: actorId, isManager: true },
    payload: { treatmentId, grossAmountRial: '50000', patientShareBeforeDiscountRial: '50000', treatmentDiscountRial: '50000', isFullDiscount: true, discountCategory: 'free_service', discountReason: 'خدمت رایگان' },
    client: { query: async (sql, params) => {
      if (sql.includes('FROM dr.treatment_events')) return { rowCount: 1, rows: [{ id: treatmentId, patient_id: patientId, treatment_mode: 'A', status: 'performed', performed_service_name_snapshot: 'درمان' }] };
      if (sql.includes('FROM dr.patients')) return { rowCount: 1, rows: [{ id: patientId }] };
      if (sql.includes('SELECT 1 FROM dr.finance_ledger_entries')) return { rowCount: 0, rows: [] };
      if (sql.includes('INSERT INTO dr.treatment_financial_snapshots')) inserts.push(sql);
      if (sql.includes('INSERT INTO dr.finance_ledger_entries')) inserts.push(sql);
      return { rowCount: 1, rows: [] };
    } },
  });
  assert.equal(result.isFullDiscount, true);
  assert.equal(result.patientAmountRial, '0');
  assert.equal(inserts.filter((sql) => sql.includes('treatment_financial_snapshots')).length, 1);
  assert.equal(inserts.filter((sql) => sql.includes('finance_ledger_entries')).length, 0);
});

test('treatment financial posting rejects a discount larger than patient share', async () => {
  const registry = financeRegistry();
  await assert.rejects(registry.get('finance.treatment.post').operation({
    actor: { userId: actorId, isManager: true },
    payload: { treatmentId, grossAmountRial: '100', patientShareBeforeDiscountRial: '100', treatmentDiscountRial: '101', discountReason: 'invalid' },
    client: { query: async (sql) => sql.includes('FROM dr.treatment_events')
      ? { rowCount: 1, rows: [{ id: treatmentId, patient_id: patientId, treatment_mode: 'A', status: 'performed', performed_service_name_snapshot: 'درمان' }] }
      : sql.includes('FROM dr.patients') ? { rowCount: 1, rows: [{ id: patientId }] } : { rowCount: 0, rows: [] },
  } }), (error) => error.code === 'TREATMENT_DISCOUNT_EXCEEDS_PATIENT_SHARE');
});

test('insurer settlement business date reconciliation is manager-only and append-only',async()=>{
  const registry=financeRegistry();
  const command=registry.get('finance.insurer_payment.date.reconcile');
  const settlementId='423e4567-e89b-12d3-a456-426614174000';
  assert.equal(await command.assertScope({actor:{isManager:true}}),true);
  assert.equal(await command.assertScope({actor:{isManager:false}}),true);
  const calls=[];
  const client={query:async(sql,params)=>{
    calls.push({sql,params});
    if(sql.includes('pg_advisory_xact_lock')) return {rowCount:1,rows:[]};
    if(sql.includes('FROM dr.insurer_settlements')) return {rowCount:1,rows:[{id:settlementId,insurer_id:'523e4567-e89b-12d3-a456-426614174000',original_date:null}]};
    if(sql.includes('FROM dr.insurer_settlement_date_reconciliations')) return {rowCount:0,rows:[]};
    if(sql.includes('FROM dr.doctor_commission_accruals')) return {rowCount:0,rows:[]};
    return {rowCount:1,rows:[]};
  }};
  const result=await command.operation({client,actor:{userId:actorId,displayName:'مدیر',isManager:true},payload:{
    settlementId,paymentDateJalali:'۱۴۰۵/۰۲/۲۰',reason:'تطبیق با رسید بانکی',
  }});
  assert.equal(result.status,'reconciled');
  assert.equal(result.previousDateJalali,null);
  assert.equal(result.paymentDateJalali,'1405-02-20');
  const insert=calls.find(x=>x.sql.includes('INSERT INTO dr.insurer_settlement_date_reconciliations'));
  assert.equal(insert.params[2],'1405-02-20');
  assert.equal(insert.params[3],'2026-05-10');
});

test('legacy insurer settlement date reconciliation only locks the newly assigned business date', async () => {
  const settlementId = '423e4567-e89b-12d3-a456-426614174000';
  const guardedDates = [];
  const registry = registerFinanceCommands(new Map(), {
    assertWorkdayOpen: async () => {},
    assertWorkdaysOpen: async (_client, options) => { guardedDates.push(options.datesJalali); },
  });
  const calls = [];
  const client = { query: async (sql, params) => {
    const statement = String(sql);
    calls.push({ statement, params });
    if (statement.includes('pg_advisory_xact_lock')) return { rowCount: 1, rows: [] };
    if (statement.includes('FROM dr.insurer_settlements')) {
      return { rowCount: 1, rows: [{
        id: settlementId, insurer_id: '523e4567-e89b-12d3-a456-426614174000', original_date: null,
      }] };
    }
    if (statement.includes('FROM dr.insurer_settlement_date_reconciliations')) return { rowCount: 0, rows: [] };
    if (statement.includes('FROM dr.doctor_commission_accruals')) return { rowCount: 0, rows: [] };
    if (statement.includes('INSERT INTO dr.insurer_settlement_date_reconciliations')) return { rowCount: 1, rows: [] };
    throw new Error('Unexpected SQL: ' + statement);
  } };
  const result = await registry.get('finance.insurer_payment.date.reconcile').operation({
    client, actor: { userId: actorId, displayName: 'مدیر', isManager: true },
    payload: { settlementId, paymentDateJalali: '1405-02-20', reason: 'تطبیق رسید قدیمی' },
  });
  assert.equal(result.status, 'reconciled');
  assert.equal(result.previousDateJalali, null);
  assert.deepEqual(guardedDates, [['1405-02-20']]);
  assert.ok(calls.some((call) => call.statement.includes('INSERT INTO dr.insurer_settlement_date_reconciliations')));
});

test('insurer settlement date reconciliation rejects unchanged dates and malformed reasons',async()=>{
  const registry=financeRegistry();
  const command=registry.get('finance.insurer_payment.date.reconcile');
  const settlementId='423e4567-e89b-12d3-a456-426614174000';
  const client={query:async(sql)=>sql.includes('FROM dr.insurer_settlements')
    ? {rowCount:1,rows:[{id:settlementId,insurer_id:'523e4567-e89b-12d3-a456-426614174000',original_date:'1405-02-20'}]}
    : {rowCount:0,rows:[]}};
  await assert.rejects(command.operation({client,actor:{userId:actorId,displayName:'مدیر',isManager:true},payload:{
    settlementId,paymentDateJalali:'1405-02-20',reason:'همان تاریخ',
  }}),{code:'INSURER_SETTLEMENT_DATE_UNCHANGED'});
  await assert.rejects(command.operation({client,actor:{userId:actorId,displayName:'مدیر',isManager:true},payload:{
    settlementId,paymentDateJalali:'1405-02-21',reason:'bad\nreason',
  }}),{code:'INVALID_INSURER_SETTLEMENT_DATE_REASON'});
});

test('insurer settlement date cannot be changed after commission accrual has been generated',async()=>{
  const registry=financeRegistry();
  const command=registry.get('finance.insurer_payment.date.reconcile');
  const settlementId='423e4567-e89b-12d3-a456-426614174000';
  const client={query:async(sql)=> {
    if(sql.includes('FROM dr.insurer_settlements')) return {rowCount:1,rows:[{id:settlementId,original_date:null}]};
    if(sql.includes('FROM dr.insurer_settlement_date_reconciliations')) return {rowCount:0,rows:[]};
    if(sql.includes('FROM dr.doctor_commission_accruals')) return {rowCount:1,rows:[{one:1}]};
    return {rowCount:1,rows:[]};
  }};
  await assert.rejects(command.operation({client,actor:{userId:actorId,displayName:'مدیر',isManager:true},payload:{
    settlementId,paymentDateJalali:'1405-02-20',reason:'تطبیق رسید',
  }}),{code:'INSURER_SETTLEMENT_DATE_ALREADY_ACCRUED'});
});

test('ordinary insurer operator may reconcile only an assigned insurer settlement', async () => {
  const registry = financeRegistry();
  const command = registry.get('finance.insurer_payment.date.reconcile');
  const settlementId = '423e4567-e89b-12d3-a456-426614174000';
  const insurerId = '523e4567-e89b-12d3-8222-526614174000';
  const actor = { userId: actorId, displayName: 'مسئول بیمه', isManager: false };
  let wrote = false;
  const allowedClient = { query: async (sql) => {
    if (String(sql).includes('FROM dr.insurer_settlements')) return { rowCount: 1, rows: [{ id: settlementId, insurer_id: insurerId, original_date: null }] };
    if (String(sql).includes('user_insurer_scope_grants')) return { rowCount: 1, rows: [{ allowed: true }] };
    if (String(sql).includes('FROM dr.insurer_settlement_date_reconciliations')) return { rowCount: 0, rows: [] };
    if (String(sql).includes('FROM dr.doctor_commission_accruals')) return { rowCount: 0, rows: [] };
    if (String(sql).includes('INSERT INTO dr.insurer_settlement_date_reconciliations')) { wrote = true; return { rowCount: 1, rows: [] }; }
    return { rowCount: 1, rows: [] };
  } };
  const result = await command.operation({ client: allowedClient, actor, payload: {
    settlementId, paymentDateJalali: '1405-02-20', reason: 'تطبیق با رسید بانکی',
  } });
  assert.equal(result.status, 'reconciled');
  assert.equal(wrote, true);

  let businessWrites = 0;
  const deniedClient = { query: async (sql) => {
    if (String(sql).includes('pg_advisory_xact_lock')) return { rowCount: 1, rows: [] };
    if (String(sql).includes('FROM dr.insurer_settlements')) return { rowCount: 1, rows: [{ id: settlementId, insurer_id: insurerId, original_date: null }] };
    if (String(sql).includes('user_insurer_scope_grants')) return { rowCount: 1, rows: [{ allowed: false }] };
    businessWrites += 1;
    throw new Error('reconciliation must stop before reading/writing reconciliation history');
  } };
  await assert.rejects(command.operation({ client: deniedClient, actor, payload: {
    settlementId, paymentDateJalali: '1405-02-21', reason: 'تاریخ اصلاحی',
  } }), { code: 'RESOURCE_SCOPE_DENIED', status: 403 });
  assert.equal(businessWrites, 0);
});


test('finance allocation queries never lock append-only ledger rows directly', async () => {
  const source = await readFile(new URL('../src/commands/finance-ledger.mjs', import.meta.url), 'utf8');
  const lockQueries = source.split(/\r?\n/).filter((line) => /FOR UPDATE/.test(line));
  assert.ok(lockQueries.length >= 2);
  assert.ok(lockQueries.every((line) => !/FROM dr\.finance_ledger_entries|FROM dr\.insurer_settlements/.test(line)), lockQueries.join('\n'));
  assert.ok(lockQueries.some((line) => /FROM dr\.patients/.test(line)));
  assert.ok(lockQueries.some((line) => /FROM dr\.insurers/.test(line)));
});
test('patient finance projection separates ordinary receivable, installment balance and combined total', async () => {
  const registry = new Map();
  const { registerPatientFinanceQuery } = await import('../src/queries/patient-finance.mjs');
  registerPatientFinanceQuery(registry);
  const calls = [];
  const result = await registry.get('finance.patient_ledger.view').query({
    actor: { isManager: true },
    criteria: { patientId },
    page: { limit: 20, cursor: null },
    client: { query: async (sql) => {
      calls.push(String(sql));
      if (String(sql).includes('account_type IN')) return {
        rowCount: 1,
        rows: [{ entry_id: treatmentId, account_type: 'patient_installment_receivable',
          entry_type: 'installment_downpayment', direction: 'credit', amount_rial: '1000',
          treatment_id: null, description_snapshot: 'پیش‌پرداخت', payment_method: 'cash',
          payment_reference: null, created_at_utc: new Date().toISOString(), allocated_rial: '0' }],
      };
      if (String(sql).includes("account_type = 'patient_receivable'")) {
        return { rowCount: 1, rows: [{ balance_rial: '5000' }] };
      }
      return { rowCount: 1, rows: [{ balance_rial: '3000' }] };
    } },
  });
  const row = result.items[0];
  assert.equal(row.balanceRial, '5000');
  assert.equal(row.installmentBalanceRial, '3000');
  assert.equal(row.totalBalanceRial, '8000');
  assert.equal(row.entries[0].accountType, 'patient_installment_receivable');
  assert.equal(calls.length, 3);
});


test('daily workday snapshot separates installment receipts, down-payments and reversals', async () => {
  const snapshot = await readFile(new URL('../src/workday/snapshot.mjs', import.meta.url), 'utf8');
  for (const metric of [
    'installment_payment_count',
    'installment_payment_amount_rial',
    'installment_downpayment_count',
    'installment_downpayment_amount_rial',
    'installment_receipt_reversal_count',
    'installment_receipt_reversal_amount_rial',
  ]) assert.ok(snapshot.includes("'" + metric + "'"), 'missing daily metric ' + metric);
  assert.match(snapshot, /FROM dr\.patient_installment_payment_reversals r[\s\S]*JOIN dr\.finance_ledger_entries reversal/);
  assert.match(snapshot, /original\.payment_method = 'card'/);
});


test('normal patient payments allocate FIFO to restored installment receivables after a plan is voided', async () => {
  const registry = financeRegistry();
  const calls = [];
  const allocations = [];
  const result = await registry.get('finance.patient_payment.record').operation({
    actor: { userId: actorId, isManager: true },
    payload: { patientId, amountRial: '3000', method: 'cash' },
    client: { query: async (sql, params = []) => {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('SELECT id FROM dr.patients')) return { rowCount: 1, rows: [{ id: patientId }] };
      if (statement.includes('SELECT e.id::text AS id, e.amount_rial::text AS amount_rial')
        && statement.includes('charge_entry_id')) return {
        rowCount: 2,
        rows: [
          { id: treatmentId, amount_rial: '3000', allocated: '2000' },
          { id: '623e4567-e89b-12d3-a456-426614174000', amount_rial: '2000', allocated: '0' },
        ],
      };
      if (statement.includes('INSERT INTO dr.finance_payment_allocations')) {
        allocations.push(params);
        return { rowCount: 1, rows: [] };
      }
      if (statement.includes('INSERT INTO dr.finance_ledger_entries')) return { rowCount: 1, rows: [{ id: params[0] }] };
      return { rowCount: 0, rows: [] };
    } },
  });
  const chargeQuery = calls.find((call) => call.statement.includes('charge_entry_id'));
  assert.ok(chargeQuery.statement.includes("'installment_plan_void_restore'"));
  assert.equal(allocations.length, 2);
  assert.deepEqual(allocations.map((values) => [values[2], values[3]]), [
    [treatmentId, '1000'],
    ['623e4567-e89b-12d3-a456-426614174000', '2000'],
  ]);
  assert.equal(result.allocatedRial, '3000');
  assert.equal(result.creditRial, '0');
});
