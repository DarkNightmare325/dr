import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  CommandAuthorizationError,
  executeAuthorizedCommand,
} from '../src/security/command-authorization.mjs';

const USER_ID = '00000000-0000-4000-8000-000000000001';
const DEVICE_ID = '00000000-0000-4000-8000-000000000002';
const SESSION_ID = '00000000-0000-4000-8000-000000000003';
const KEY = '00000000-0000-4000-8000-000000000004';
const ENTITY_ID = '00000000-0000-4000-8000-000000000010';
const COMMAND = 'patient.profile.create';
const TOKEN = 'A'.repeat(43);
const BODY = Buffer.from('{"firstName":"Test","lastName":"Patient"}', 'utf8');

function mockPool({ manager = true, grant = true, known = true, assignable = true, previous = null } = {}) {
  const statements = [];
  let released = false;
  let committed = false;
  let rolledBack = false;
  let connectCalls = 0;
  const client = {
    async query(sql, values = []) {
      const q = String(sql).replace(/\s+/g, ' ').trim();
      statements.push({ sql: q, values });
      if (q === 'BEGIN') return { rowCount: null, rows: [] };
      if (q.includes("set_config('statement_timeout'")) return { rowCount: 1, rows: [{ set_config: values[0] }] };
      if (q === 'COMMIT') { committed = true; return { rowCount: null, rows: [] }; }
      if (q === 'ROLLBACK') { rolledBack = true; return { rowCount: null, rows: [] }; }
      if (q.includes('SELECT session_id, user_id FROM dr.user_sessions')) {
        return { rowCount: 1, rows: [{ session_id: SESSION_ID, user_id: USER_ID }] };
      }
      if (q.includes('FROM dr.users WHERE user_id = $1 AND is_active = TRUE FOR UPDATE')) {
        return { rowCount: 1, rows: [{
          user_id: USER_ID, username: 'owner', display_name: 'Clinic Owner',
          is_manager: manager, auth_version: 1,
        }] };
      }
      if (q.includes("FROM dr.devices WHERE device_id = $1 AND status = 'active' FOR UPDATE")) {
        return { rowCount: 1, rows: [{ device_id: DEVICE_ID }] };
      }
      if (q.includes('FROM dr.user_sessions WHERE session_id = $1 AND access_token_hash')) {
        return { rowCount: 1, rows: [{
          session_id: SESSION_ID, user_id: USER_ID, device_id: DEVICE_ID, auth_version_snapshot: 1,
        }] };
      }
      if (q.includes('FROM dr.permission_catalogue WHERE permission_id = $1')) {
        return { rowCount: known ? 1 : 0, rows: known ? [{ assignable }] : [] };
      }
      if (q.includes('FROM dr.user_permission_grants WHERE user_id = $1')) {
        return { rowCount: grant ? 1 : 0, rows: grant ? [{ '?column?': 1 }] : [] };
      }
      if (q.includes('pg_advisory_xact_lock')) return { rowCount: 1, rows: [] };
      if (q.includes('FROM dr.idempotency_records')) {
        return { rowCount: previous ? 1 : 0, rows: previous ? [previous] : [] };
      }
      if (q.includes('INSERT INTO dr.audit_events') || q.includes('INSERT INTO dr.idempotency_records')) {
        return { rowCount: 1, rows: [] };
      }
      if (q.startsWith('UPDATE dr.user_sessions') || q.startsWith('UPDATE dr.devices')) {
        return { rowCount: 1, rows: [] };
      }
      throw new Error('Unexpected SQL: ' + q);
    },
    release() { released = true; },
  };
  return {
    pool: { async connect() { connectCalls += 1; return client; } },
    statements,
    get released() { return released; },
    get connectCalls() { return connectCalls; },
    get committed() { return committed; },
    get rolledBack() { return rolledBack; },
  };
}

function input(overrides = {}) {
  return {
    accessToken: TOKEN, deviceId: DEVICE_ID, commandId: COMMAND, permissionId: COMMAND,
    idempotencyKey: KEY, requestBodyBytes: BODY, entityType: 'patient',
    resource: { kind: 'clinic' }, assertScope: async () => true,
    operation: async ({ actor }) => ({
      entityId: ENTITY_ID, fileNumber: '1', actorUserId: actor.userId,
    }),
    ...overrides,
  };
}

