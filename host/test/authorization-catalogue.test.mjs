import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createCoreCommandRegistry } from '../src/commands/registry.mjs';
import { createCoreQueryRegistry } from '../src/queries/user-directory.mjs';

const matrixUrl = new URL('../../docs/architecture/postgresql-rewrite/42-canonical-host-query-command-access-matrix-v0.1.md', import.meta.url);

test('canonical access matrix has 162 ordered, unique operation IDs with exact permission mapping', async () => {
  const source = await readFile(matrixUrl, 'utf8');
  const rows = source.split('\n').filter((line) => line.startsWith('|'))
    .map((line) => line.split('|').map((cell) => cell.trim()))
    .filter((cells) => /^\d+$/.test(cells[1] || ''))
    .map((cells) => ({
      ordinal: Number(cells[1]),
      operationId: (cells[2] || '').replaceAll('`', ''),
      permissionId: (cells[4] || '').replaceAll('`', ''),
    }));

  assert.equal(rows.length, 162, 'matrix count must match the live authorization checklist');
  assert.deepEqual(rows.map((row) => row.ordinal), Array.from({ length: 162 }, (_, index) => index + 1));
  assert.equal(new Set(rows.map((row) => row.operationId)).size, rows.length, 'operation IDs must be unique');
  for (const row of rows) {
    assert.equal(row.operationId, row.permissionId, 'each operation maps to exactly its own permission');
  }

  const canonicalIds = new Set(rows.map((row) => row.operationId));
  const commands = createCoreCommandRegistry();
  const queries = createCoreQueryRegistry();
  for (const [operationId, definition] of commands) {
    assert.ok(canonicalIds.has(operationId), 'command must exist in the canonical matrix: ' + operationId);
    assert.equal(definition.permissionId, operationId);
    assert.equal(typeof definition.assertScope, 'function');
    assert.equal(typeof definition.operation, 'function');
  }
  for (const [operationId, definition] of queries) {
    assert.ok(canonicalIds.has(operationId), 'query must exist in the canonical matrix: ' + operationId);
    assert.equal(definition.permissionId, operationId);
    assert.equal(typeof definition.assertScope, 'function');
    assert.equal(typeof definition.query, 'function');
  }
});
