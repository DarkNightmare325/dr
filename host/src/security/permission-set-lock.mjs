const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LOCK_NAMESPACE = 'dr:user-permission-set:v1:';

export function permissionSetLockIdentity(userId) {
  if (typeof userId !== 'string' || !USER_ID_PATTERN.test(userId)) {
    throw new TypeError('A canonical user UUID is required for a permission-set lock.');
  }
  return LOCK_NAMESPACE + userId.toLowerCase();
}

export async function acquireUserPermissionSetSharedTransactionLock(client, userId) {
  if (!client || typeof client.query !== 'function') throw new TypeError('A PostgreSQL client is required.');
  const identity = permissionSetLockIdentity(userId);
  await client.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))', [identity]);
  return identity;
}

export async function acquireUserPermissionSetExclusiveTransactionLock(client, userId) {
  if (!client || typeof client.query !== 'function') throw new TypeError('A PostgreSQL client is required.');
  const identity = permissionSetLockIdentity(userId);
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [identity]);
  return identity;
}

export async function acquireUserPermissionSetSharedSessionLock(client, userId) {
  if (!client || typeof client.query !== 'function') throw new TypeError('A PostgreSQL client is required.');
  const identity = permissionSetLockIdentity(userId);
  await client.query('SELECT pg_advisory_lock_shared(hashtextextended($1, 0))', [identity]);
  return identity;
}

export async function releaseUserPermissionSetSharedSessionLock(client, identity) {
  if (!client || typeof client.query !== 'function' || typeof identity !== 'string' || !identity.startsWith(LOCK_NAMESPACE)) {
    throw new TypeError('A valid client and permission-set lock identity are required.');
  }
  const result = await client.query(
    'SELECT pg_advisory_unlock_shared(hashtextextended($1, 0)) AS released',
    [identity],
  );
  if (result.rows?.[0]?.released !== true) throw new Error('PERMISSION_SET_LOCK_RELEASE_FAILED');
}
