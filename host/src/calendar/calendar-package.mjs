import { createPublicKey, verify as verifySignature } from 'node:crypto';
import { parseJalaliDate } from './jalali-date.mjs';

const MAX_PACKAGE_BYTES = 2 * 1024 * 1024;
const EVENT_TYPES = new Set(['official_holiday', 'occasion', 'school_holiday']);

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  return '{' + Object.keys(value).sort()
    .map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
}

function exactKeys(value, expected) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...expected].sort().join(',');
}

/**
 * Validate and authenticate an annual Jalali calendar package.
 * The public key is pinned by the application distribution, never supplied by the feed.
 */
export function verifyCalendarPackage(envelope, publicKeyPem) {
  if (!exactKeys(envelope, ['payload', 'signature'])
    || typeof envelope.signature !== 'string'
    || !/^[A-Za-z0-9_-]{80,200}$/.test(envelope.signature)
    || typeof publicKeyPem !== 'string' || !publicKeyPem.includes('BEGIN PUBLIC KEY')) {
    fail('INVALID_CALENDAR_ENVELOPE');
  }
  const payload = envelope.payload;
  if (!exactKeys(payload, ['schemaVersion', 'calendar', 'year', 'revision', 'publishedAt', 'events'])
    || payload.schemaVersion !== 1 || payload.calendar !== 'jalali'
    || !Number.isInteger(payload.year) || payload.year < 1 || payload.year > 3177
    || typeof payload.revision !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(payload.revision)
    || typeof payload.publishedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(payload.publishedAt) || Number.isNaN(Date.parse(payload.publishedAt)) || new Date(payload.publishedAt).toISOString() !== payload.publishedAt
    || !Array.isArray(payload.events) || payload.events.length > 1000) {
    fail('INVALID_CALENDAR_PAYLOAD');
  }

  let signature;
  let key;
  try {
    signature = Buffer.from(envelope.signature, 'base64url');
    key = createPublicKey(publicKeyPem);
  } catch {
    fail('INVALID_CALENDAR_SIGNATURE');
  }
  if (key.asymmetricKeyType !== 'ed25519' || signature.length !== 64
    || signature.toString('base64url') !== envelope.signature
    || !verifySignature(null, Buffer.from(canonicalJson(payload), 'utf8'), key, signature)) {
    fail('CALENDAR_SIGNATURE_VERIFICATION_FAILED');
  }

  const seen = new Set();
  const events = payload.events.map((event) => {
    if (!exactKeys(event, ['date', 'title', 'type'])
      || typeof event.date !== 'string' || typeof event.title !== 'string'
      || !EVENT_TYPES.has(event.type)) fail('INVALID_CALENDAR_EVENT');
    const title = event.title.normalize('NFC').trim();
    if (title.length < 1 || title.length > 180 || /[\u0000-\u001f\u007f]/.test(title)) fail('INVALID_CALENDAR_EVENT');
    let date;
    try { date = parseJalaliDate(event.date); } catch { fail('INVALID_CALENDAR_EVENT_DATE'); }
    if (date.year !== payload.year) fail('CALENDAR_EVENT_YEAR_MISMATCH');
    const identity = event.date + '\u0000' + title;
    if (seen.has(identity)) fail('DUPLICATE_CALENDAR_EVENT');
    seen.add(identity);
    return Object.freeze({ date: event.date, title, type: event.type });
  }).sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, 'fa'));

  return Object.freeze({
    schemaVersion: payload.schemaVersion,
    calendar: payload.calendar,
    year: payload.year,
    revision: payload.revision,
    publishedAt: payload.publishedAt,
    events: Object.freeze(events),
  });
}

/** Downloads one signed package over HTTPS; redirects and oversized responses are rejected. */
export async function downloadCalendarPackage(urlValue, {
  publicKeyPem,
  fetchImpl = globalThis.fetch,
  maxBytes = MAX_PACKAGE_BYTES,
} = {}) {
  let url;
  try { url = new URL(urlValue); } catch { fail('INVALID_CALENDAR_FEED_URL'); }
  if (urlValue.length > 2048 || url.protocol !== 'https:' || url.username || url.password || url.hash
    || typeof fetchImpl !== 'function'
    || !Number.isInteger(maxBytes) || maxBytes < 1024 || maxBytes > MAX_PACKAGE_BYTES) {
    fail('INVALID_CALENDAR_FEED_URL');
  }
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'error',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(7000),
    });
  } catch {
    fail('CALENDAR_DOWNLOAD_FAILED');
  }
  if (!response?.ok) fail('CALENDAR_DOWNLOAD_FAILED');
  const contentType = response.headers?.get?.('content-type') ?? '';
  if (!/^application\/(json|[a-z0-9.+-]+\+json)(?:\s*;|$)/i.test(contentType)) {
    fail('INVALID_CALENDAR_CONTENT_TYPE');
  }
  const declaredLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) fail('CALENDAR_PACKAGE_TOO_LARGE');

  let text = '';
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          fail('CALENDAR_PACKAGE_TOO_LARGE');
        }
        chunks.push(Buffer.from(value));
      }
    } catch {
      fail('CALENDAR_DOWNLOAD_FAILED');
    } finally {
      reader.releaseLock?.();
    }
    text = Buffer.concat(chunks).toString('utf8');
  } else {
    try { text = await response.text(); } catch { fail('CALENDAR_DOWNLOAD_FAILED'); }
    if (Buffer.byteLength(text, 'utf8') > maxBytes) fail('CALENDAR_PACKAGE_TOO_LARGE');
  }

  let envelope;
  try { envelope = JSON.parse(text); } catch { fail('INVALID_CALENDAR_PACKAGE_JSON'); }
  return verifyCalendarPackage(envelope, publicKeyPem);
}
