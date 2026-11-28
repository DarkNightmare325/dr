export async function readSetupPayload(stream = process.stdin, { maxBytes = 16 * 1024 } = {}) {
  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > maxBytes) {
      throw new Error('Setup input exceeded the maximum allowed size.');
    }
    chunks.push(buffer);
  }

  let source = Buffer.concat(chunks).toString('utf8');
  if (source.charCodeAt(0) === 0xfeff) source = source.slice(1);
  source = source.trim();
  if (!source) throw new Error('Setup input was empty.');

  let payload;
  try {
    payload = JSON.parse(source);
  } catch {
    throw new Error('Setup input was not valid JSON.');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Setup input must be a JSON object.');
  }
  return payload;
}
