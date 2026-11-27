import test from 'node:test';
import assert from 'node:assert/strict';
import {
  executeAuthorizedQuery,
  parseQueryEnvelope,
  QueryAuthorizationError,
} from '../src/security/query-authorization.mjs';

const USER_ID = '00000000-0000-4000-8000-000000000001';
const DEVICE_ID = '00000000-0000-4000-8000-000000000002';
const SESSION_ID = '00000000-0000-4000-8000-000000000003';
const TOKEN = 'A'.repeat(43);
const QUERY = 'patient.directory.search';

function mockPool({
  manager = true,
  grant = true,
  known = true,
  assignable = true,
  activeDevice = true,
  activeSession = true,
} = {}) {
  const statements = [];
  let released = false;
  let committed = false;
  let rolledBack = false;
  const client = {
    async query(sql, values = []) {
      const q = String(sql).replace(/\s+/g, ' ').trim();
      statements.push({ sql: q, values });
      if (q.includes("current_setting('statement_timeout')")) return { rowCount: 1, rows: [{ statement_timeout: '0' }] };
      if (q.includes('pg_advisory_lock_shared(hashtextextended')) return { rowCount: 1, rows: [] };
      if (q.includes('pg_advisory_unlock_shared(hashtextextended')) return { rowCount: 1, rows: [{ released: true }] };
      if (q === 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY') return { rowCount: null, rows: [] };
      if (q.includes("set_config('statement_timeout'")) return { rowCount: 1, rows: [{ set_config: values[0] }] };
      if (q.includes('SELECT session_id, user_id FROM dr.user_sessions')) {
        return { rowCount: 1, rows: [{ session_id: SESSION_ID, user_id: USER_ID }] };
      }
      if (q.includes('FROM dr.users WHERE user_id = $1 AND is_active = TRUE')) {
        return { rowCount: 1, rows: [{
          user_id: USER_ID, username: 'owner', display_name: 'Clinic Owner',
          is_manager: manager, auth_version: 1,
        }] };
      }
      if (q.includes("FROM dr.devices WHERE device_id = $1 AND status = 'active'")) {
        return { rowCount: activeDevice ? 1 : 0, rows: activeDevice ? [{ device_id: DEVICE_ID }] : [] };
      }
      if (q.includes('FROM dr.user_sessions WHERE session_id = $1 AND access_token_hash')) {
        return activeSession
          ? { rowCount: 1, rows: [{
            session_id: SESSION_ID, user_id: USER_ID, device_id: DEVICE_ID, auth_version_snapshot: 1,
          }] }
          : { rowCount: 0, rows: [] };
      }
      if (q.includes('FROM dr.permission_catalogue WHERE permission_id = $1')) {
        return { rowCount: known ? 1 : 0, rows: known ? [{ assignable }] : [] };
      }
      if (q.includes('FROM dr.user_permission_grants WHERE user_id = $1')) {
        return { rowCount: grant ? 1 : 0, rows: grant ? [{ '?column?': 1 }] : [] };
      }
      if (q === 'COMMIT') { committed = true; return { rowCount: null, rows: [] }; }
      if (q === 'ROLLBACK') { rolledBack = true; return { rowCount: null, rows: [] }; }
      throw new Error('Unexpected SQL: ' + q);
    },
    release() { released = true; },
  };
  return {
    pool: { async connect() { return client; } },
    statements,
    get released() { return released; },
    get committed() { return committed; },
    get rolledBack() { return rolledBack; },
  };
}

function envelope(overrides = {}) {
  return Buffer.from(JSON.stringify({
    version: 1,
    criteria: { search: 'test' },
    page: { limit: 20, cursor: null },
    ...overrides,
  }), 'utf8');
}

function input(overrides = {}) {
  return {
    accessToken: TOKEN,
    deviceId: DEVICE_ID,
    queryId: QUERY,
    permissionId: QUERY,
    requestBodyBytes: envelope(),
    resource: { kind: 'clinic' },
    assertScope: async () => true,
    query: async ({ actor, criteria, page }) => ({
      items: [{ userId: actor.userId, search: criteria.search }],
      page: { limit: page.limit, nextCursor: null },
    }),
    ...overrides,
  };
}

test('query envelope defaults to a bounded first page', () => {
  assert.deepEqual(parseQueryEnvelope(Buffer.alloc(0)), {
    version: 1,
    criteria: {},
    page: { limit: 50, cursor: null },
  });
});

test('query envelope accepts typed criteria and an opaque cursor', () => {
  const result = parseQueryEnvelope(envelope({
    page: { limit: 20, cursor: 'YXJyYXktY3Vyc29y' },
  }));
  assert.equal(result.version, 1);
  assert.deepEqual(result.criteria, { search: 'test' });
  assert.deepEqual(result.page, { limit: 20, cursor: 'YXJyYXktY3Vyc29y' });
});

test('query envelope rejects unsupported versions and unrelated top-level fields', () => {
  assert.throws(
    () => parseQueryEnvelope(envelope({ version: 2 })),
    (error) => error instanceof QueryAuthorizationError && error.code === 'UNSUPPORTED_QUERY_VERSION',
  );
  assert.throws(
    () => parseQueryEnvelope(envelope({ admin: true })),
    (error) => error instanceof QueryAuthorizationError && error.code === 'UNEXPECTED_QUERY_FIELD',
  );
});

test('query envelope rejects invalid criteria, offset paging and oversized page sizes', () => {
  assert.throws(
    () => parseQueryEnvelope(envelope({ criteria: [] })),
    (error) => error instanceof QueryAuthorizationError && error.code === 'QUERY_CRITERIA_OBJECT_REQUIRED',
  );
  assert.throws(
    () => parseQueryEnvelope(envelope({ page: { limit: 101 } })),
    (error) => error instanceof QueryAuthorizationError && error.code === 'INVALID_PAGE_SIZE',
  );
  assert.throws(
    () => parseQueryEnvelope(envelope({ page: { offset: 20 } })),
    (error) => error instanceof QueryAuthorizationError && error.code === 'UNEXPECTED_PAGE_FIELD',
  );
});

test('query envelope rejects malformed JSON and request bodies above the limit', () => {
  assert.throws(
    () => parseQueryEnvelope(Buffer.from('{', 'utf8')),
    (error) => error instanceof QueryAuthorizationError && error.code === 'INVALID_QUERY_BODY',
  );
  assert.throws(
    () => parseQueryEnvelope(Buffer.alloc(24 * 1024 + 1)),
    (error) => error instanceof QueryAuthorizationError && error.code === 'REQUEST_TOO_LARGE',
  );
});

test('Manager query runs in a read-only transaction with trusted actor and bounded page', async () => {
  const mock = mockPool({ manager: true, grant: false });
  let called = false;
  const result = await executeAuthorizedQuery(mock.pool, input({
    query: async (context) => {
      called = true;
      assert.equal(context.actor.userId, USER_ID);
      assert.equal(context.queryId, QUERY);
      assert.equal(context.page.limit, 20);
      assert.equal(context.criteria.search, 'test');
      return { items: [{ fileNumber: '1' }], nextCursor: null };
    },
  }));
  assert.equal(called, true);
  assert.equal(result.version, 1);
  assert.equal(result.queryId, QUERY);
  assert.match(result.requestId, /^[0-9a-f-]{36}$/i);
  assert.deepEqual(result.items, [{ fileNumber: '1' }]);
  assert.deepEqual(result.page, { limit: 20, nextCursor: null });
  assert.equal(mock.committed, true);
  assert.equal(mock.rolledBack, false);
  assert.equal(mock.released, true);
  const permissionLockIndex = mock.statements.findIndex((entry) => entry.sql.includes('pg_advisory_lock_shared(hashtextextended'));
  const beginIndex = mock.statements.findIndex((entry) => entry.sql === 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const revalidatedCandidateIndex = mock.statements.findIndex((entry, index) => index > permissionLockIndex && entry.sql.includes('SELECT session_id, user_id FROM dr.user_sessions'));
  assert.ok(permissionLockIndex >= 0 && permissionLockIndex < beginIndex, 'lock must precede the repeatable-read snapshot');
  assert.ok(revalidatedCandidateIndex > beginIndex, 'the session must be revalidated inside the locked transaction');
  assert.ok(mock.statements.some((entry) => entry.sql.includes('pg_advisory_unlock_shared(hashtextextended')));
  assert.ok(mock.statements.some((entry) => entry.sql.includes("set_config('statement_timeout'")));
  assert.equal(mock.statements.some((entry) => /\b(INSERT|UPDATE|DELETE|ALTER|DROP)\b/i.test(entry.sql)), false);
});

test('ordinary account without the exact grant is denied before the query handler runs', async () => {
  const mock = mockPool({ manager: false, grant: false });
  let called = false;
  await assert.rejects(
    executeAuthorizedQuery(mock.pool, input({
      query: async () => { called = true; return { items: [] }; },
    })),
    (error) => error instanceof QueryAuthorizationError
      && error.code === 'PERMISSION_DENIED' && error.status === 403,
  );
  assert.equal(called, false);
  assert.equal(mock.rolledBack, true);
});

test('non-assignable queries are denied to ordinary accounts', async () => {
  const mock = mockPool({ manager: false, grant: true, assignable: false });
  let called = false;
  await assert.rejects(
    executeAuthorizedQuery(mock.pool, input({
      query: async () => { called = true; return { items: [] }; },
    })),
    (error) => error instanceof QueryAuthorizationError && error.code === 'PERMISSION_DENIED',
  );
  assert.equal(called, false);
});

test('resource scope denial prevents the query handler from running', async () => {
  const mock = mockPool();
  let called = false;
  await assert.rejects(
    executeAuthorizedQuery(mock.pool, input({
      assertScope: async () => false,
      query: async () => { called = true; return { items: [] }; },
    })),
    (error) => error instanceof QueryAuthorizationError
      && error.code === 'RESOURCE_SCOPE_DENIED' && error.status === 403,
  );
  assert.equal(called, false);
  assert.equal(mock.rolledBack, true);
});

test('query and permission IDs must match before a database connection is acquired', async () => {
  const mock = mockPool();
  await assert.rejects(
    executeAuthorizedQuery(mock.pool, input({ permissionId: 'patient.profile.view' })),
    (error) => error instanceof QueryAuthorizationError && error.code === 'QUERY_PERMISSION_MISMATCH',
  );
  assert.equal(mock.released, false);
});

test('a mandatory scope evaluator is required before database access', async () => {
  const mock = mockPool();
  const value = input();
  delete value.assertScope;
  await assert.rejects(executeAuthorizedQuery(mock.pool, value), /explicit resource-scope evaluator/);
  assert.equal(mock.released, false);
});

test('expired or revoked sessions and inactive devices never reach the query handler', async () => {
  for (const options of [{ activeSession: false }, { activeDevice: false }]) {
    const mock = mockPool(options);
    let called = false;
    await assert.rejects(
      executeAuthorizedQuery(mock.pool, input({
        query: async () => { called = true; return { items: [] }; },
      })),
      (error) => error instanceof QueryAuthorizationError && error.code === 'AUTHENTICATION_REQUIRED',
    );
    assert.equal(called, false);
    assert.equal(mock.rolledBack, true);
  }
});

test('unknown queries and malformed timeout values are rejected', async () => {
  const unknown = mockPool({ known: false });
  await assert.rejects(
    executeAuthorizedQuery(unknown.pool, input()),
    (error) => error instanceof QueryAuthorizationError && error.code === 'UNKNOWN_QUERY',
  );
  const badTimeout = mockPool();
  await assert.rejects(
    executeAuthorizedQuery(badTimeout.pool, input({ maxExecutionMs: 11_000 })),
    (error) => error instanceof QueryAuthorizationError && error.code === 'INVALID_QUERY_TIMEOUT',
  );
  assert.equal(badTimeout.released, false);
});

test('query handler errors and oversized results roll back and release the client', async () => {
  const failed = mockPool();
  await assert.rejects(
    executeAuthorizedQuery(failed.pool, input({ query: async () => { throw new Error('database unavailable'); } })),
    /database unavailable/,
  );
  assert.equal(failed.rolledBack, true);
  assert.equal(failed.released, true);

  const oversized = mockPool();
  await assert.rejects(
    executeAuthorizedQuery(oversized.pool, input({
      query: async () => ({ items: [{ value: 'x'.repeat(65 * 1024) }], nextCursor: null }),
    })),
    (error) => error instanceof QueryAuthorizationError && error.code === 'QUERY_RESULT_TOO_LARGE',
  );
  assert.equal(oversized.rolledBack, true);
});


test('query responses enforce the requested row limit and exact response contract', async () => {
  const tooMany = mockPool();
  await assert.rejects(
    executeAuthorizedQuery(tooMany.pool, input({
      query: async () => ({ items: Array.from({ length: 21 }, (_, index) => ({ index })), nextCursor: null }),
    })),
    (error) => error instanceof QueryAuthorizationError && error.code === 'INVALID_QUERY_PAGE_RESULT',
  );
  const extra = mockPool();
  await assert.rejects(
    executeAuthorizedQuery(extra.pool, input({
      query: async () => ({ items: [], nextCursor: null, totalRows: 1000 }),
    })),
    (error) => error instanceof QueryAuthorizationError && error.code === 'INVALID_QUERY_RESULT',
  );
  const malformedCursor = mockPool();
  await assert.rejects(
    executeAuthorizedQuery(malformedCursor.pool, input({
      query: async () => ({ items: [], nextCursor: 'not a cursor!' }),
    })),
    (error) => error instanceof QueryAuthorizationError && error.code === 'INVALID_QUERY_CURSOR_RESULT',
  );
  const invalidRow = mockPool();
  await assert.rejects(
    executeAuthorizedQuery(invalidRow.pool, input({
      query: async () => ({ items: [['not', 'an', 'object']], nextCursor: null }),
    })),
    (error) => error instanceof QueryAuthorizationError && error.code === 'INVALID_QUERY_ROW',
  );
});
