const SERVICE_STOP_COMMAND = 'DR_HOST_STOP';
const MAX_CONTROL_BUFFER = 512;

/**
 * Accept the supervisor's local stdin shutdown command. This channel is only
 * enabled for the isolated Windows SCM wrapper; normal console runs ignore it.
 */
export function attachHostServiceControl({
  input = process.stdin,
  onStop,
  enabled = process.env.DR_HOST_SERVICE_MODE === '1',
} = {}) {
  if (!enabled) return () => {};
  if (!input || typeof input.on !== 'function' || typeof onStop !== 'function') {
    throw new TypeError('Service control requires a readable input stream and stop callback.');
  }

  let buffer = '';
  let handled = false;
  const onData = (chunk) => {
    if (handled) return;
    buffer += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    if (buffer.length > MAX_CONTROL_BUFFER) {
      buffer = '';
      return;
    }
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const command = buffer.slice(0, newline).replace(/\r$/, '');
      buffer = buffer.slice(newline + 1);
      if (command !== SERVICE_STOP_COMMAND) continue;
      handled = true;
      input.pause?.();
      input.destroy?.();
      Promise.resolve()
        .then(() => onStop())
        .catch(() => {
          // The service wrapper owns the timeout and final child termination.
        });
      return;
    }
  };

  input.setEncoding?.('utf8');
  input.on('data', onData);
  input.resume?.();
  return () => input.removeListener('data', onData);
}
