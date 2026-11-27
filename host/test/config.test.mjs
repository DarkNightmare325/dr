import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.mjs';
import { defaultHostTlsIdentityFilePath } from '../src/security/host-tls-identity.mjs';

const validEnv = {
  PGDATABASE: 'dr_host_poc',
  PGUSER: 'dr_host_runtime',
  PGPASSWORD: 'test-only-not-a-real-secret',
};

test('defaults the HTTPS listener and PostgreSQL to loopback', () => {
  const config = loadConfig(validEnv);
  assert.equal(config.host.bindAddress, '127.0.0.1');
  assert.equal(config.host.port, 48321);
  assert.equal(config.host.tlsIdentityFile, defaultHostTlsIdentityFilePath(validEnv));
  assert.equal(config.postgres.host, '127.0.0.1');
  assert.equal(config.postgres.port, 5432);
  assert.equal(config.postgres.sslMode, 'disable');
});

test('rejects a non-loopback HTTP bind until TLS and device enrollment exist', () => {
  assert.throws(
    () => loadConfig({ ...validEnv, DR_HOST_BIND_ADDRESS: '0.0.0.0' }),
    /may bind only to loopback/,
  );
});

test('rejects a PostgreSQL endpoint outside loopback', () => {
  assert.throws(
    () => loadConfig({ ...validEnv, PGHOST: '192.0.2.10' }),
    /PostgreSQL must listen on the Host loopback/,
  );
});

test('accepts an explicit Host TLS identity file path', () => {
  const config = loadConfig({ ...validEnv, DR_HOST_TLS_IDENTITY_FILE: 'D:\\Clinic\\host-identity.json' });
  assert.equal(config.host.tlsIdentityFile, 'D:\\Clinic\\host-identity.json');
  assert.throws(
    () => loadConfig({ ...validEnv, DR_HOST_TLS_IDENTITY_FILE: '  ' }),
    /must be a non-empty path/,
  );
});

test('rejects malformed or out-of-range ports', () => {
  assert.throws(() => loadConfig({ ...validEnv, DR_HOST_PORT: 'abc' }), /integer port/);
  assert.throws(() => loadConfig({ ...validEnv, PGPORT: '65536' }), /between 1 and 65535/);
});

test('requires the database password and database identity explicitly', () => {
  assert.throws(() => loadConfig({ ...validEnv, PGPASSWORD: '' }), /PGPASSWORD is required/);
  assert.throws(() => loadConfig({ ...validEnv, PGUSER: undefined }), /PGUSER is required/);
});
