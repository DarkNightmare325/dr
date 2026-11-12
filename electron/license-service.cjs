'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
// Dedicated vendor license key. Intentionally independent from the support-unlock key.
const LICENSE_PUBLIC_KEY = '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA/ZwGIAVWt0ZlycKNBMqOU67oOB53T05yurAkTUeUoZE=\n-----END PUBLIC KEY-----';

const LICENSE_VERSION = 1;
const LICENSE_PRODUCT = 'saadat-clinic-desktop';

function isFingerprint(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}
function requestIdForFingerprint(deviceFingerprint) {
  return crypto.createHash('sha256')
    .update('saadat-clinic-license-request-v1\0' + LICENSE_PRODUCT + '\0' + deviceFingerprint)
    .digest('hex');
}
function canonicalLicensePayload(payload) {
  return 'SAADAT-CLINIC-LICENSE-V1\n' + JSON.stringify({
    version: payload.version,
    product: payload.product,
    licenseId: payload.licenseId,
    deviceFingerprint: payload.deviceFingerprint,
    issuedAt: payload.issuedAt,
    customerName: payload.customerName,
  });
}
function validateLicenseRequest(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request) ||
      request.version !== LICENSE_VERSION || request.product !== LICENSE_PRODUCT ||
      !isFingerprint(request.deviceFingerprint) ||
      request.requestId !== requestIdForFingerprint(request.deviceFingerprint)) {
    throw new Error('درخواست فعال‌سازی معتبر نیست.');
  }
  return request;
}
function createLicensePayload(request, customerName = '', issuedAt = Date.now()) {
  validateLicenseRequest(request);
  const normalizedCustomer = typeof customerName === 'string' ? customerName.trim() : '';
  if (normalizedCustomer.length > 120 || !Number.isSafeInteger(issuedAt) || issuedAt < 0) {
    throw new Error('اطلاعات صدور مجوز معتبر نیست.');
  }
  return {
    version: LICENSE_VERSION,
    product: LICENSE_PRODUCT,
    licenseId: crypto.randomUUID(),
    deviceFingerprint: request.deviceFingerprint,
    issuedAt,
    customerName: normalizedCustomer,
  };
}
function signLicenseRequest(request, privateKeyInput, customerName = '', issuedAt = Date.now()) {
  const privateKey = privateKeyInput && typeof privateKeyInput === 'object' &&
    privateKeyInput.type === 'private' && typeof privateKeyInput.asymmetricKeyType === 'string'
    ? privateKeyInput
    : crypto.createPrivateKey(privateKeyInput);
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('کلید خصوصی مالک باید از نوع Ed25519 باشد.');
  }
  const payload = createLicensePayload(request, customerName, issuedAt);
  const signature = crypto.sign(null, Buffer.from(canonicalLicensePayload(payload)), privateKey).toString('base64');
  return { payload, signature };
}

class OfflineLicenseService {
  constructor({ licensePath, getDeviceFingerprint, publicKey = LICENSE_PUBLIC_KEY }) {
    if (typeof licensePath !== 'string' || !licensePath || typeof getDeviceFingerprint !== 'function') {
      throw new TypeError('مسیر فایل مجوز و تابع شناسه دستگاه الزامی است.');
    }
    this.licensePath = path.resolve(licensePath);
    this.getDeviceFingerprint = getDeviceFingerprint;
    this.publicKey = publicKey;
  }

  createRequest() {
    const deviceFingerprint = this.getDeviceFingerprint();
    if (!isFingerprint(deviceFingerprint)) throw new Error('شناسه پایدار دستگاه قابل تأیید نیست.');
    return Object.freeze({
      version: LICENSE_VERSION,
      product: LICENSE_PRODUCT,
      deviceFingerprint,
      requestId: requestIdForFingerprint(deviceFingerprint),
    });
  }

  verifyToken(token) {
    if (!token || typeof token !== 'object' || Array.isArray(token) ||
        !token.payload || typeof token.payload !== 'object' || Array.isArray(token.payload) ||
        typeof token.signature !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(token.signature)) {
      throw new Error('ساختار فایل مجوز معتبر نیست.');
    }
    const payload = token.payload;
    if (payload.version !== LICENSE_VERSION || payload.product !== LICENSE_PRODUCT ||
        typeof payload.licenseId !== 'string' || !/^[a-f0-9-]{36}$/i.test(payload.licenseId) ||
        !isFingerprint(payload.deviceFingerprint) ||
        !Number.isSafeInteger(payload.issuedAt) || payload.issuedAt < 0 ||
        typeof payload.customerName !== 'string' || payload.customerName.length > 120) {
      throw new Error('اطلاعات فایل مجوز معتبر نیست.');
    }
    if (payload.deviceFingerprint !== this.getDeviceFingerprint()) {
      throw new Error('این مجوز برای دستگاه دیگری صادر شده است.');
    }
    const signature = Buffer.from(token.signature, 'base64');
    if (signature.length !== 64) throw new Error('امضای مجوز معتبر نیست.');
    const publicKey = this.publicKey && typeof this.publicKey === 'object' &&
      this.publicKey.type === 'public' && typeof this.publicKey.asymmetricKeyType === 'string'
      ? this.publicKey
      : crypto.createPublicKey(this.publicKey);
    if (publicKey.asymmetricKeyType !== 'ed25519' ||
        !crypto.verify(null, Buffer.from(canonicalLicensePayload(payload)), publicKey, signature)) {
      throw new Error('امضای مالک نرم‌افزار معتبر نیست.');
    }
    return payload;
  }

  getStatus() {
    let request;
    try { request = this.createRequest(); }
    catch (error) {
      return { licensed: false, request: null, message: error instanceof Error ? error.message : 'شناسه دستگاه در دسترس نیست.' };
    }
    if (!fs.existsSync(this.licensePath)) {
      return { licensed: false, request, message: 'برای فعال‌سازی، کد درخواست را برای مالک نرم‌افزار ارسال کنید.' };
    }
    try {
      const token = JSON.parse(fs.readFileSync(this.licensePath, 'utf8'));
      const payload = this.verifyToken(token);
      return { licensed: true, licenseId: payload.licenseId, customerName: payload.customerName || null, request: null, message: null };
    } catch {
      return { licensed: false, request, message: 'مجوز معتبر برای این دستگاه پیدا نشد؛ درخواست فعال‌سازی جدید ارسال کنید.' };
    }
  }

  activate(token) {
    const payload = this.verifyToken(token);
    fs.mkdirSync(path.dirname(this.licensePath), { recursive: true });
    const temporary = this.licensePath + '.tmp-' + process.pid + '-' + crypto.randomUUID();
    const descriptor = fs.openSync(temporary, 'wx', 0o600);
    try {
      fs.writeFileSync(descriptor, JSON.stringify(token, null, 2) + '\n', 'utf8');
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
    try {
      fs.renameSync(temporary, this.licensePath);
    } catch (error) {
      try {
        if (fs.existsSync(this.licensePath)) fs.unlinkSync(this.licensePath);
        fs.renameSync(temporary, this.licensePath);
      } catch (writeError) {
        try { fs.rmSync(temporary, { force: true }); } catch {}
        throw writeError;
      }
    }
    return { licensed: true, licenseId: payload.licenseId, customerName: payload.customerName || null };
  }
}

module.exports = {
  OfflineLicenseService,
  canonicalLicensePayload,
  createLicensePayload,
  signLicenseRequest,
  validateLicenseRequest,
  LICENSE_VERSION,
  LICENSE_PRODUCT,
  LICENSE_PUBLIC_KEY,
};
