# DR Clinic Host — disposable POC

This is a separate Node.js service project. It does not replace or import the current Electron/SQLite storage path.

## Pinned POC baseline

- Node.js 26.13.1 LTS (the pinned CI and local runtime target)
- PostgreSQL 18.7
- `pg` 8.23.1

These are POC pins and must be reviewed before a production release.

## Safety boundary

- HTTP binds to `127.0.0.1` only. Identity routes are local disposable POC routes; LAN exposure remains blocked until TLS, certificate trust and request-level device proof are implemented.
- PostgreSQL is also restricted to a loopback endpoint. No database credentials are exposed to Electron or a client.
- The service exposes `/health/live`, `/health/ready`, and the limited disposable identity routes documented below. It has no patient endpoints, business commands, clinic-data paths or production login ceremony.
- Database migrations are a separate explicit command; the server never runs DDL at startup.
- Use only disposable databases and synthetic data. Never point this POC at a clinic database.

## Environment

Required variables: `PGDATABASE`, `PGUSER`, and `PGPASSWORD`. Use separate PostgreSQL identities: `dr_host_migrator` for schema migrations and `dr_host_runtime` for the Host process.

Role provisioning also requires `DR_HOST_MIGRATOR_PASSWORD` and `DR_HOST_RUNTIME_PASSWORD`. Optional variables: `PGHOST` (default `127.0.0.1`), `PGPORT` (default `5432`), `DR_HOST_BIND_ADDRESS` (default `127.0.0.1`), `DR_HOST_PORT` (default `48321`), `DR_PG_POOL_MAX` (default `10`), `DR_PG_CONNECT_TIMEOUT_MS` (default `3000`), `DR_PG_STATEMENT_TIMEOUT_MS` (default `5000`).

`PGHOST` must be `127.0.0.1`, `::1`, or `localhost`; `PGDATABASE` must end in `_poc` or `_test` for migrations/integration tests; `PGSSLMODE` must be `disable` because this POC connects only to loopback PostgreSQL. TLS for client-to-Host traffic is a later, mandatory milestone before any LAN exposure.

## POC-2 identity primitives and loopback API

The disposable POC now includes:
- scrypt password-hash creation/verification with fixed versioned parameters;
- 256-bit opaque session tokens; only SHA-256 token hashes are persisted;
- Ed25519 device-key generation, fingerprinting and one-time challenge proof;
- Manager-issued, short-lived enrollment challenges; only the challenge hash is stored;
- device enrollment, active-device/session binding, session expiry and device/session revocation;
- account `auth_version` checks so incrementing the version invalidates older sessions;
- a versioned loopback HTTP identity API:
  - `POST /api/v1/auth/device-challenge` — requires `X-DR-Device-ID`;
  - `POST /api/v1/auth/login` — password plus a fresh signed device challenge;
  - `GET /api/v1/auth/session` — bearer session bound to `X-DR-Device-ID`;
  - `POST /api/v1/auth/logout` — revokes only the current session;
  - `POST /api/v1/devices/enrollment-challenges` — Manager session creates a new device challenge;
  - `POST /api/v1/devices/enroll` — completes enrollment using the candidate device's proof;
  - `POST /api/v1/devices/{deviceId}/revoke` — Manager session revokes a device and its sessions.

The API never accepts a Manager/actor ID as authority from the request body. Protected routes derive the actor from the authenticated PostgreSQL session. JSON bodies are bounded to 24 KiB; unexpected fields, invalid JSON, unsupported content encodings and non-JSON bodies fail closed.

Every request from an already-enrolled device to the identity API (including login and session checks) must also carry an Ed25519 request signature. The signature binds the device ID, HTTP method, request path, a Unix-millisecond timestamp, a fresh 128-bit nonce and the SHA-256 digest of the exact raw request body. The Host verifies the enrolled device's public key and consumes the nonce through a database function; the Runtime role cannot read, alter or delete the replay ledger directly. Timestamps outside a 60-second clock-skew window, modified request bodies, missing proofs and replayed nonces fail closed. Completing a Manager-approved, short-lived enrollment challenge is the only route exempt from an enrolled-device request signature; the one-time challenge itself must be signed by the new device key.

Request signatures provide device authenticity, request integrity and replay resistance. They do **not** encrypt traffic. The current Host listener is still plain HTTP on loopback only; do not expose it to a LAN or public network. HTTPS with pinned Host trust, TLS certificate lifecycle and protected service identity are still required.

