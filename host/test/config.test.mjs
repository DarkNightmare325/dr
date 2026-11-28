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
  assert.equal(config.host.serverName, '127.0.0.1');
  assert.equal(config.host.lanEnabled, false);
  assert.equal(config.postgres.host, '127.0.0.1');
  assert.equal(config.postgres.port, 5432);
  assert.equal(config.postgres.sslMode, 'disable');
});

test('rejects LAN binding unless the explicit private-LAN switch is enabled', () => {
  for (const address of ['0.0.0.0', '192.168.1.10', '10.20.30.40', '172.20.1.5']) {
    assert.throws(
      () => loadConfig({ ...validEnv, DR_HOST_BIND_ADDRESS: address }),
      /DR_HOST_LAN_ENABLED=1/,
    );
  }
});

test('LAN mode requires a non-loopback TLS server name and only accepts private bind addresses', () => {
  assert.throws(
    () => loadConfig({
      ...validEnv,
      DR_HOST_LAN_ENABLED: '1',
      DR_HOST_BIND_ADDRESS: '0.0.0.0',
    }),
    /DR_HOST_TLS_SERVER_NAME is required/,
  );
  assert.throws(
    () => loadConfig({
      ...validEnv,
      DR_HOST_LAN_ENABLED: '1',
      DR_HOST_BIND_ADDRESS: '0.0.0.0',
      DR_HOST_TLS_SERVER_NAME: '127.0.0.1',
    }),
    /must use a non-loopback DNS name or private IPv4 address/,
  );
  for (const address of ['8.8.8.8', '192.0.2.10', '172.32.0.1', '169.254.1.10']) {
    assert.throws(
      () => loadConfig({
        ...validEnv,
        DR_HOST_LAN_ENABLED: '1',
        DR_HOST_BIND_ADDRESS: address,
        DR_HOST_TLS_SERVER_NAME: 'clinic-host.lan',
      }),
      /private IPv4 address or 0.0.0.0/,
    );
  }
  assert.throws(
    () => loadConfig({
      ...validEnv,
      DR_HOST_LAN_ENABLED: '1',
      DR_HOST_BIND_ADDRESS: '0.0.0.0',
      DR_HOST_TLS_SERVER_NAME: 'clinic-host.lan:48321',
    }),
    /DNS name or IP address without a port/,
  );
});

test('LAN TLS identity rejects loopback, public, IPv6 and localhost-subdomain names', () => {
  const rejectsLanName = (serverName) => loadConfig({
    ...validEnv,
    DR_HOST_LAN_ENABLED: '1',
    DR_HOST_BIND_ADDRESS: '0.0.0.0',
    DR_HOST_TLS_SERVER_NAME: serverName,
  });

  for (const serverName of [
    'localhost',
    'localhost.clinic',
    '127.0.0.1',
    '8.8.8.8',
    '192.0.2.10',
    '2001:4860:4860::8888',
    '127.1',
    '192.168.001.010',
    '3232235786',
  ]) {
    assert.throws(
      () => rejectsLanName(serverName),
      /must use a non-loopback DNS name or private IPv4 address/,
      serverName,
    );
  }

  // IPv6 loopback is rejected earlier by the DNS/IP input normalizer;
  // it must still be denied as a LAN identity without requiring a later error.
  assert.throws(
    () => rejectsLanName('::1'),
    /must be a DNS name or IP address without a port/,
    '::1',
  );
});

test('explicit LAN mode accepts private IPv4 binding while keeping PostgreSQL on loopback', () => {
  const config = loadConfig({
    ...validEnv,
    DR_HOST_LAN_ENABLED: '1',
    DR_HOST_BIND_ADDRESS: '0.0.0.0',
    DR_HOST_TLS_SERVER_NAME: 'clinic-host.lan',
  });
  assert.equal(config.host.bindAddress, '0.0.0.0');
  assert.equal(config.host.serverName, 'clinic-host.lan');
  assert.equal(config.host.lanEnabled, true);
  assert.equal(config.postgres.host, '127.0.0.1');
  assert.equal(config.postgres.sslMode, 'disable');
});

test('rejects a PostgreSQL endpoint outside loopback', () => {
  assert.throws(
    () => loadConfig({ ...validEnv, PGHOST: '192.0.2.10' }),
    /PostgreSQL must listen on the Host loopback/,
  );
});

test('accepts an explicit Host TLS identity file path', () => {
  const config = loadConfig({ ...validEnv, DR_HOST_TLS_IDENTITY_FILE: 'D:\\\\Clinic\\\\host-identity.json' });
  assert.equal(config.host.tlsIdentityFile, 'D:\\\\Clinic\\\\host-identity.json');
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
