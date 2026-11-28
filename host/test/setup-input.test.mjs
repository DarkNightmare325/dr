import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { readSetupPayload } from '../src/setup-input.mjs';

test('reads one UTF-8 JSON object from redirected stdin', async () => {
  const payload = { username: 'saadat', deviceName: 'اتاق مدیریت', password: 'a-long-test-password' };
  const input = Buffer.from(JSON.stringify(payload), 'utf8');
  assert.deepEqual(await readSetupPayload(Readable.from([input])), payload);
});

test('rejects empty redirected stdin', async () => {
  await assert.rejects(() => readSetupPayload(Readable.from([])), /input was empty/);
});

test('rejects malformed JSON without echoing input', async () => {
  await assert.rejects(() => readSetupPayload(Readable.from(['not-json'])), /not valid JSON/);
});

test('rejects JSON arrays and scalar values', async () => {
  await assert.rejects(() => readSetupPayload(Readable.from(['[]'])), /must be a JSON object/);
  await assert.rejects(() => readSetupPayload(Readable.from(['null'])), /must be a JSON object/);
});

test('rejects oversized setup payloads', async () => {
  await assert.rejects(
    () => readSetupPayload(Readable.from([Buffer.alloc(33, 0x61)]), { maxBytes: 32 }),
    /maximum allowed size/,
  );
});
