import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';

const setupScriptUrl = new URL('../scripts/setup-host-tls.mjs', import.meta.url);

test('Host TLS setup entry point resolves every local module import', async () => {
  const source = await readFile(setupScriptUrl, 'utf8');
  const specifiers = [...source.matchAll(/from\\s+['"]([^'"]+)['"]/g)]
    .map((match) => match[1]);
  const localSpecifiers = specifiers.filter((specifier) => specifier.startsWith('.'));

  assert.ok(localSpecifiers.length > 0, 'TLS setup must import the Host security modules');
  for (const specifier of localSpecifiers) {
    await assert.doesNotReject(
      () => access(new URL(specifier, setupScriptUrl)),
      `TLS setup import does not resolve: ${specifier}`,
    );
  }
});
