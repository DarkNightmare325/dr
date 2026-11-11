import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { isTrustedRendererUrl } = require('../../electron/trust.cjs');

const trustedPath = path.resolve(
  process.platform === 'win32'
    ? 'C:\\Program Files\\Saadat Clinic\\resources\\app\\dist\\index.html'
    : '/opt/saadat-clinic/resources/app/dist/index.html'
);
const trustedUrl = pathToFileURL(trustedPath).toString();

test('accepts the exact packaged application document', () => {
  assert.equal(isTrustedRendererUrl(trustedUrl, trustedPath), true);
});

test('rejects another local HTML file even when it uses file://', () => {
  const otherPath = path.join(path.dirname(trustedPath), 'untrusted.html');
  assert.equal(isTrustedRendererUrl(pathToFileURL(otherPath).toString(), trustedPath), false);
});

test('rejects remote, malformed and non-string renderer URLs', () => {
  assert.equal(isTrustedRendererUrl('https://example.com/index.html', trustedPath), false);
  assert.equal(isTrustedRendererUrl('not a URL', trustedPath), false);
  assert.equal(isTrustedRendererUrl(null, trustedPath), false);
  assert.equal(isTrustedRendererUrl(trustedUrl, undefined), false);
});

test('accepts a route fragment without broadening the trusted file path', () => {
  assert.equal(isTrustedRendererUrl(`${trustedUrl}#settings`, trustedPath), true);
  const siblingUrl = pathToFileURL(path.join(path.dirname(trustedPath), 'index.html.backup')).toString();
  assert.equal(isTrustedRendererUrl(siblingUrl, trustedPath), false);
});