test('command applies a bounded PostgreSQL statement timeout inside its transaction', async () => {
  const mock = mockPool({ manager: true, grant: false });
  await executeAuthorizedCommand(mock.pool, input({ maxExecutionMs: 750 }));
  const timeoutIndex = mock.statements.findIndex((entry) => entry.sql.includes("set_config('statement_timeout'"));
  const userReadIndex = mock.statements.findIndex((entry) => entry.sql.includes('FROM dr.users WHERE user_id'));
  assert.ok(timeoutIndex > mock.statements.findIndex((entry) => entry.sql === 'BEGIN'));
  assert.ok(timeoutIndex < userReadIndex);
  assert.deepEqual(mock.statements[timeoutIndex].values, ['750ms']);
});

test('invalid command timeout is rejected before acquiring a database connection', async () => {
  for (const value of [99, 10_001, 1.5, Number.NaN]) {
    const mock = mockPool();
    await assert.rejects(
      executeAuthorizedCommand(mock.pool, input({ maxExecutionMs: value })),
      (error) => error instanceof CommandAuthorizationError && error.code === 'INVALID_COMMAND_TIMEOUT',
    );
    assert.equal(mock.connectCalls, 0);
  }
});

test('Manager command commits operation, audit and idempotency in one transaction', async () => {
  const mock = mockPool({ manager: true, grant: false });
  const result = await executeAuthorizedCommand(mock.pool, input());
  assert.equal(result.fileNumber, '1');
  assert.equal(result.actorUserId, USER_ID);
  assert.equal(mock.committed, true);
  assert.equal(mock.rolledBack, false);
  assert.equal(mock.released, true);
  assert.ok(mock.statements.some((entry) => entry.sql.includes('INSERT INTO dr.audit_events')));
  assert.ok(mock.statements.some((entry) => entry.sql.includes('INSERT INTO dr.idempotency_records')));
});

test('ordinary command holds its shared permission-set lock before checking the exact grant', async () => {
  const mock = mockPool({ manager: false, grant: true });
  let operationReached = false;
  await executeAuthorizedCommand(mock.pool, input({
    operation: async () => {
      operationReached = true;
      const lockQuery = mock.statements.find((entry) =>
        entry.sql.includes('pg_advisory_xact_lock_shared(hashtextextended'));
      const grantQuery = mock.statements.find((entry) =>
        entry.sql.includes('FROM dr.user_permission_grants WHERE user_id = $1'));
      assert.ok(lockQuery, 'the shared permission-set lock must be held');
      assert.ok(grantQuery, 'the exact permission grant must be checked');
      assert.ok(mock.statements.indexOf(lockQuery) < mock.statements.indexOf(grantQuery));
      assert.equal(grantQuery.sql.endsWith('FOR SHARE'), true);
      return { entityId: ENTITY_ID, fileNumber: '1' };
    },
  }));
  assert.equal(operationReached, true);
  assert.equal(mock.committed, true);
  assert.equal(mock.rolledBack, false);
});

test('ordinary account without grant is denied before its handler runs', async () => {
  const mock = mockPool({ manager: false, grant: false });
  let called = false;
  await assert.rejects(
    executeAuthorizedCommand(mock.pool, input({ operation: async () => { called = true; return {}; } })),
    (error) => error instanceof CommandAuthorizationError && error.code === 'PERMISSION_DENIED',
  );
  assert.equal(called, false);
  assert.equal(mock.rolledBack, true);
  assert.equal(mock.statements.some((entry) => entry.sql.includes('INSERT INTO dr.audit_events')), false);
});

test('non-assignable Manager-only commands cannot be granted to ordinary accounts', async () => {
  const mock = mockPool({ manager: false, grant: true, assignable: false });
  await assert.rejects(
    executeAuthorizedCommand(mock.pool, input({
      commandId: 'user.password.reset', permissionId: 'user.password.reset',
    })),
    (error) => error instanceof CommandAuthorizationError && error.code === 'PERMISSION_DENIED',
  );
  assert.equal(mock.rolledBack, true);
});

test('identical idempotency retry returns original response without rerunning handler', async () => {
  const hash = createHash('sha256').update(BODY).digest('hex');
  const mock = mockPool({ previous: {
    request_sha256: hash, response_snapshot: { entityId: ENTITY_ID, fileNumber: '1' },
  } });
  let called = false;
  const result = await executeAuthorizedCommand(mock.pool, input({
    operation: async () => { called = true; return {}; },
  }));
  assert.equal(result.fileNumber, '1');
  assert.equal(called, false);
  assert.equal(mock.committed, true);
  assert.equal(mock.statements.some((entry) => entry.sql.includes('INSERT INTO dr.audit_events')), false);
});

