# 38 — PostgreSQL Host POC Foundation Execution Log v0.1

## 1. Scope

This log records the first implementation increment on `implementation/postgresql-host-poc-20261127`. It is a disposable technical POC. It is not production clinic software, not a clinic database migration, and not permission to change the existing Electron/SQLite installation.

## 2. Source and commit

- Repository: `DarkNightmare325/dr`
- Implementation branch: `implementation/postgresql-host-poc-20261127`
- Audited source baseline inherited from: `6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50` (`1.0.18`)
- POC foundation commit: `ac55abc47d84b21003b68e81bf6650cc2f13aa95`
- Parent analysis commit: `f821aaaff404a877082a8e418e3124d2c68ba1db`

The commit adds 18 files under `host/` plus one GitHub Actions workflow. It does not modify application files, Electron storage code, package manifests at the repository root, SQLite databases, or release artifacts.

## 3. Implemented in this increment

- Separate Node.js Host project pinned to Node 26.13.1 LTS and exact `pg@8.23.1`.
- PostgreSQL connection pool with explicit timeouts, loopback-only database target and disabled TLS only for this local-only disposable POC.
- HTTP health server exposing only `/health/live` and `/health/ready`; rejects LAN/wildcard bind configuration.
- Graceful shutdown and non-sensitive operational diagnostics.
- Explicit checksum-protected, ordered, transactional SQL migration runner with one checked-out client, advisory transaction lock, contiguous version checks and refusal to rewrite applied migrations.
- Disposable-only role provisioning with distinct non-superuser migrator and runtime roles; destructive or migration commands require explicit confirmation and a database name ending `_poc` or `_test`.
- Initial relational foundation schema for clinic identity, users, permission catalogue/grants, business-number counters, audit, idempotency and a concurrency-safe last-active-Manager guard.
- Unit tests and a real PostgreSQL 18.7 GitHub Actions integration workflow.

No insurers, tariffs, appointments, patients or clinical records are seeded.

## 4. Local validation evidence

Environment used: Node.js `v22.16.0` in the isolated tool container. This is below the pinned CI target, so these results are fast syntax/unit checks only.

- `npm run check`: PASS.
- `npm test`: 21 tests total; 20 passed, 0 failed, 1 skipped.
- The single skipped test is the real PostgreSQL integration suite. No PostgreSQL server, Docker runtime or installed `pg` package was available locally.
- Dependency lockfile could not be generated locally because npm registry access timed out. It is not committed; CI is configured to generate and publish a temporary lockfile for review.

## 5. GitHub Actions attempt

- Workflow run: [45905252064](https://github.com/DarkNightmare325/dr/actions/runs/45905252064)
- Commit: `ac55abc47d84b21003b68e81bf6650cc2f13aa95`
- Outcome observed: `failure`.
- Job metadata reported `runner_id = 0`, an empty runner name, and no executed steps. The workflow logs endpoint did not provide a retrievable job log.
- Therefore this attempt failed before a runner executed the workflow. It is not evidence of a failed Node test, failed SQL migration, or failed PostgreSQL integration check. Do not mark PostgreSQL integration as passed or failed from this run.
- To avoid unnecessary Actions usage, do not repeatedly rerun the job until runner provisioning/Actions availability is understood.

## 6. Current POC status

**Foundation source is committed; PostgreSQL execution is NOT VERIFIED.**

The following remain open before POC-1 can be marked verified:

1. Successful pinned dependency installation and lockfile review.
2. Real PostgreSQL 18.7 execution of role provisioning and migration.
3. Integration assertions for manager concurrency, append-only audit, idempotency uniqueness, concurrent number allocation, migration rollback and runtime least privilege.
4. Clean Windows 11 PostgreSQL/Host lifecycle proof.

POC-2 (device enrollment, authentication, session revocation, Host authorization boundary and TLS) has not started. No LAN listener or business API exists in this increment.

## 7. Safety statement

The only modified ref is the dedicated POC implementation branch and documentation branch. The default branch, current clinic application branch, encrypted SQLite v26 files, clinic records, installed software and installer were not modified. No production migration or cutover was run.
