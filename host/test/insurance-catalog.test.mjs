import test from 'node:test';
import assert from 'node:assert/strict';
import { registerInsuranceCatalogCommands } from '../src/commands/insurance-catalog.mjs';
import { registerInsuranceDirectoryQuery, registerPatientInsuranceReferralQuery } from '../src/queries/insurance-catalog.mjs';

const insurerId = '123e4567-e89b-12d3-a456-426614174000';
const actorId = '223e4567-e89b-12d3-a456-426614174000';
const versionId = '323e4567-e89b-12d3-a456-426614174000';

test('insurance catalog registers exact independent permissions', async () => {
  const registry = registerInsuranceCatalogCommands(new Map());
  for (const id of ['insurance.insurer.create', 'insurance.contract.create', 'insurance.tariff_version.create', 'insurance.tariff_line.create', 'insurance.tariff_version.activate']) {
    assert.equal(registry.get(id).permissionId, id);
    assert.equal(await registry.get(id).assertScope({ actor: { isManager: false } }), true);
  }
});

test('insurer creation normalizes and persists a clinic-entered insurer', async () => {
  let call;
  const registry = registerInsuranceCatalogCommands(new Map());
  const result = await registry.get('insurance.insurer.create').operation({
    actor: { userId: actorId, isManager: true },
    payload: { name: '  بیمه نمونه  ', legacyCapAmountRial: '2500000' },
    client: { query: async (sql, params) => { call = { sql, params }; return { rowCount: 1, rows: [] }; } },
  });
  assert.match(call.sql, /INSERT INTO dr\.insurers/);
  assert.equal(call.params[1], 'بیمه نمونه');
  assert.equal(call.params[2], 'بیمه نمونه');
  assert.equal(call.params[4], '2500000');
  assert.equal(result.status, 'active');
});

test('tariff line accepts only integer Rial amounts and draft versions', async () => {
  const registry = registerInsuranceCatalogCommands(new Map());
  let params;
  const result = await registry.get('insurance.tariff_line.create').operation({
    actor: { userId: actorId, isManager: true },
    payload: { tariffVersionId: versionId, tariffType: 'عمومی', serviceCode: 'S-01', serviceName: 'ترمیم', freePriceRial: '1000000', insurerSharePercent: '70', patientSharePercent: '30' },
    client: { query: async (_sql, values) => { params = values; return { rowCount: 1, rows: [{ id: '423e4567-e89b-12d3-a456-426614174000' }] }; } },
  });
  assert.equal(params[5], '1000000');
  assert.equal(result.tariffVersionId, versionId);
  await assert.rejects(() => registry.get('insurance.tariff_line.create').operation({
    actor: { userId: actorId, isManager: true }, payload: { tariffVersionId: versionId, tariffType: 'x', serviceCode: 'x', serviceName: 'x', freePriceRial: '1.5' },
    client: { query: async () => ({ rowCount: 1, rows: [] }) },
  }), (e) => e.code === 'INVALID_FREE_PRICE');
});

test('tariff activation rejects empty versions and replaces active version transactionally', async () => {
  const registry = registerInsuranceCatalogCommands(new Map());
  let calls = 0;
  await assert.rejects(() => registry.get('insurance.tariff_version.activate').operation({
    actor: { userId: actorId, isManager: true }, payload: { tariffVersionId: versionId },
    client: { query: async (sql) => { calls++; if (sql.includes('SELECT id, insurer_id')) return { rowCount: 1, rows: [{ id: versionId, insurer_id: insurerId }] }; return { rowCount: 1, rows: [{ line_count: 0 }] }; } },
  }), (e) => e.code === 'EMPTY_TARIFF_VERSION');
  assert.equal(calls, 2);
});

