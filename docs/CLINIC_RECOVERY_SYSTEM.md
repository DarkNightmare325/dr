# Clinic Recovery System

## Non-negotiable invariants

1. The manager login password is authentication only. It must never encrypt, derive, replace, or regenerate the SQLite database key.
2. Password recovery may update the manager password hash and append a recovery audit event only. It must not clear collections, replace the database, rewrite migration markers, or reset clinic identity.
3. A missing, unreadable, or unwrappable database key is a recovery condition. The application must not create a replacement key or initialize a blank database over existing clinic data.
4. No shared or universal master password, recovery code, or private key may ship to all clinics.
5. Before any recovery mutation, create and verify a point-in-time backup. A failed backup refuses the mutation.
6. Failed verification leaves the database, key files, migration markers, and existing backups unchanged.

## Key hierarchy

- SQLCipher database key: random 256-bit key, unrelated to all user passwords.
- Device wrapping: existing Windows DPAPI-backed Electron safeStorage envelope remains the normal local protector.
- Clinic recovery code: separately generated 128-bit random secret, formatted for manual transcription.
- Recovery envelope: AES-256-GCM authenticated wrapping of the database key. Its wrapping key is derived from the recovery code with scrypt (N=32768, r=8, p=1). The code is never written to the envelope.
- Clinic ID and envelope revision are authenticated as AES-GCM additional data. Rotation creates a new salt, nonce and ciphertext, increments the revision, and invalidates the old code.

## Current implementation boundary

The recovery module implements the cryptographic envelope, strict validation, atomic persistence, unwrapping and rotation primitives. Its tests cover incorrect codes, tampering, rotation, key round trips and file persistence. This is a cryptographic foundation, not a completed end-user recovery workflow.

## Required integration before commercial release

1. First-run enrollment: create the envelope after the database key exists; show the code once; require owner confirmation that it was saved before normal use. Never persist the raw code.
2. Offline recovery file: export the versioned encrypted envelope with a verifiable manifest. Store it separately from the computer and routine backup.
3. Same-device reset: accept the clinic code without a login session, unwrap the envelope, compare the recovered key with the key opening the current database, create and verify an immediate backup, then update only the active manager password hash and append an immutable recovery event.
4. Rotation: require an authenticated manager session, create and verify a backup, atomically write the next envelope, and record the revision. The prior code must stop working after commit.
5. Support recovery: use separate short-lived, single-use, clinic- and challenge-bound signed authorization. Never use a global password or repurpose device-unlock tokens.
6. Cross-device migration: accept the recovery envelope and encrypted database snapshot; unwrap the same database key, verify SQLCipher open and integrity, then wrap it under the new Windows DPAPI identity. Never attempt an empty-database fallback.
7. History: append actor/source, date, action, result, clinic ID and envelope revision. Never log passwords or recovery-code contents.
8. Release tests: cover forgotten manager password, code rotation/revocation, interrupted writes, corrupted DPAPI key, Windows reinstall, second device/profile transfer and backup rollback. Verify patient, treatment, payment, tariff and audit counts/hashes remain unchanged.

## Existing protections to preserve

Startup already refuses to generate a replacement encryption key when the database exists but its DPAPI key file is missing, checks the persisted-data marker and refuses a known-empty SQLite store after prior data was recorded. The recovery integration must preserve these fail-closed checks and must not route password reset through full database replacement or portable JSON import.
