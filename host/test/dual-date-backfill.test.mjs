import test from 'node:test';
import assert from 'node:assert/strict';
import { backfillDualCalendarDates } from '../src/calendar/dual-date-backfill.mjs';

function fakePool(rowsByPair) {
  const calls = [];
  let rolledBack = false;
  const selectedPairs = new Set();
  const client = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql.startsWith('SELECT pg_advisory_xact_lock')) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.startsWith('SELECT ')) {
        const match = /FROM (dr\\.\\w+) WHERE (\\w+) IS NOT NULL AND (\\w+) IS NULL/.exec(sql);
        if (!match) throw new Error('Unexpected fake SELECT: ' + sql);
        const key = match[1] + '.' + match[2];
        const rows = params[0] === null && !selectedPairs.has(key) ? (rowsByPair[key] || []) : [];
        selectedPairs.add(key);
        return { rowCount: rows.length, rows };
      }
      if (sql.startsWith('UPDATE ')) {
        const rows = JSON.parse(params[0]);
        return { rowCount: rows.length, rows: [] };
      }
      if (sql === 'ROLLBACK') {
        rolledBack = true;
        return { rowCount: 0, rows: [] };
      }
      throw new Error('Unexpected fake query: ' + sql);
    },
    release() {},
  };
  return {
    calls,
    get rolledBack() { return rolledBack; },
    connect: async () => client,
  };
}

test('dual-date backfill fills only missing Gregorian equivalents in one transaction', async () => {
  const pool = fakePool({
    'dr.patients.birth_date_jalali': [
      { id: '11111111-1111-4111-8111-111111111111', jalali: '1405-01-01' },
    ],
  });
  const result = await backfillDualCalendarDates(pool);
  assert.equal(result['dr.patients.birth_date_jalali'], 1);
  assert.equal(result['dr.patients.registration_date_jalali'], 0);
  const update = pool.calls.find((call) => call.sql.startsWith('UPDATE dr.patients'));
  assert.ok(update);
  assert.deepEqual(JSON.parse(update.params[0]), [{
    id: '11111111-1111-4111-8111-111111111111',
    gregorian: '2026-03-21',
  }]);
  assert.equal(pool.calls[0].sql, 'BEGIN');
  assert.equal(pool.calls.at(-1).sql, 'COMMIT');
  assert.equal(pool.rolledBack, false);
});

test('dual-date backfill rolls back if a legacy Jalali date is invalid', async () => {
  const pool = fakePool({
    'dr.patients.birth_date_jalali': [
      { id: '11111111-1111-4111-8111-111111111111', jalali: '1405-12-30' },
    ],
  });
  await assert.rejects(backfillDualCalendarDates(pool), RangeError);
  assert.equal(pool.rolledBack, true);
  assert.equal(pool.calls.at(-1).sql, 'ROLLBACK');
});
