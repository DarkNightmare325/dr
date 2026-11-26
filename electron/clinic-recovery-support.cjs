'use strict';
const crypto = require('node:crypto');
const SUPPORT_RECOVERY_VERSION = 1;
const SUPPORT_RECOVERY_PURPOSE = 'clinic-manager-password-recovery';
const DEFAULT_CHALLENGE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CHALLENGE_TTL_MS = 72 * 60 * 60 * 1000;
const MAX_TOKEN_TTL_MS = 30 * 60 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/i;
const CHALLENGE_ID = /^[a-f0-9]{64}$/;
function timestamp(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(label + ' معتبر نیست.');
  return value;
}
function validateSupportRecoveryRequest(request, now = Date.now()) {
  if (!request || typeof request !== 'object' || Array.isArray(request) ||
      request.version !== SUPPORT_RECOVERY_VERSION || request.purpose !== SUPPORT_RECOVERY_PURPOSE ||
      typeof request.challengeId !== 'string' || !CHALLENGE_ID.test(request.challengeId) ||
      typeof request.clinicId !== 'string' || !UUID.test(request.clinicId) ||
      !Number.isSafeInteger(request.envelopeRevision) || request.envelopeRevision < 1 ||
      typeof request.deviceFingerprint !== 'string' || !HASH.test(request.deviceFingerprint)) {
    throw new Error('درخواست بازیابی پشتیبانی معتبر نیست.');
  }
  const createdAt = timestamp(request.createdAt, 'زمان ایجاد درخواست');
  const expiresAt = timestamp(request.expiresAt, 'زمان انقضای درخواست');
  if (expiresAt <= createdAt || expiresAt - createdAt > MAX_CHALLENGE_TTL_MS ||
      createdAt > now + CLOCK_SKEW_MS || expiresAt <= now) {
    throw new Error('درخواست بازیابی پشتیبانی منقضی شده یا بازه زمانی معتبری ندارد.');
  }
  return request;
}
function createSupportRecoveryRequest({
  clinicId, envelopeRevision, deviceFingerprint, now = Date.now(), ttlMs = DEFAULT_CHALLENGE_TTL_MS,
} = {}) {
  if (typeof clinicId !== 'string' || !UUID.test(clinicId) ||
      !Number.isSafeInteger(envelopeRevision) || envelopeRevision < 1 ||
      typeof deviceFingerprint !== 'string' || !HASH.test(deviceFingerprint) ||
      !Number.isSafeInteger(now) || now < 0 ||
      !Number.isSafeInteger(ttlMs) || ttlMs < 60 * 1000 || ttlMs > MAX_CHALLENGE_TTL_MS) {
    throw new TypeError('پارامترهای درخواست بازیابی پشتیبانی معتبر نیستند.');
  }
  return validateSupportRecoveryRequest({
    version: SUPPORT_RECOVERY_VERSION, purpose: SUPPORT_RECOVERY_PURPOSE,
    challengeId: crypto.randomBytes(32).toString('hex'),
    clinicId, envelopeRevision, deviceFingerprint, createdAt: now, expiresAt: now + ttlMs,
  }, now);
}
function getSupportRecoveryChallengeId(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request) ||
      request.version !== SUPPORT_RECOVERY_VERSION || request.purpose !== SUPPORT_RECOVERY_PURPOSE ||
      typeof request.challengeId !== 'string' || !CHALLENGE_ID.test(request.challengeId)) {
    throw new Error('شناسه درخواست بازیابی پشتیبانی برای ابطال معتبر نیست.');
  }
  return request.challengeId;
}
async function revokePendingSupportRecoveryRequest(request, {
  readConsumedChallenges, consumeChallenge, removePendingRequest,
} = {}) {
  const challengeId = getSupportRecoveryChallengeId(request);
  if (typeof readConsumedChallenges !== 'function' ||
      typeof consumeChallenge !== 'function' ||
      typeof removePendingRequest !== 'function') {
    throw new TypeError('عملیات ابطال درخواست بازیابی پشتیبانی کامل نیست.');
  }
  const consumed = await readConsumedChallenges();
  if (!Array.isArray(consumed) ||
      consumed.some(id => typeof id !== 'string' || !CHALLENGE_ID.test(id))) {
    throw new Error('فهرست مجوزهای مصرف‌شده برای ابطال درخواست معتبر نیست.');
  }
  // Idempotent after a crash between persisting the consumed ID and deleting the pending file.
  if (!consumed.includes(challengeId)) await consumeChallenge(challengeId);
  await removePendingRequest();
  return challengeId;
}
function canonicalSupportRecoveryPayload(payload) {
  return JSON.stringify({
    version: payload.version, purpose: payload.purpose, challengeId: payload.challengeId,
    clinicId: payload.clinicId, envelopeRevision: payload.envelopeRevision,
    deviceFingerprint: payload.deviceFingerprint, issuedAt: payload.issuedAt, expiresAt: payload.expiresAt,
  });
}
function verifySupportRecoveryToken({ token, request, publicKey, now = Date.now() } = {}) {
  const challenge = validateSupportRecoveryRequest(request, now);
  if (!token || typeof token !== 'object' || Array.isArray(token) ||
      !token.payload || typeof token.payload !== 'object' || Array.isArray(token.payload) ||
      typeof token.signature !== 'string' ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(token.signature)) {
    throw new Error('مجوز یک‌بارمصرف پشتیبانی معتبر نیست.');
  }
  const payload = token.payload;
  const issuedAt = timestamp(payload.issuedAt, 'زمان صدور مجوز');
  const expiresAt = timestamp(payload.expiresAt, 'زمان انقضای مجوز');
  if (payload.version !== SUPPORT_RECOVERY_VERSION || payload.purpose !== SUPPORT_RECOVERY_PURPOSE ||
      payload.challengeId !== challenge.challengeId || payload.clinicId !== challenge.clinicId ||
      payload.envelopeRevision !== challenge.envelopeRevision ||
      payload.deviceFingerprint !== challenge.deviceFingerprint ||
      issuedAt < challenge.createdAt - CLOCK_SKEW_MS || issuedAt > now + CLOCK_SKEW_MS ||
      expiresAt <= now || expiresAt > challenge.expiresAt ||
      expiresAt <= issuedAt || expiresAt - issuedAt > MAX_TOKEN_TTL_MS) {
    throw new Error('این مجوز برای درخواست، مطب یا دستگاه فعلی صادر نشده یا زمان اعتبار آن پایان یافته است.');
  }
  const signature = Buffer.from(token.signature, 'base64');
  if (signature.toString('base64') !== token.signature) throw new Error('امضای مجوز یک‌بارمصرف معتبر نیست.');
  try {
    if (!crypto.verify(null, Buffer.from(canonicalSupportRecoveryPayload(payload), 'utf8'), publicKey, signature)) throw new Error('bad-signature');
  } catch {
    throw new Error('امضای مجوز یک‌بارمصرف پشتیبانی معتبر نیست.');
  }
  return Object.freeze({
    challengeId: challenge.challengeId, clinicId: challenge.clinicId,
    envelopeRevision: challenge.envelopeRevision, deviceFingerprint: challenge.deviceFingerprint,
  });
}
module.exports = {
  SUPPORT_RECOVERY_VERSION, SUPPORT_RECOVERY_PURPOSE, DEFAULT_CHALLENGE_TTL_MS, MAX_TOKEN_TTL_MS,
  createSupportRecoveryRequest, validateSupportRecoveryRequest, getSupportRecoveryChallengeId,
  revokePendingSupportRecoveryRequest, canonicalSupportRecoveryPayload, verifySupportRecoveryToken,
};
