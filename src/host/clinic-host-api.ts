export interface ClinicHostStatus {
  enabled: boolean;
  configured: boolean;
  authenticated: boolean;
}

export type ClinicHostEffectivePermissions =
  | {
      mode: 'manager';
      permissionIds: [];
      grantSetVersion: null;
      resourceScopeSetVersion: null;
    }
  | {
      mode: 'explicit';
      permissionIds: string[];
      grantSetVersion: string;
      resourceScopeSetVersion: string;
    };

export interface ClinicHostSession {
  sessionId: string;
  userId: string;
  deviceId: string;
  username: string;
  displayName: string;
  isManager: boolean;
  effectivePermissions: ClinicHostEffectivePermissions;
}

export interface ClinicHostQueryPage<T> {
  items: T[];
  page: {
    limit: number;
    nextCursor: string | null;
  };
  requestId: string;
  queryId: string;
  version: 1;
  meta?: Record<string, unknown>;
}

export interface ClinicHostCommandResult<T> {
  commandId: string;
  result: T;
  version: 1;
}

export interface ClinicHostBridge {
  status(): Promise<ClinicHostStatus>;
  login(credentials: { username: string; password: string }): Promise<ClinicHostSession>;
  session(): Promise<ClinicHostSession | null>;
  logout(): Promise<boolean>;
  query<T = unknown>(
    queryId: string,
    options?: { criteria?: Record<string, unknown>; page?: { limit?: number; cursor?: string } },
  ): Promise<ClinicHostQueryPage<T>>;
  command<T = unknown>(
    commandId: string,
    options: { idempotencyKey: string; payload: Record<string, unknown> },
  ): Promise<ClinicHostCommandResult<T>>;
}

declare global {
  interface Window {
    clinicHostPoc?: ClinicHostBridge;
  }
}

export class ClinicHostUnavailableError extends Error {
  readonly code = 'HOST_BRIDGE_UNAVAILABLE';

  constructor() {
    super('ارتباط امن با سرویس مرکزی مطب در دسترس نیست.');
    this.name = 'ClinicHostUnavailableError';
  }
}

function getBridge(): ClinicHostBridge {
  if (typeof window === 'undefined' || !window.clinicHostPoc) {
    throw new ClinicHostUnavailableError();
  }
  return window.clinicHostPoc;
}

/**
 * This gateway deliberately has no SQLite/localStorage fallback.
 * Once a workflow is moved to Host, a Host failure must remain visible.
 */
export async function getClinicHostStatus(): Promise<ClinicHostStatus> {
  return getBridge().status();
}

export async function loginToClinicHost(
  credentials: { username: string; password: string },
): Promise<ClinicHostSession> {
  return getBridge().login(credentials);
}

export async function getClinicHostSession(): Promise<ClinicHostSession | null> {
  return getBridge().session();
}

/**
 * UI-only visibility helper. Host queries and commands independently enforce
 * grants and resource scopes; this helper is never an authorization boundary.
 */
export function hasClinicHostPermission(
  session: ClinicHostSession,
  permissionId: string,
): boolean {
  return session.isManager
    || (session.effectivePermissions.mode === 'explicit'
      && session.effectivePermissions.permissionIds.includes(permissionId));
}

export async function logoutFromClinicHost(): Promise<boolean> {
  return getBridge().logout();
}

export async function queryClinicHost<T>(
  queryId: string,
  criteria: Record<string, unknown> = {},
  page: { limit?: number; cursor?: string } = {},
): Promise<ClinicHostQueryPage<T>> {
  return getBridge().query<T>(queryId, { criteria, page });
}

/**
 * Callers must retain and reuse the same key when retrying an uncertain write.
 * Generating a fresh key for a retry could create a duplicate business action.
 */
export async function commandClinicHost<T>(
  commandId: string,
  payload: Record<string, unknown>,
  idempotencyKey: string,
): Promise<T> {
  if (!idempotencyKey) throw new TypeError('A stable idempotency key is required.');
  const response = await getBridge().command<T>(commandId, { payload, idempotencyKey });
  return response.result;
}

export function createClinicHostIdempotencyKey(): string {
  return crypto.randomUUID();
}

export interface HostPatientDirectoryItem {
  patientId: string;
  fileNumber: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  mobile: string | null;
  registrationDateJalali: string;
  isActive: boolean;
}

export interface HostPatientCreateInput {
  firstName: string;
  lastName: string;
  nationalId: string;
  fatherName?: string | null;
  birthDateJalali?: string | null;
  gender?: string;
  phone?: string | null;
  mobile?: string;
  address?: string | null;
  organizationName?: string | null;
  job?: string | null;
  education?: string | null;
  maritalStatus?: string | null;
  acquaintance?: string | null;
  referrer?: string | null;
  primaryDoctorId?: string | null;
  imagingHandedToReception?: boolean;
  notes?: string | null;
}

export interface HostPatientCreateResult {
  entityId: string;
  fileNumber: string;
  registrationDateJalali: string;
  firstName: string;
  lastName: string;
}

export async function searchClinicHostPatients(
  search = '',
  options: { includeArchived?: boolean; limit?: number; cursor?: string } = {},
): Promise<ClinicHostQueryPage<HostPatientDirectoryItem>> {
  return queryClinicHost<HostPatientDirectoryItem>(
    'patient.directory.search',
    { search, includeArchived: options.includeArchived === true },
    { limit: options.limit ?? 50, ...(options.cursor ? { cursor: options.cursor } : {}) },
  );
}

export async function createClinicHostPatient(
  input: HostPatientCreateInput,
  idempotencyKey: string,
): Promise<HostPatientCreateResult> {
  return commandClinicHost<HostPatientCreateResult>(
    'patient.profile.create',
    input as unknown as Record<string, unknown>,
    idempotencyKey,
  );
}

export async function editClinicHostPatient(
  patientId: string,
  changes: Partial<HostPatientCreateInput>,
  idempotencyKey: string,
): Promise<{ entityId: string; fileNumber: string; firstName: string; lastName: string; nationalId: string }> {
  return commandClinicHost(
    'patient.profile.edit',
    { patientId, ...changes } as unknown as Record<string, unknown>,
    idempotencyKey,
  );
}
