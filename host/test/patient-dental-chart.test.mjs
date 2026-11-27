import test from 'node:test';
import assert from 'node:assert/strict';
import { registerPatientDentalChartQuery } from '../src/queries/patient-dental-chart.mjs';
import {
  normalizeDentalChartPayload, editPatientDentalChart, registerPatientDentalChartCommand,
} from '../src/commands/patient-dental-chart.mjs';

const patientId = '123e4567-e89b-12d3-a456-426614174000';
const actorId = '223e4567-e89b-12d3-a456-426614174000';

test('dental chart query is permission-bound and returns ordered surface records', async () => {
  const entry = registerPatientDentalChartQuery(new Map()).get('patient.dental_chart.view');
  assert.equal(entry.permissionId, 'patient.dental_chart.view');
  assert.equal(await entry.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await entry.assertScope({ actor: { isManager: false } }), false);
  let params;
  const result = await entry.query({
    client: { query: async (_sql, values) => {
      params = values;
      return { rows: [{
        tooth_number: 16, surface_code: 'O', surface_state: 'caries',
        changed_by: actorId, last_changed_at_utc: new Date('2026-01-01T00:00:00Z'),
      }] };
    } },
    criteria: { patientId },
  });
  assert.deepEqual(params, [patientId]);
  assert.equal(result.items[0].surfaces[0].surfaceState, 'caries');
  assert.equal(result.items[0].surfaces[0].toothNumber, 16);
});

test('dental chart payload validates FDI teeth, surface compatibility and duplicates', () => {
  const valid = normalizeDentalChartPayload({
    patientId, surfaces: [{ toothNumber: 16, surfaceCode: 'O', surfaceState: 'caries' }],
  });
  assert.equal(valid.surfaces.length, 1);
  assert.throws(() => normalizeDentalChartPayload({
    patientId, surfaces: [{ toothNumber: 19, surfaceCode: 'O', surfaceState: 'caries' }],
  }), (error) => error.code === 'INVALID_DENTAL_CHART_SURFACE');
  assert.throws(() => normalizeDentalChartPayload({
    patientId, surfaces: [{ toothNumber: 11, surfaceCode: 'O', surfaceState: 'sound' }],
  }), (error) => error.code === 'INVALID_DENTAL_CHART_SURFACE');
  assert.throws(() => normalizeDentalChartPayload({
    patientId, surfaces: [
      { toothNumber: 16, surfaceCode: 'O', surfaceState: 'caries' },
      { toothNumber: 16, surfaceCode: 'O', surfaceState: 'restored' },
    ],
  }), (error) => error.code === 'DUPLICATE_DENTAL_CHART_SURFACE');
  assert.throws(() => normalizeDentalChartPayload({
    patientId, surfaces: [{ toothNumber: 16, surfaceCode: 'O', surfaceState: 'secret' }],
  }), (error) => error.code === 'INVALID_DENTAL_CHART_SURFACE');
});

test('dental chart edit performs parameterized relational upsert and records actor', async () => {
  const entry = registerPatientDentalChartCommand(new Map()).get('patient.dental_chart.edit');
  assert.equal(entry.permissionId, 'patient.dental_chart.edit');
  let call;
  const result = await editPatientDentalChart({
    client: { query: async (sql, params) => {
      call = { sql, params }; return { rowCount: 1, rows: [{ tooth_number: 16 }] };
    } },
    actor: { userId: actorId, isManager: true },
    payload: { patientId, surfaces: [{ toothNumber: 16, surfaceCode: 'O', surfaceState: 'restored' }] },
  });
  assert.match(call.sql, /jsonb_to_recordset/);
  assert.match(call.sql, /ON CONFLICT \(patient_id, tooth_number, surface_code\) DO UPDATE/);
  assert.equal(call.params[0], patientId);
  assert.equal(call.params[2], actorId);
  assert.deepEqual(result, { entityId: patientId, updatedSurfaces: 1 });
});
