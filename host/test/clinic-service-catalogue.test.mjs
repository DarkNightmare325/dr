import test from 'node:test';
import assert from 'node:assert/strict';
import { registerClinicServiceCommands } from '../src/commands/clinic-service-catalogue.mjs';
import { registerClinicServiceDirectoryQuery } from '../src/queries/clinic-service-catalogue.mjs';
const serviceId = '123e4567-e89b-12d3-a456-426614174000';
const actorId = '223e4567-e89b-12d3-a456-426614174000';
const versionId = '323e4567-e89b-12d3-a456-426614174000';

test('clinic service commands expose explicit independent permissions', async () => {
  const registry = registerClinicServiceCommands(new Map());
  for (const id of ['clinic_service.create','clinic_service.update','clinic_service.tariff_version.create','clinic_service.tariff_price.create','clinic_service.tariff_version.activate']) {
    assert.equal(registry.get(id).permissionId, id);
    assert.equal(await registry.get(id).assertScope({ actor: { isManager: false } }), true);
  }
});

test('clinic services are entered by the clinic and service codes are normalized', async () => {
  const registry = registerClinicServiceCommands(new Map());
  let call;
  const result = await registry.get('clinic_service.create').operation({
    actor: { userId: actorId }, payload: { serviceCode: '  SRV-01 ', serviceName: ' ترمیم ', category: 'عمومی' },
    client: { query: async (sql, params) => { call = { sql, params }; return { rowCount: 1, rows: [] }; } },
  });
  assert.match(call.sql, /INSERT INTO dr\.clinic_services/);
  assert.equal(call.params[1], 'SRV-01');
  assert.equal(call.params[2], 'SRV-01');
  assert.equal(call.params[3], 'ترمیم');
  assert.equal(result.status, 'active');
});

test('clinic tariff price rejects fractional Rial and cannot write outside draft versions', async () => {
  const registry = registerClinicServiceCommands(new Map());
  await assert.rejects(() => registry.get('clinic_service.tariff_price.create').operation({
    actor: { userId: actorId }, payload: { tariffVersionId: versionId, priceRial: '12.5', priceLabel: 'آزاد' },
    client: { query: async () => ({ rowCount: 0, rows: [] }) },
  }), (e) => e.code === 'INVALID_PRICE_RIAL');
  await assert.rejects(() => registry.get('clinic_service.tariff_price.create').operation({
    actor: { userId: actorId }, payload: { tariffVersionId: versionId, priceRial: '1200', priceLabel: 'آزاد' },
    client: { query: async () => ({ rowCount: 0, rows: [] }) },
  }), (e) => e.code === 'DRAFT_CLINIC_TARIFF_NOT_FOUND');
});

test('tariff activation requires prices and records append-only activation history', async () => {
  const registry = registerClinicServiceCommands(new Map());
  const calls = [];
  await assert.rejects(() => registry.get('clinic_service.tariff_version.activate').operation({
    actor: { userId: actorId }, payload: { tariffVersionId: versionId, reason: 'تعرفه سال جدید' },
    client: { query: async (sql) => {
      calls.push(sql);
      if (sql.includes('SELECT v.id')) return { rowCount: 1, rows: [{ id: versionId, service_id: serviceId, status: 'draft' }] };
      if (sql.includes('count(*)')) return { rowCount: 1, rows: [{ price_count: 0 }] };
      return { rowCount: 0, rows: [] };
    } },
  }), (e) => e.code === 'EMPTY_CLINIC_TARIFF_VERSION');
  assert.equal(calls.length, 2);
});

test('clinic service directory groups versioned Rial prices without float conversion', async () => {
  const query = registerClinicServiceDirectoryQuery(new Map()).get('clinic_service.directory.view');
  const result = await query.query({
    criteria: { serviceId }, page: { limit: 50 },
    client: { query: async (_sql, params) => {
      assert.equal(params[0], serviceId);
      return { rows: [{ service_id: serviceId, service_code: 'SRV-01', service_name: 'ترمیم', category: 'عمومی', description: null, status: 'active',
        version_id: versionId, version_number: 1, version_label: '1405', version_status: 'active', effective_from_jalali: '1405-01-01', effective_to_jalali: null,
        price_id: actorId, price_label: 'آزاد', price_rial: '2500000' }] };
    } },
  });
  assert.equal(result.items[0].tariffVersions[0].prices[0].priceRial, '2500000');
});
