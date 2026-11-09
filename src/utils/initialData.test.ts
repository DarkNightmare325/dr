import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INITIAL_PATIENTS,
  INITIAL_APPOINTMENTS,
  INITIAL_TREATMENTS,
  INITIAL_PAYMENTS,
  INITIAL_INSTALLMENT_PLANS,
  INITIAL_EXPENSES,
  INITIAL_STAFF,
  INITIAL_SHIFTS,
  INITIAL_INVENTORY,
  INITIAL_INVENTORY_TRANSACTIONS,
  INITIAL_INSURERS,
  INITIAL_TARIFFS,
  INITIAL_INSURANCE_CLAIMS,
  INITIAL_AUDIT_LOGS,
} from '../data/initialData';

test('fresh clinic installations never contain fictional operational records', () => {
  const operationalData = [
    INITIAL_PATIENTS,
    INITIAL_APPOINTMENTS,
    INITIAL_TREATMENTS,
    INITIAL_PAYMENTS,
    INITIAL_INSTALLMENT_PLANS,
    INITIAL_EXPENSES,
    INITIAL_STAFF,
    INITIAL_SHIFTS,
    INITIAL_INVENTORY,
    INITIAL_INVENTORY_TRANSACTIONS,
    INITIAL_INSURERS,
    INITIAL_TARIFFS,
    INITIAL_INSURANCE_CLAIMS,
    INITIAL_AUDIT_LOGS,
  ];
  for (const collection of operationalData) assert.deepEqual(collection, []);
});
