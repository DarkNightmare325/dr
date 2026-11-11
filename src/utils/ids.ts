/** Generate collision-resistant record identifiers for concurrent clinic operations. */
export function createRecordId(prefix: string): string {
  const safePrefix = typeof prefix === 'string' ? prefix.trim().replace(/[^a-zA-Z0-9_-]/g, '_') : '';
  if (!safePrefix || safePrefix.length > 32) throw new TypeError('شناسه نوع رکورد معتبر نیست.');
  if (!globalThis.crypto || typeof globalThis.crypto.randomUUID !== 'function') {
    throw new Error('مولد امن شناسه در این محیط در دسترس نیست.');
  }
  return `${safePrefix}_${globalThis.crypto.randomUUID()}`;
}
