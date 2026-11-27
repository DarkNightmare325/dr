import test from 'node:test';
import assert from 'node:assert/strict';
import {
  archivePatientProfile,
  registerPatientProfileArchiveCommand,
} from '../src/commands/patient-profile-archive.mjs';

const patientId = '123e4567-e89b-12d3-a456-426614174000';

test('archive command is permission-bound and manager-scoped', async () => {
  const entry = registerPatientProfileArchiveCommand(new Map()).get('patient.profile.archive');
  assert.equal(entry.permissionId, 'patient.profile.archive');
  assert.equal(await entry.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await entry.assertScope({ actor: { isManager: false } }), false);
});

test('archive deactivates patient without deleting the record and returns audit detail', async () => {
  let query;
  const result = await archivePatientProfile({
    client: { query: async (sql, params) => {
      query = { sql, params };
      return { rowCount: 1, rows: [{ patient_id: patientId, file_number: '14' }] };
    } },
    payload: { patientId, reason: 'درخواست مدیر مطب' },
  });
  assert.match(query.sql, /SET is_active = FALSE/);
  assert.match(query.sql, /WHERE id = \$1::uuid AND is_active = TRUE/);
  assert.deepEqual(query.params, [patientId]);
  assert.deepEqual(result, {
    entityId: patientId, fileNumber: '14', archived: true, reason: 'درخواست مدیر مطب',
  });
});

test('archive rejects missing reason, malformed ID and unexpected destructive fields', async () => {
  const client = { query: async () => ({ rowCount: 1, rows: [{ patient_id: patientId, file_number: '1' }] }) };
  await assert.rejects(
    archivePatientProfile({ client, payload: { patientId } }),
    (error) => error.code === 'ARCHIVE_REASON_REQUIRED',
  );
  await assert.rejects(
    archivePatientProfile({ client, payload: { patientId: 'bad', reason: 'توضیح' } }),
    (error) => error.code === 'INVALID_PATIENT_ID',
  );
  await assert.rejects(
    archivePatientProfile({ client, payload: { patientId, reason: 'توضیح', hardDelete: true } }),
    (error) => error.code === 'UNEXPECTED_PATIENT_ARCHIVE_FIELD',
  );
});

test('archive distinguishes missing and already archived patients', async () => {
  const missing = { query: async () => ({ rowCount: 0, rows: [] }) };
  await assert.rejects(
    archivePatientProfile({ client: missing, payload: { patientId, reason: 'توضیح معتبر' } }),
    (error) => error.code === 'PATIENT_NOT_FOUND' && error.status === 404,
  );
  let calls = 0;
  const archived = { query: async () => {
    calls += 1;
    return calls === 1 ? { rowCount: 0, rows: [] } : { rowCount: 1, rows: [{ is_active: false }] };
  } };
  await assert.rejects(
    archivePatientProfile({ client: archived, payload: { patientId, reason: 'توضیح معتبر' } }),
    (error) => error.code === 'PATIENT_ALREADY_ARCHIVED' && error.status === 409,
  );
});