test('idempotency key reused with a different body returns conflict', async () => {
  const other = Buffer.from('{"firstName":"Original"}', 'utf8');
  const mock = mockPool({ previous: {
    request_sha256: createHash('sha256').update(other).digest('hex'),
    response_snapshot: { fileNumber: '1' },
  } });
  await assert.rejects(
    executeAuthorizedCommand(mock.pool, input()),
    (error) => error instanceof CommandAuthorizationError && error.code === 'IDEMPOTENCY_KEY_REUSED'
      && error.status === 409,
  );
  assert.equal(mock.rolledBack, true);
});

test('resource scope denial prevents operation', async () => {
  const mock = mockPool();
  let called = false;
  await assert.rejects(
    executeAuthorizedCommand(mock.pool, input({
      assertScope: async () => false,
      operation: async () => { called = true; return {}; },
    })),
    (error) => error instanceof CommandAuthorizationError && error.code === 'RESOURCE_SCOPE_DENIED',
  );
  assert.equal(called, false);
  assert.equal(mock.rolledBack, true);
});

test('command and permission IDs must be identical', async () => {
  const mock = mockPool();
  await assert.rejects(
    executeAuthorizedCommand(mock.pool, input({ permissionId: 'another.command' })),
    (error) => error instanceof CommandAuthorizationError && error.code === 'COMMAND_PERMISSION_MISMATCH',
  );
  assert.equal(mock.released, false);
});

test('scope evaluator is mandatory and rejected before acquiring a connection', async () => {
  const mock = mockPool();
  const value = input();
  delete value.assertScope;
  await assert.rejects(executeAuthorizedCommand(mock.pool, value), /explicit resource-scope evaluator/);
  assert.equal(mock.released, false);
});


test('command executor stores trusted handler audit details once without returning them to the Renderer', async () => {
  const mock = mockPool({ manager: true, grant: false });
  const result = await executeAuthorizedCommand(mock.pool, input({
    operation: async () => ({
      result: { entityId: ENTITY_ID, fileNumber: '1' },
      auditDetails: { reason: 'approved correction', grantVersionBefore: '3', grantVersionAfter: '5', grantedPermissionIds: ['patient.profile.create'] },
    }),
  }));
  assert.equal(result.fileNumber, '1');
  assert.equal(Object.hasOwn(result, 'auditDetails'), false);
  const audit = mock.statements.find((entry) => entry.sql.includes('INSERT INTO dr.audit_events'));
  assert.ok(audit);
  const details = JSON.parse(audit.values[6]);
  assert.equal(details.reason, 'approved correction');
  assert.equal(details.grantVersionBefore, '3');
  assert.equal(details.grantVersionAfter, '5');
  assert.equal(details.outcome, 'committed');
  assert.equal(mock.statements.filter((entry) => entry.sql.includes('INSERT INTO dr.audit_events')).length, 1);
});


test('scope evaluator receives the validated payload before idempotency replay is read', async () => {
  const hash = createHash('sha256').update(BODY).digest('hex');
  const mock = mockPool({ previous: {
    request_sha256: hash, response_snapshot: { entityId: ENTITY_ID, fileNumber: '1' },
  } });
  const scopePayload = { patientId: ENTITY_ID, amountRial: '1000' };
  const order = [];
  const result = await executeAuthorizedCommand(mock.pool, input({
    scopePayload,
    assertScope: async ({ payload }) => {
      order.push('scope');
      assert.deepEqual(payload, scopePayload);
      return true;
    },
  }));
  order.push('response');
  assert.equal(result.fileNumber, '1');
  assert.deepEqual(order, ['scope','response']);
  assert.ok(mock.statements.findIndex((entry) => entry.sql.includes('FROM dr.idempotency_records'))
    > mock.statements.findIndex((entry) => entry.sql.includes('pg_advisory_xact_lock')));
});

test('revoked resource scope blocks an idempotency replay before the stored response is returned', async () => {
  const hash = createHash('sha256').update(BODY).digest('hex');
  const mock = mockPool({ previous: {
    request_sha256: hash, response_snapshot: { entityId: ENTITY_ID, fileNumber: '1' },
  } });
  const scopePayload = { patientId: ENTITY_ID };
  let operationCalled = false;
  await assert.rejects(executeAuthorizedCommand(mock.pool, input({
    scopePayload,
    assertScope: async ({ payload }) => {
      assert.deepEqual(payload, scopePayload);
      return false;
    },
    operation: async () => { operationCalled = true; return { entityId: ENTITY_ID }; },
  })), (error) => error instanceof CommandAuthorizationError
    && error.code === 'RESOURCE_SCOPE_DENIED' && error.status === 403);
  assert.equal(operationCalled, false);
  assert.equal(mock.statements.some((entry) => entry.sql.includes('FROM dr.idempotency_records')), false);
  assert.equal(mock.rolledBack, true);
});
