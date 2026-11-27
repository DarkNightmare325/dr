# Clinic Recovery System

## Non-negotiable invariants

1. The manager login password is authentication only. It never encrypts, derives, replaces, or regenerates the SQLite database key.
2. A manager-password reset changes only the manager password hash and appends one recovery audit event. It does not clear collections, replace the SQLite database, rewrite migration markers, or rotate the database key.
3. A missing, unreadable, or unwrappable database key is a recovery condition. Startup must not create a replacement key or initialize a blank database over existing clinic data.
4. No shared or universal master password, recovery code, or private key ships to all clinics.
5. Before any password-recovery mutation, SQLite integrity must pass and a point-in-time encrypted backup of the database, protected key and recovery metadata must be created and verified. A failed backup refuses the mutation.
6. Failed code/signature verification leaves the database, user accounts, key files, migration markers and backups unchanged.

## Key hierarchy

- SQLCipher database key: random 256-bit key, independent of all user passwords.
- Device wrapping: existing Windows DPAPI-backed Electron safeStorage envelope.
- Clinic recovery code: independently generated 128-bit random secret, formatted for manual transcription. The raw code is held temporarily only inside DPAPI-protected pending storage until the owner confirms it.
- Recovery envelope: AES-256-GCM authenticated wrapping of the database key; wrapping key derived from recovery code with scrypt (N=32768, r=8, p=1). The raw code is not written to the envelope or database.
- Clinic ID and recovery-envelope revision are authenticated as AES-GCM additional data. Rotation primitives create fresh salt/nonce/ciphertext and increment the revision; the UI/IPC rotation workflow remains a release task.

## Implemented in the current development branch

1. Cryptographic envelope module with key round-trip, wrong-code and tamper rejection, strict format checks, atomic file persistence and two-phase recovery-code rotation. The new envelope is staged under DPAPI and becomes active only after offline export and owner confirmation.
2. First-run enrollment gate: manager must view and re-enter the generated code, export the encrypted offline recovery envelope, and confirm that it was saved before clinic modules unlock.
3. Same-device manager-password recovery: validates the recovery code against the exact key opening the current SQLCipher database; checks SQLite integrity and WAL checkpoint; creates a verified encrypted backup; then changes only the manager password hash and appends an audit event in one SQLite transaction.
4. Recovery audit insertion uses the database's incremental audit API rather than reading and rewriting the full audit ledger.
5. Support fallback request and signed authorization: a separate Ed25519 purpose-bound token is bound to the clinic ID, key revision, device fingerprint, random challenge and short expiry. The challenge is consumed before the password mutation and its consumed-ID ledger is DPAPI protected and excluded from ordinary backup rotation.
6. Full database replacement path issues a fresh recovery envelope for its new database key and forces the owner to enroll the new code before using the clinic.
7. Existing fail-closed startup checks and device lock checks remain in place.

## Support authorization rules

- The support request can be created only while this Windows installation can already open the current database and pass its integrity check.
- The request contains no recovery code or database key. It is a challenge file intended for the authenticated support process.
- The signed token has a dedicated purpose string and cannot be used as a device-unlock token. It is tied to this clinic, envelope revision, device fingerprint and challenge; it expires within 30 minutes after issuance. Manager-password recovery pins the independent Ed25519 key in `electron/clinic-recovery-support-public-key.cjs`, separate from the device-unlock key in `electron/device-security.cjs`. The signing utility refuses to create a token unless the supplied offline private key matches the public key pinned in the app.
- The support private key is kept outside the app and outside customer installations. There is no universal master password or shared secret.
- A token is one-time: the challenge ID is written to a DPAPI-protected consumed ledger before changing the manager credential. If the app crashes after consumption, a new support request is required; clinic data remains intact.

## One-time support challenge backup and revocation

