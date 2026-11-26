'use strict';
const crypto = require('node:crypto');

const CLINIC_RECOVERY_SUPPORT_PUBLIC_KEY = crypto.createPublicKey(
  '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA6HatcNlNI8520Rw9KgbfLY2sYOBAshJ2EGJhLiwdhVw=\n-----END PUBLIC KEY-----\n'
);

function assertManagerRecoverySigningKeyMatches(privateKey, trustedPublicKey = CLINIC_RECOVERY_SUPPORT_PUBLIC_KEY) {
  if (!privateKey || privateKey.type !== 'private' || privateKey.asymmetricKeyType !== 'ed25519') {
    throw new TypeError('کلید خصوصی امضای بازیابی مدیر باید از نوع Ed25519 باشد.');
  }
  const expected = trustedPublicKey?.type === 'public'
    ? trustedPublicKey
    : crypto.createPublicKey(trustedPublicKey);
  const derived = crypto.createPublicKey(privateKey);
  if (expected.asymmetricKeyType !== 'ed25519' || derived.asymmetricKeyType !== 'ed25519') {
    throw new TypeError('کلید عمومی و خصوصی بازیابی مدیر باید از نوع Ed25519 باشند.');
  }
  const expectedDer = expected.export({ type: 'spki', format: 'der' });
  const derivedDer = derived.export({ type: 'spki', format: 'der' });
  if (expectedDer.length !== derivedDer.length || !crypto.timingSafeEqual(expectedDer, derivedDer)) {
    throw new Error('کلید خصوصی بازیابی مدیر با کلید عمومی مورداعتماد نسخه برنامه مطابقت ندارد؛ فایل مجوز ساخته نشد.');
  }
  return true;
}

module.exports = {
  CLINIC_RECOVERY_SUPPORT_PUBLIC_KEY,
  assertManagerRecoverySigningKeyMatches,
};
