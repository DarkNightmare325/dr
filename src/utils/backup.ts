/**
 * Versioned and backward-compatible validation for clinic backup files.
 * A backup is data, never executable code; validate its complete shape before applying it.
 */

export interface ClinicBackupData {
  currencyUnit?: 'IRR';
  clinicIdentity?: unknown;
  identity?: unknown;
  users?: unknown[];
  patients: unknown[];
  appointments: unknown[];
  treatments: unknown[];
  payments: unknown[];
  installmentPlans: unknown[];
  insurers: unknown[];
  tariffs: unknown[];
  claims: unknown[];
  expenses: unknown[];
  staffList: unknown[];
  shifts: unknown[];
  doctorCommissionPayments?: unknown[];
  doctorPayrollPayments?: unknown[];
  insuranceReceipts?: unknown[];
  inventory: unknown[];
  inventoryTransactions: unknown[];
  configurableOptions: unknown[];
  featureFlags: unknown[];
  auditLogs: unknown[];
  workDay: {
    dateJalali: string;
    isOpen: boolean;
    openedAtJalali: string;
    [key: string]: unknown;
  };
}

const MAX_BACKUP_TEXT_LENGTH = 90 * 1024 * 1024;

const REQUIRED_ARRAYS = [
  'patients', 'appointments', 'treatments', 'payments', 'installmentPlans',
  'insurers', 'tariffs', 'claims', 'expenses', 'staffList', 'shifts',
  'inventory', 'inventoryTransactions', 'configurableOptions', 'featureFlags',
  'auditLogs',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function parseClinicBackup(raw: string): ClinicBackupData | null {
  const normalizedRaw = typeof raw === 'string' && raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  if (!normalizedRaw || new TextEncoder().encode(normalizedRaw).byteLength > MAX_BACKUP_TEXT_LENGTH) return null;

  try {
    const root: unknown = JSON.parse(normalizedRaw);
    if (!isRecord(root)) return null;

    let data: unknown = root;
    if ('schemaVersion' in root || 'application' in root || 'data' in root) {
      if (root.schemaVersion !== 2 || root.application !== 'saadat-clinic-desktop' || !isRecord(root.data)) {
        return null;
      }
      data = root.data;
    }

    if (!isRecord(data)) return null;
    if (!REQUIRED_ARRAYS.every((key) =>
      Array.isArray(data[key]) && (data[key] as unknown[]).every(isRecord)
    )) return null;
    if (
      !isRecord(data.workDay) ||
      typeof data.workDay.dateJalali !== 'string' ||
      typeof data.workDay.isOpen !== 'boolean' ||
      typeof data.workDay.openedAtJalali !== 'string'
    ) return null;
    if (data.currencyUnit !== 'IRR') return null;

    const identity = data.clinicIdentity ?? data.identity;
    if (identity !== undefined && !isRecord(identity)) return null;
    if (data.users !== undefined && (!Array.isArray(data.users) || !data.users.every(isRecord))) return null;
    if (data.doctorCommissionPayments !== undefined && (!Array.isArray(data.doctorCommissionPayments) || !data.doctorCommissionPayments.every(isRecord))) return null;
    if (data.doctorPayrollPayments !== undefined && (!Array.isArray(data.doctorPayrollPayments) || !data.doctorPayrollPayments.every(isRecord))) return null;
    if (data.insuranceReceipts !== undefined && (!Array.isArray(data.insuranceReceipts) || !data.insuranceReceipts.every(isRecord))) return null;

    return data as unknown as ClinicBackupData;
  } catch {
    return null;
  }
}


const BACKUP_ENCRYPTION_ITERATIONS = 600_000;

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function decodeBase64(value: string): Uint8Array {
  if (!value || value.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error('Invalid base64');
  }
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

async function deriveBackupKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: asArrayBuffer(salt), iterations: BACKUP_ENCRYPTION_ITERATIONS, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/** Encrypts a portable backup with a user-held password (AES-256-GCM + PBKDF2). */
export async function encryptClinicBackup(backupJson: string, password: string): Promise<string> {
  if (!password || password.length < 12 || password.length > 128) {
    throw new Error('رمز پشتیبان باید بین ۱۲ تا ۱۲۸ نویسه باشد.');
  }
  if (!backupJson || new TextEncoder().encode(backupJson).byteLength > MAX_BACKUP_TEXT_LENGTH) {
    throw new Error('حجم فایل پشتیبان معتبر نیست.');
  }
  let parsedBackup = parseClinicBackup(backupJson);
  if (!parsedBackup) {
    // Distinguish a structurally valid legacy backup with no unit marker from
    // malformed input. The temporary marker is applied only to a parsed copy;
    // the original backup bytes and all monetary values remain untouched.
    let isStructurallyValidLegacyBackup = false;
    try {
      const root: unknown = JSON.parse(backupJson);
      if (isRecord(root)) {
        const isEnvelope = 'schemaVersion' in root || 'application' in root || 'data' in root;
        const candidate = isEnvelope && isRecord(root.data)
          ? { ...root, data: { ...root.data, currencyUnit: 'IRR' } }
          : { ...root, currencyUnit: 'IRR' };
        isStructurallyValidLegacyBackup = parseClinicBackup(JSON.stringify(candidate)) !== null;
      }
    } catch {
      // Keep malformed JSON on the generic structure-error path.
    }
    if (isStructurallyValidLegacyBackup) {
      throw new Error('فقط می‌توان از اطلاعاتی که واحد پول آن‌ها صریحاً ریال است نسخه جدید گرفت.');
    }
    throw new Error('ساختار فایل پشتیبان معتبر نیست.');
  }
  if (parsedBackup.currencyUnit !== 'IRR') {
    throw new Error('فقط می‌توان از اطلاعاتی که واحد پول آن‌ها صریحاً ریال است نسخه جدید گرفت.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupKey(password, salt);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: asArrayBuffer(iv) },
    key,
    asArrayBuffer(new TextEncoder().encode(backupJson))
  );
  return JSON.stringify({
    schemaVersion: 3,
    application: 'saadat-clinic-desktop',
    encryption: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA-256',
    iterations: BACKUP_ENCRYPTION_ITERATIONS,
    salt: encodeBase64(salt),
    iv: encodeBase64(iv),
    ciphertext: encodeBase64(new Uint8Array(encrypted)),
  });
}

/** Decrypts portable backups; accepts validated v2 plaintext files for legacy recovery. */
export async function decryptClinicBackup(raw: string, password?: string): Promise<string | null> {
  const normalizedRaw = typeof raw === 'string' && raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  if (!normalizedRaw || new TextEncoder().encode(normalizedRaw).byteLength > 140 * 1024 * 1024) return null;
  try {
    const root: unknown = JSON.parse(normalizedRaw);
    if (!isRecord(root)) return null;

    if (root.schemaVersion !== 3) {
      return parseClinicBackup(normalizedRaw) ? normalizedRaw : null;
    }
    if (
      root.application !== 'saadat-clinic-desktop' ||
      root.encryption !== 'AES-256-GCM' ||
      root.kdf !== 'PBKDF2-SHA-256' ||
      root.iterations !== BACKUP_ENCRYPTION_ITERATIONS ||
      typeof root.salt !== 'string' ||
      typeof root.iv !== 'string' ||
      typeof root.ciphertext !== 'string' ||
      typeof password !== 'string' || password.length < 12 || password.length > 128
    ) return null;

    if (root.salt.length > 24 || root.iv.length > 16 || root.ciphertext.length > Math.ceil((MAX_BACKUP_TEXT_LENGTH + 32) / 3) * 4) return null;
    const salt = decodeBase64(root.salt);
    const iv = decodeBase64(root.iv);
    const ciphertext = decodeBase64(root.ciphertext);
    if (salt.length !== 16 || iv.length !== 12 || ciphertext.length > MAX_BACKUP_TEXT_LENGTH + 32) return null;

    const key = await deriveBackupKey(password, salt);
    const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: asArrayBuffer(iv) }, key, asArrayBuffer(ciphertext));
    const plaintext = new TextDecoder().decode(decrypted);
    return parseClinicBackup(plaintext) ? plaintext : null;
  } catch {
    return null;
  }
}
