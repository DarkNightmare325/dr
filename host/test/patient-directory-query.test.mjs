import test from 'node:test';
import assert from 'node:assert/strict';
import { createCoreQueryRegistry } from '../src/queries/user-directory.mjs';
import { normalizePatientSearchTerm } from '../src/queries/patient-directory.mjs';

const FIRST_ID = '00000000-0000-4000-8000-000000000001';
const SECOND_ID = '00000000-0000-4000-8000-000000000002';

function patientRow(id, fileNumber, firstName, lastName) {
  return {
    patient_id: id,
    file_number: String(fileNumber),
    first_name: firstName,
    last_name: lastName,
    phone: '021-12345678',
    mobile: '09121234567',
    registration_date_jalali: '1405-01-01',
    is_active: true,
  };
}

test('patient search normalizes Persian/Arabic digits and common Arabic letter variants', () => {
  assert.equal(normalizePatientSearchTerm('  ۱۲۳۴۵۶۷۸۹۰  '), '1234567890');
  assert.equal(normalizePatientSearchTerm('علي كاظم'), 'علی کاظم');
  assert.equal(normalizePatientSearchTerm('   '), null);
});

test('patient-directory query uses its own exact permission without hidden role ceilings', async () => {
  const registry = createCoreQueryRegistry();
  const query = registry.get('patient.directory.search');
  assert.ok(query);
  assert.equal(query.permissionId, 'patient.directory.search');
  assert.equal(query.resource, 'patient_directory');
  assert.equal(await query.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await query.assertScope({ actor: { isManager: false, userId: SECOND_ID } }), true);
});

test('patient directory uses bounded keyset paging and a minimal non-clinical projection', async () => {
  const query = createCoreQueryRegistry().get('patient.directory.search');
  const calls = [];
  const rows = [
    patientRow(FIRST_ID, 101, 'علی', 'رضایی'),
    patientRow(SECOND_ID, 202, 'مینا', 'محمدی'),
  ];
  const firstPage = await query.query({
    client: {
      async query(sql, parameters) {
        calls.push({ sql, parameters });
        return { rows };
      },
    },
    criteria: { search: '۰۱۲۳۴۵۶۷۸۹' },
    actor: { isManager: true, userId: SECOND_ID },
    page: { limit: 1, cursor: null },
  });

  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /ORDER BY file_number ASC, id ASC LIMIT \$6/);
  assert.match(calls[0].sql, /strpos\(COALESCE\(national_id_normalized/);
  assert.match(calls[0].sql, /mobile_search/);
  assert.match(calls[0].sql, /phone_search/);
  const selectClause = calls[0].sql.split('FROM dr.patients')[0];
  assert.match(selectClause, /SELECT id::text AS patient_id/);
  assert.doesNotMatch(selectClause, /national_id_normalized|address|notes|balance|primary_doctor_id/);
  assert.deepEqual(calls[0].parameters, [false, '0123456789', '0123456789', null, null, true, SECOND_ID, 2]);
  assert.equal(firstPage.items.length, 1);
  assert.equal(firstPage.items[0].patientId, FIRST_ID);
  assert.equal(firstPage.items[0].fileNumber, '101');
  assert.equal(Object.hasOwn(firstPage.items[0], 'nationalId'), false);
  assert.equal(Object.hasOwn(firstPage.items[0], 'address'), false);
  assert.equal(Object.hasOwn(firstPage.items[0], 'balance'), false);
  assert.equal(typeof firstPage.nextCursor, 'string');

  const secondPage = await query.query({
    client: {
      async query(sql, parameters) {
        calls.push({ sql, parameters });
        return { rows: [rows[1]] };
      },
    },
    criteria: {},
    actor: { isManager: true, userId: SECOND_ID },
    page: { limit: 1, cursor: firstPage.nextCursor },
  });
  assert.deepEqual(calls[1].parameters, [false, null, '', '101', FIRST_ID, true, SECOND_ID, 2]);
  assert.equal(secondPage.items[0].fileNumber, '202');
  assert.equal(secondPage.nextCursor, null);
});

test('patient directory rejects unsupported criteria, invalid archive flags and malformed cursors', async () => {
  const query = createCoreQueryRegistry().get('patient.directory.search');
  const client = { query: async () => ({ rows: [] }) };
  await assert.rejects(
    () => query.query({ client, criteria: { revealAll: true }, page: { limit: 10, cursor: null } }),
    (error) => error.code === 'INVALID_QUERY_CRITERIA' && error.status === 400,
  );
  await assert.rejects(
    () => query.query({ client, criteria: { includeArchived: 'yes' }, page: { limit: 10, cursor: null } }),
    (error) => error.code === 'INVALID_QUERY_CRITERIA' && error.status === 400,
  );
  await assert.rejects(
    () => query.query({ client, criteria: {}, page: { limit: 10, cursor: 'invalid' } }),
    (error) => error.code === 'INVALID_QUERY_CURSOR' && error.status === 400,
  );
  await assert.rejects(
    () => query.query({ client, criteria: { search: 'x'.repeat(81) }, page: { limit: 10, cursor: null } }),
    (error) => error.code === 'INVALID_QUERY_CRITERIA' && error.status === 400,
  );
});
