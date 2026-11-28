import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const hostRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFile(path.join(hostRoot, relative), 'utf8');

test('PostgreSQL local runner does not echo password-bearing role SQL', async () => {
  const runner = await read('scripts/test-postgres-local.ps1');
  assert.ok(runner.includes(
    '$provisionSql | & docker exec -i $containerName psql -v ON_ERROR_STOP=1 -U postgres -d postgres | Out-Null'
  ));
});