test('insurance directory query returns structured insurer, contract, tariff and Rial fields', async () => {
  const query = registerInsuranceDirectoryQuery(new Map()).get('insurance.directory.view');
  let params;
  const result = await query.query({
    client: { query: async (_sql, values) => { params = values; return { rows: [{
      insurer_id: insurerId, name: 'بیمه نمونه', status: 'active', contract_id: null, tariff_version_id: null, tariff_line_id: null,
    }] }; } },
    criteria: { includeInactive: false }, actor: { userId: actorId, isManager: true },
  });
  assert.deepEqual(params, [null, false, true, actorId]);
  assert.equal(result.items[0].name, 'بیمه نمونه');
  assert.equal(result.items[0].contract, null);
});

test('patient referral insert binds patient, insurer, contract, referral, policy and dates in the correct order', async () => {
  const registry = registerInsuranceCatalogCommands(new Map());
  let call;
  const result = await registry.get('patient.referral.create').operation({
    actor: { userId: actorId, isManager: true },
    payload: { patientId: insurerId, insurerId, contractId: null, referralNumber: 'REF-9', policyNumber: 'POL-8', issuedDateJalali: '1405-01-01', expiryDateJalali: '1405-12-29' },
    client: { query: async (sql, params) => { call = { sql, params }; return { rowCount: 1, rows: [{ id: versionId }] }; } },
  });
  assert.match(call.sql, /SELECT \$1::uuid, p\.id, i\.id, c\.id, \$5, \$6, \$7::dr\.jalali_date, \$8::dr\.jalali_date, \$9, \$10::uuid/);
  assert.equal(call.params[3], null);
  assert.equal(call.params[4], 'REF-9');
  assert.equal(call.params[5], 'POL-8');
  assert.equal(call.params[6], '1405-01-01');
  assert.equal(call.params[7], '1405-12-29');
  assert.equal(result.referralNumber, 'REF-9');
});

test('patient referral directory returns patient-scoped referral snapshots', async () => {
  const registry = registerPatientInsuranceReferralQuery(new Map());
  const query = registry.get('patient.referral.view');
  const result = await query.query({
    criteria: { patientId: insurerId }, page: { limit: 20 }, actor: { userId: actorId, isManager: true },
    client: { query: async (_sql, params) => {
      assert.equal(params[0], insurerId);
      return { rows: [{ referral_id: versionId, patient_id: insurerId, insurer_id: actorId, insurer_name: 'بیمه نمونه', contract_id: null, contract_number: null, referral_number: 'R-10', policy_number: 'P-10', issued_date_jalali: '1405-01-01', expiry_date_jalali: '1405-12-29', status: 'active', notes: null, created_at_utc: '2026-11-27T00:00:00Z' }] };
    } },
  });
  assert.equal(result.items[0].referralNumber, 'R-10');
  assert.equal(result.items[0].expiryDateJalali, '1405-12-29');
});

test('referral status updates append an audit event and block terminal reactivation', async () => {
  const registry = registerInsuranceCatalogCommands(new Map());
  const command = registry.get('patient.referral.edit');
  const calls = [];
  const result = await command.operation({
    actor: { userId: actorId, isManager: true },
    payload: { referralId: versionId, status: 'inactive', reason: 'تمدید قرارداد' },
    client: { query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('FROM dr.patient_insurance_referrals')) return { rowCount: 1, rows: [{ id: versionId, status: 'active', patient_id: insurerId, insurer_id: insurerId }] };
      return { rowCount: 1, rows: [] };
    } },
  });
  assert.equal(result.previousStatus, 'active');
  assert.equal(result.status, 'inactive');
  assert.ok(calls.some((x) => x.sql.includes('INSERT INTO dr.patient_insurance_referral_events')));
  await assert.rejects(() => command.operation({
    actor: { userId: actorId, isManager: true }, payload: { referralId: versionId, status: 'active', reason: 'بازگشت' },
    client: { query: async () => ({ rowCount: 1, rows: [{ id: versionId, status: 'cancelled', patient_id: insurerId, insurer_id: insurerId }] }) },
  }), (e) => e.code === 'REFERRAL_STATUS_TERMINAL');
});
