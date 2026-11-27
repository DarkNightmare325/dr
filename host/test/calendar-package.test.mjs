import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { downloadCalendarPackage, verifyCalendarPackage } from '../src/calendar/calendar-package.mjs';

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  return '{' + Object.keys(value).sort()
    .map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
}
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
function packageEnvelope(overrides = {}) {
  const payload = {
    schemaVersion: 1,
    calendar: 'jalali',
    year: 1406,
    revision: 'official-1406.1',
    publishedAt: '2026-11-27T08:00:00.000Z',
    events: [
      { date: '1406-01-01', title: 'نوروز', type: 'official_holiday' },
      { date: '1406-01-02', title: 'نوروز', type: 'official_holiday' },
    ],
    ...overrides,
  };
  return {
    payload,
    signature: sign(null, Buffer.from(canonicalJson(payload)), privateKey).toString('base64url'),
  };
}

test('signed Jalali calendar packages validate and sort events', () => {
  const result = verifyCalendarPackage(packageEnvelope(), publicKeyPem);
  assert.equal(result.year, 1406);
  assert.equal(result.revision, 'official-1406.1');
  assert.deepEqual(result.events.map((event) => event.date), ['1406-01-01', '1406-01-02']);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.events), true);
});

test('calendar packages reject tampering and malformed event dates', () => {
  const tampered = packageEnvelope();
  tampered.payload.events[0].title = 'دستکاری‌شده';
  assert.throws(() => verifyCalendarPackage(tampered, publicKeyPem), { code: 'CALENDAR_SIGNATURE_VERIFICATION_FAILED' });

  const invalidDate = packageEnvelope({
    events: [{ date: '1406-12-30', title: 'روز نامعتبر', type: 'official_holiday' }],
  });
  assert.throws(() => verifyCalendarPackage(invalidDate, publicKeyPem), { code: 'INVALID_CALENDAR_EVENT_DATE' });
});

test('calendar packages require canonical UTC publication timestamps', () => {
  const nonCanonical = packageEnvelope({ publishedAt: '2026-11-27T11:30:00+03:30' });
  assert.throws(() => verifyCalendarPackage(nonCanonical, publicKeyPem), {
    code: 'INVALID_CALENDAR_PAYLOAD',
  });
});

test('calendar packages reject duplicate events and events from another year', () => {
  const duplicate = packageEnvelope({
    events: [
      { date: '1406-01-01', title: 'نوروز', type: 'official_holiday' },
      { date: '1406-01-01', title: 'نوروز', type: 'official_holiday' },
    ],
  });
  assert.throws(() => verifyCalendarPackage(duplicate, publicKeyPem), { code: 'DUPLICATE_CALENDAR_EVENT' });

  const wrongYear = packageEnvelope({
    events: [{ date: '1405-12-29', title: 'پایان سال', type: 'occasion' }],
  });
  assert.throws(() => verifyCalendarPackage(wrongYear, publicKeyPem), { code: 'CALENDAR_EVENT_YEAR_MISMATCH' });
});

test('calendar updater downloads only HTTPS JSON and verifies its signature', async () => {
  const envelope = packageEnvelope();
  const fetchImpl = async (url, options) => {
    assert.equal(url.protocol, 'https:');
    assert.equal(options.redirect, 'error');
    return new Response(JSON.stringify(envelope), {
      status: 200,
      headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(JSON.stringify(envelope))) },
    });
  };
  const result = await downloadCalendarPackage('https://calendar.example.invalid/v1/jalali/1406', {
    publicKeyPem,
    fetchImpl,
  });
  assert.equal(result.year, 1406);
  await assert.rejects(
    downloadCalendarPackage('http://calendar.example.invalid/calendar', { publicKeyPem, fetchImpl }),
    { code: 'INVALID_CALENDAR_FEED_URL' },
  );
});

test('calendar updater rejects oversized and non-JSON feed responses', async () => {
  const tooLarge = async () => new Response('x'.repeat(2048), {
    status: 200,
    headers: { 'content-type': 'application/json', 'content-length': '2048' },
  });
  await assert.rejects(
    downloadCalendarPackage('https://calendar.example.invalid/calendar', {
      publicKeyPem, fetchImpl: tooLarge, maxBytes: 1024,
    }),
    { code: 'CALENDAR_PACKAGE_TOO_LARGE' },
  );
  const wrongType = async () => new Response('{}', {
    status: 200, headers: { 'content-type': 'text/plain' },
  });
  await assert.rejects(
    downloadCalendarPackage('https://calendar.example.invalid/calendar', {
      publicKeyPem, fetchImpl: wrongType,
    }),
    { code: 'INVALID_CALENDAR_CONTENT_TYPE' },
  );
});
