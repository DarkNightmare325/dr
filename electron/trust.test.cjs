'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { isTrustedRendererUrl } = require('./trust.cjs');

const trustedPath = path.resolve(__dirname, '..', 'dist', 'index.html');

test('accepts only the exact packaged renderer document', () => {
  assert.equal(isTrustedRendererUrl(pathToFileURL(trustedPath).toString(), trustedPath), true);
});

test('rejects another local document even when it uses file protocol', () => {
  const otherPath = path.resolve(__dirname, 'untrusted.html');
  assert.equal(isTrustedRendererUrl(pathToFileURL(otherPath).toString(), trustedPath), false);
});

test('rejects remote, data, and malformed renderer URLs', () => {
  for (const url of [
    'https://example.com/index.html',
    'http://localhost:3000/',
    'data:text/html,hello',
    'not a url',
    '',
  ]) {
    assert.equal(isTrustedRendererUrl(url, trustedPath), false, url);
  }
});

test('rejects missing or invalid expected renderer paths', () => {
  assert.equal(isTrustedRendererUrl(pathToFileURL(trustedPath).toString(), ''), false);
  assert.equal(isTrustedRendererUrl(pathToFileURL(trustedPath).toString(), null), false);
});
