import { createHash, X509Certificate } from 'node:crypto';
import { Agent } from 'node:https';
import { checkServerIdentity } from 'node:tls';
import { isIP } from 'node:net';

const BUNDLE_KEYS = ['certificatePem', 'certificateSha256', 'serverName', 'spkiPin', 'version'];
const SHA256_HEX = /^[a-f0-9]{64}$/;
const SHA256_PIN = /^sha256\/[A-Za-z0-9+/]{43}=$/;

function hashHex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function spkiPin(certificate) {
  const der = certificate.publicKey.export({ type: 'spki', format: 'der' });
  return `sha256/${createHash('sha256').update(der).digest('base64')}`;
}

function parseCertificate(certificatePem) {
  if (typeof certificatePem !== 'string' || certificatePem.length < 256 || certificatePem.length > 64 * 1024) {
    throw new TypeError('Host certificate PEM is missing or outside the allowed size.');
  }
  try {
    return new X509Certificate(certificatePem);
  } catch {
    throw new Error('Host certificate PEM is invalid.');
  }
}

function normalizeServerName(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 253
    || value !== value.trim()) {
    throw new TypeError('Host server name must be a DNS name or IP address without a port.');
  }
  const normalized = value.toLowerCase();
  if (isIP(normalized) !== 0) return normalized;
  if (/[\\s/:\\\\]/.test(normalized)
    || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/.test(normalized)) {
    throw new TypeError('Host server name must be a DNS name or IP address without a port.');
  }
  return normalized;
}

function assertCertificateTime(certificate, now = new Date()) {
  const instant = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(instant)) throw new TypeError('A valid clock value is required.');
  const validFrom = Date.parse(certificate.validFrom);
  const validTo = Date.parse(certificate.validTo);
  if (!Number.isFinite(validFrom) || !Number.isFinite(validTo) || instant < validFrom || instant > validTo) {
    throw new Error('Host certificate is not currently valid.');
  }
}

function assertCertificateName(certificate, serverName) {
  const match = isIP(serverName) ? certificate.checkIP(serverName) : certificate.checkHost(serverName);
  if (!match) throw new Error('Host certificate does not cover the configured server name.');
}

export function createHostTrustBundle({ certificatePem, serverName, now = new Date() } = {}) {
  const name = normalizeServerName(serverName);
  const certificate = parseCertificate(certificatePem);
  if (typeof certificate.subjectAltName !== 'string' || certificate.subjectAltName.length === 0) {
    throw new Error('Host certificate must include Subject Alternative Names.');
  }
  assertCertificateTime(certificate, now);
  assertCertificateName(certificate, name);
  return Object.freeze({
    version: 1,
    serverName: name,
    certificatePem,
    certificateSha256: hashHex(certificate.raw),
    spkiPin: spkiPin(certificate),
  });
}

export function validateHostTrustBundle(bundle, { expectedServerName, now = new Date() } = {}) {
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)
    || Object.keys(bundle).sort().join(',') !== BUNDLE_KEYS.join(',')
    || bundle.version !== 1
    || typeof bundle.certificateSha256 !== 'string' || !SHA256_HEX.test(bundle.certificateSha256)
    || typeof bundle.spkiPin !== 'string' || !SHA256_PIN.test(bundle.spkiPin)) {
    throw new Error('Host trust bundle has an unsupported or malformed structure.');
  }
  const serverName = normalizeServerName(bundle.serverName);
  if (expectedServerName !== undefined && serverName !== normalizeServerName(expectedServerName)) {
    throw new Error('Host trust bundle is for a different server name.');
  }
  const certificate = parseCertificate(bundle.certificatePem);
  if (typeof certificate.subjectAltName !== 'string' || certificate.subjectAltName.length === 0) {
    throw new Error('Host certificate must include Subject Alternative Names.');
  }
  assertCertificateTime(certificate, now);
  assertCertificateName(certificate, serverName);
  if (hashHex(certificate.raw) !== bundle.certificateSha256 || spkiPin(certificate) !== bundle.spkiPin) {
    throw new Error('Host trust bundle fingerprint or public-key pin does not match its certificate.');
  }
  return Object.freeze({ serverName, certificate });
}

export function createPinnedHttpsAgent(bundle, { expectedServerName = bundle?.serverName } = {}) {
  const { serverName, certificate } = validateHostTrustBundle(bundle, { expectedServerName });
  return new Agent({
    keepAlive: true,
    maxSockets: 20,
    minVersion: 'TLSv1.2',
    maxVersion: 'TLSv1.3',
    rejectUnauthorized: true,
    ca: bundle.certificatePem,
    checkServerIdentity(host, peerCertificate) {
      if (normalizeServerName(host) !== serverName) {
        return new Error('TLS peer name differs from the pinned Host name.');
      }
      const hostnameError = checkServerIdentity(host, peerCertificate);
      if (hostnameError) return hostnameError;
      try {
        const peer = new X509Certificate(peerCertificate.raw);
        if (hashHex(peer.raw) !== bundle.certificateSha256) {
          return new Error('Pinned Host certificate fingerprint mismatch.');
        }
        if (spkiPin(peer) !== bundle.spkiPin) {
          return new Error('Pinned Host public-key pin mismatch.');
        }
      } catch {
        return new Error('TLS peer certificate could not be validated against the Host pin.');
      }
      return undefined;
    },
  });
}
