'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeLegacyRialData, normalizeLegacyStorageSnapshot } = require('./rial-currency-migration.cjs');

test('accepts an explicitly Rial-marked data object without changing any value or reference', () => {
  const source = {
    currencyUnit: 'IRR',
    tariffs: [{ id: 'tar-1', contractPrice: 12_700_000 }],
    payments: [{ id: 'pay-1', netAmount: 8_450_000 }],
    expenses: [{ id: 'exp-1', amount: 900_000 }],
    patients: [{ id: 'p-1', balance: 4_200_000 }],
  };
  assert.strictEqual(normalizeLegacyRialData(source), source);
  assert.deepEqual(source.tariffs[0].contractPrice, 12_700_000);
  assert.equal(source.payments[0].netAmount, 8_450_000);
  assert.equal(source.expenses[0].amount, 900_000);
  assert.equal(source.patients[0].balance, 4_200_000);
});

test('rejects an unmarked legacy data object without mutating it', () => {
  const source = {
    tariffs: [{ id: 'tar_legacy', contractPrice: 100 }],
    payments: [{ id: 'pay-1', netAmount: 200 }],
  };
  const before = JSON.stringify(source);
  assert.throws(
    () => normalizeLegacyRialData(source),
    error => error.code === 'ERR_RIAL_CURRENCY_MIGRATION' && /صریحاً ریال/.test(error.message),
  );
  assert.equal(JSON.stringify(source), before);
});

test('rejects an unknown currency marker without mutating data', () => {
  const source = { currencyUnit: 'TOMAN', payments: [{ id: 'pay-1', netAmount: 200 }] };
  const before = JSON.stringify(source);
  assert.throws(() => normalizeLegacyRialData(source), { code: 'ERR_RIAL_CURRENCY_MIGRATION' });
  assert.equal(JSON.stringify(source), before);
});

test('imports an explicitly Rial-marked legacy storage snapshot verbatim', () => {
  const source = {
    currencyUnit: 'IRR',
    patients: JSON.stringify([{ id: 'p-1', fileNumber: 1, balance: 12_345_678 }]),
    payments: [{ id: 'pay-1', fileNumber: 1, netAmount: 2_500_000 }],
    tariffs: [{ id: 'tar-1', contractPrice: 15_000_000 }],
    workday: JSON.stringify({ dateJalali: '1405/08/20', isOpen: false, openedAtJalali: '1405/08/20' }),
    users: [{ id: 'manager-1', role: 'manager' }],
  };
  const before = JSON.stringify(source);
  const result = normalizeLegacyStorageSnapshot(source);
  assert.deepEqual(JSON.parse(result.patients), [{ id: 'p-1', fileNumber: 1, balance: 12_345_678 }]);
  assert.deepEqual(result.payments, [{ id: 'pay-1', fileNumber: 1, netAmount: 2_500_000 }]);
  assert.deepEqual(result.tariffs, [{ id: 'tar-1', contractPrice: 15_000_000 }]);
  assert.equal(JSON.parse(result.workday).dateJalali, '1405/08/20');
  assert.deepEqual(source && JSON.stringify(source), before);
});

test('rejects an unmarked legacy storage snapshot and preserves its original contents', () => {
  const source = {
    patients: JSON.stringify([{ id: 'p-1', fileNumber: 1, balance: 100 }]),
    payments: [{ id: 'pay-1', netAmount: 200 }],
  };
  const before = JSON.stringify(source);
  assert.throws(
    () => normalizeLegacyStorageSnapshot(source),
    error => error.code === 'ERR_RIAL_CURRENCY_MIGRATION' && /صریحاً ریال/.test(error.message),
  );
  assert.equal(JSON.stringify(source), before);
});

test('rejects malformed collections in a marked legacy storage snapshot without rewriting the source', () => {
  const source = { currencyUnit: 'IRR', patients: 'not-json' };
  assert.throws(() => normalizeLegacyStorageSnapshot(source), /قابل خواندن نیست/);
  assert.equal(source.patients, 'not-json');
});
