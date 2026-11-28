import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  ClinicHostUnavailableError,
  commandClinicHost,
  getClinicHostStatus,
  getClinicHostSession,
  hasClinicHostPermission,
  queryClinicHost,
  type ClinicHostBridge,
  type ClinicHostSession,
} from './clinic-host-api';

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

afterEach(() => {
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else Reflect.deleteProperty(globalThis, 'window');
});

function installBridge(bridge: Partial<ClinicHostBridge>): void {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { clinicHostPoc: bridge },
  });
}

test('Host gateway fails closed when the Electron bridge is absent', async () => {
  Reflect.deleteProperty(globalThis, 'window');
  await assert.rejects(getClinicHostStatus(), ClinicHostUnavailableError);
});

test('Host session gateway returns the authoritative server permission snapshot', async () => {
  const session: ClinicHostSession = {
    sessionId: '00000000-0000-4000-8000-000000000001',
    userId: '00000000-0000-4000-8000-000000000002',
    deviceId: '00000000-0000-4000-8000-000000000003',
    username: 'reception',
    displayName: 'Reception',
    isManager: false,
    effectivePermissions: {
      mode: 'explicit',
      permissionIds: ['appointment.schedule.view', 'patient.directory.search'],
      grantSetVersion: '4',
      resourceScopeSetVersion: '2',
    },
  };
  installBridge({ session: async () => session } as unknown as Partial<ClinicHostBridge>);
  assert.deepEqual(await getClinicHostSession(), session);
});

test('Host permission visibility helper handles implicit Managers and explicit grants', () => {
  const manager: ClinicHostSession = {
    sessionId: '00000000-0000-4000-8000-000000000001',
    userId: '00000000-0000-4000-8000-000000000002',
    deviceId: '00000000-0000-4000-8000-000000000003',
    username: 'manager',
    displayName: 'Manager',
    isManager: true,
    effectivePermissions: {
      mode: 'manager',
      permissionIds: [],
      grantSetVersion: null,
      resourceScopeSetVersion: null,
    },
  };
  const employee: ClinicHostSession = {
    ...manager,
    isManager: false,
    username: 'employee',
    effectivePermissions: {
      mode: 'explicit',
      permissionIds: ['patient.directory.search'],
      grantSetVersion: '7',
      resourceScopeSetVersion: '3',
    },
  };
  assert.equal(hasClinicHostPermission(manager, 'accounting.summary.view'), true);
  assert.equal(hasClinicHostPermission(employee, 'patient.directory.search'), true);
  assert.equal(hasClinicHostPermission(employee, 'accounting.summary.view'), false);
});

test('Host gateway forwards patient directory queries without local fallback', async () => {
  let received: unknown;
  installBridge({
    query: async (
      queryId: string,
      options?: { criteria?: Record<string, unknown>; page?: { limit?: number; cursor?: string } },
    ) => {
      received = { queryId, options };
      return {
        version: 1,
        queryId,
        requestId: 'd9428888-1223-4b93-8b85-3e9e6a71caa8',
        items: [{ patientId: 'patient-1' }],
        page: { limit: 25, nextCursor: null },
      };
    },
  } as unknown as Partial<ClinicHostBridge>);

  const page = await queryClinicHost<{ patientId: string }>(
    'patient.directory.search',
    { search: '1234' },
    { limit: 25 },
  );

  assert.deepEqual(received, {
    queryId: 'patient.directory.search',
    options: { criteria: { search: '1234' }, page: { limit: 25 } },
  });
  assert.equal(page.items[0].patientId, 'patient-1');
  assert.equal(page.page.limit, 25);
});

test('Host command gateway preserves the caller idempotency key', async () => {
  let received: unknown;
  installBridge({
    command: async (
      commandId: string,
      options: { idempotencyKey: string; payload: Record<string, unknown> },
    ) => {
      received = { commandId, options };
      return { version: 1, commandId, result: { entityId: 'patient-1' } };
    },
  } as unknown as Partial<ClinicHostBridge>);

  const result = await commandClinicHost<{ entityId: string }>(
    'patient.profile.create',
    { firstName: 'Test', lastName: 'Patient' },
    'd9428888-1223-4b93-8b85-3e9e6a71caa8',
  );

  assert.deepEqual(received, {
    commandId: 'patient.profile.create',
    options: {
      payload: { firstName: 'Test', lastName: 'Patient' },
      idempotencyKey: 'd9428888-1223-4b93-8b85-3e9e6a71caa8',
    },
  });
  assert.deepEqual(result, { entityId: 'patient-1' });
});

test('Host command gateway rejects writes without a stable idempotency key', async () => {
  installBridge({ command: async () => { throw new Error('Must not be called'); } } as unknown as Partial<ClinicHostBridge>);
  await assert.rejects(
    commandClinicHost('patient.profile.create', {}, ''),
    /stable idempotency key/i,
  );
});