A pending manager-support challenge and its consumed-challenge ledger are authentication state, not clinic records. Device-lock and recovery backups must not include either file, so restoring a snapshot cannot resurrect an unconsumed support challenge. When the manager uses the clinic recovery code directly, the application first records any pending support challenge as consumed and removes the pending request; if that revocation cannot be verified, the password reset stops. The consumed-ID check is idempotent, so a restart between recording consumption and deleting the pending file can safely finish cleanup. Direct-code and signed-support recovery are serialized with recovery-code rotation.

## Old offline bundles after a recovery-code rotation

A recovery-code rotation replaces the active envelope on the current installation and the previous code no longer opens that active envelope. However, a previously exported USB/portable transfer package is a self-contained offline snapshot and cannot be remotely recalled or changed. After rotating the code, export a new transfer package and securely remove old transfer packages and their old recovery codes from USB drives and other storage. On an installation that already knows a newer active revision, the importer refuses a package with an older recovery-envelope revision; a clean, disconnected computer cannot independently know that a newer package exists.

## Provisioning the dedicated manager-recovery signing key

The device-unlock signing key and the manager-password-recovery signing key are separate. Do not reuse the old device-unlock private key for manager recovery.

On a controlled, offline support machine (never on a clinic installation), run the key-pair utility with `DR_RECOVERY_SIGNING_PASSPHRASE` supplied through the approved secret-management method:

```powershell
node tools/create-manager-recovery-keypair.cjs <secure-output-directory>
```

The utility creates `manager-recovery-private.pem` as an encrypted PKCS#8 Ed25519 private key and `manager-recovery-public.pem` as its public key. It refuses to overwrite either file and does not print the private key or its passphrase. Provide only the public key to the release process, replace the public-key pin in `electron/clinic-recovery-support-public-key.cjs`, then verify that the offline private key is accepted by `tools/create-manager-recovery-token.cjs`. Keep the encrypted private key on the controlled offline support machine with a separately protected passphrase and secure backup; never add it to Git, a customer installation, or a clinic data bundle.

The source public-key pin must correspond exactly to the private key held by support before the manager-support recovery flow can issue valid tokens. A failed key match must remain fail-closed.
 
## Not yet complete — commercial release blockers

1. **Cross-device / Windows-reinstall transfer:** transfer package validation, manager export, first-run/storage-recovery import UI and the staged SQLCipher restore path are wired on this branch. Still run real Windows end-to-end tests for fresh install, license activation, new DPAPI profile, wrong code, tampered package, occupied destination, interrupted replacement/rollback and post-transfer data verification.
2. **Recovery-code rotation validation:** run Windows interruption/restart tests at every stage, including after the new envelope is committed but before the enrollment marker and staged file cleanup. The Settings UI, backup, offline export/confirmation and active-envelope replacement are wired, but need full Windows verification.
3. **Full support operations and key custody:** manager recovery now uses a dedicated Ed25519 public key pinned in `electron/clinic-recovery-support-public-key.cjs`; it no longer trusts the device-unlock key. The signing utility verifies that the supplied private key matches this pinned public key before writing a token. A provisioning utility now generates a passphrase-encrypted Ed25519 private key and its matching public key without overwriting existing files. Before release, verify or provision the matching key pair on a controlled offline support machine, pin that public key in the app and ship the matching build, document ownership verification and issuance procedures, test private-key custody/rotation, and establish an auditable support process.
4. **End-to-end Windows tests:** forgot-password reset, wrong code, interrupted writes, corrupted DPAPI key, device-profile change, reinstall, new-device transfer, rollback, support-token replay, and file corruption. Each test must prove patient, treatment, payment, tariff, user and audit data remain intact.
5. Run TypeScript, unit, Electron SQLite smoke and Windows NSIS package tests before merging or publishing. Do not promote the PR while these checks have not actually run and passed.

## Existing protections to preserve

Startup refuses to generate a replacement encryption key when the database exists but its DPAPI key file is missing, checks the persisted-data marker, and refuses a known-empty SQLite store when prior clinic data was recorded. Recovery must preserve these checks and must not route a password reset through full database replacement or portable JSON import.

A failed recovery operation must stop and preserve all source files. No automatic "start fresh" or blank-database fallback is permitted when prior data is detected.
