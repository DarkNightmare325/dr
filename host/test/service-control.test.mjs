import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { attachHostServiceControl } from '../src/service-control.mjs';

test('service control ignores unknown commands and invokes graceful shutdown once', async () => {
  const input = new PassThrough();
  let stopCount = 0;
  let resolveStopped;
  const stopped = new Promise((resolve) => { resolveStopped = resolve; });
  attachHostServiceControl({
    input,
    enabled: true,
    onStop: async () => {
      stopCount += 1;
      resolveStopped();
    },
  });

  input.write('NOT_A_COMMAND\nDR_HOST_');
  input.write('STOP\r\nDR_HOST_STOP\n');
  await stopped;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stopCount, 1);
  input.destroy();
});

test('service control remains disabled for ordinary Host console runs', () => {
  const input = new PassThrough();
  let stopCount = 0;
  attachHostServiceControl({ input, enabled: false, onStop: () => { stopCount += 1; } });
  input.write('DR_HOST_STOP\n');
  assert.equal(stopCount, 0);
  input.destroy();
});

test('service control validates its input contract when enabled', () => {
  assert.throws(
    () => attachHostServiceControl({ input: null, enabled: true, onStop: () => {} }),
    /readable input stream/,
  );
  assert.throws(
    () => attachHostServiceControl({ input: new PassThrough(), enabled: true }),
    /stop callback/,
  );
});
