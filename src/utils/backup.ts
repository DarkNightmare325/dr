/**
 * Versioned and backward-compatible validation for clinic backup files.
 * A backup is data, never executable code; validate its complete shape before applying it.
 */

export interface ClinicBackupData {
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
  if (!raw || raw.length > 100 * 1024 * 1024) return null;

  try {
    const root: unknown = JSON.parse(raw);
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

    const identity = data.clinicIdentity ?? data.identity;
    if (identity !== undefined && !isRecord(identity)) return null;
    if (data.users !== undefined && (!Array.isArray(data.users) || !data.users.every(isRecord))) return null;

    return data as unknown as ClinicBackupData;
  } catch {
    return null;
  }
}