**This remains a local disposable POC, not a production login or LAN security system.** Windows DPAPI current-user protection and first-Manager/first-device bootstrap are implemented for local POC use, but there is no TLS/mTLS listener, Host certificate provisioning/rotation, refresh-token rotation, Windows service supervision or Electron Client integration. The Host must remain loopback-only and must not be exposed to the LAN. The API must not be used with clinic data or production credentials.

## First-run Manager/device bootstrap (disposable POC)

After creating an empty disposable database and applying the Host migrations, run `npm run bootstrap:poc` from an interactive Windows PowerShell terminal with:
- `PGDATABASE` set to the new empty database name ending in `_poc` or `_test`;
- `PGUSER=dr_host_migrator` and `PGPASSWORD` set to the local migration-role password.

The command asks for the initial Manager username/display name and prompts for a password twice without echoing it. It creates the clinic identity, first active Manager and first enrolled device in one PostgreSQL transaction. It refuses a non-empty clinic database and cannot be rerun to replace an existing Manager.

The first device's Ed25519 private key is protected with Windows DPAPI using the current interactive Windows user scope and saved under `%LOCALAPPDATA%\DR Clinic\Device\device-identity.json`. Only its public key/fingerprint is stored in PostgreSQL. Do not delete the Windows user profile or the protected identity file before enrolling a replacement device. The file is not portable to a different Windows user account.

This is still a local POC bootstrap. It is not a production installer or recovery procedure. Do not run it against the dedicated integration test database or any database containing clinic records.

## Commands

From this directory, copy `.env.example` to `.env` and set long, different local disposable passwords. After creating a fresh local database named `dr_host_poc`, run:

```powershell
npm install
npm run check
npm test
$env:DR_PG_DISPOSABLE_CONFIRM='YES'
# Provision with a local PostgreSQL administrator connection.
$env:PGUSER='postgres'
$env:PGPASSWORD='your-local-postgres-admin-password'
npm run provision:poc
# Apply schema using the limited migration identity.
$env:PGUSER='dr_host_migrator'
$env:PGPASSWORD=$env:DR_HOST_MIGRATOR_PASSWORD
npm run migrate
# Run the service with the limited runtime identity.
$env:PGUSER='dr_host_runtime'
$env:PGPASSWORD=$env:DR_HOST_RUNTIME_PASSWORD
npm start
```

The migration command requires an explicit disposable-database confirmation and a database name ending in `_poc` or `_test`; this is an intentional guard against accidentally migrating live clinic data. The migrator role receives database CREATE so it can create/replace migration-owned schemas in the disposable database. The runtime role receives database CONNECT and schema USAGE only; it cannot create schemas/tables or read business tables until a later command-specific privilege migration grants the minimum required access. The migration metadata is stored in the separate `dr_meta` schema owned by the migration role. Migrations are checksummed and applied in one transaction while holding a PostgreSQL advisory lock. Editing an already-applied migration causes the runner to stop rather than rewriting history.

## CI and validation boundary

The `PostgreSQL Host POC` workflow runs the unit suite and a real PostgreSQL 18.7 integration suite against a disposable GitHub Actions service. It does not publish an installer or touch any clinic environment. The package pins the direct `pg` dependency exactly. CI creates a lockfile, verifies the install with `npm ci`, and publishes the generated lockfile as a short-lived artifact for source review; that lockfile must still be committed and reviewed before this Host dependency set is considered reproducible or ready for production.


## Run PostgreSQL integration tests locally without GitHub Actions

GitHub Actions is optional for this disposable POC. If hosted runners are unavailable, use the existing local PostgreSQL 18 Docker container and run the full validation from Windows PowerShell:

```powershell
npm run test:postgres:local
```

Run it from the host directory. The script verifies that the .env file points to the loopback PostgreSQL endpoint, database dr_host_integration_poc, and role dr_host_migrator; it refuses any other target. It applies the minimum database-level privileges to the two POC roles, then runs syntax checks, unit tests, and the PostgreSQL integration suite. The integration suite recreates only the dr and dr_meta schemas in that explicitly disposable database. It does not touch dr_host_poc or any clinic data. No GitHub Actions minutes or paid hosted runner are required.
