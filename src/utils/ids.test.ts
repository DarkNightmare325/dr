import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecordId } from './ids';

test('creates collision-resistant IDs with a validated record prefix', () => {
  const generated = new Set(Array.from({ length: 2000 }, () => createRecordId('patient')));
  assert.equal(generated.size, 2000);
  assert.match([...generated][0], /^patient_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
});

test('rejects invalid record prefixes', () => {
  assert.throws(() => createRecordId(''), TypeError);
  assert.throws(() => createRecordId('x'.repeat(33)), TypeError);
});
