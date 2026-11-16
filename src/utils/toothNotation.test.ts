import test from 'node:test';
import assert from 'node:assert/strict';
import { getPalmerToothPosition } from './toothNotation';

test('maps permanent FDI quadrants to Palmer positions', () => {
  assert.deepEqual(getPalmerToothPosition(18), { quadrant: 'upper-right', position: 8 });
  assert.deepEqual(getPalmerToothPosition(21), { quadrant: 'upper-left', position: 1 });
  assert.deepEqual(getPalmerToothPosition(38), { quadrant: 'lower-left', position: 8 });
  assert.deepEqual(getPalmerToothPosition(44), { quadrant: 'lower-right', position: 4 });
});

test('maps primary FDI quadrants to Palmer positions one through five', () => {
  assert.deepEqual(getPalmerToothPosition(55), { quadrant: 'upper-right', position: 5 });
  assert.deepEqual(getPalmerToothPosition(61), { quadrant: 'upper-left', position: 1 });
  assert.deepEqual(getPalmerToothPosition(75), { quadrant: 'lower-left', position: 5 });
  assert.deepEqual(getPalmerToothPosition(84), { quadrant: 'lower-right', position: 4 });
});

test('rejects invalid FDI tooth numbers instead of inventing Palmer positions', () => {
  for (const value of [0, 19, 29, 39, 49, 56, 66, 76, 86, 91, -11, 18.5, Number.NaN]) {
    assert.equal(getPalmerToothPosition(value), null, String(value));
  }
});
