$ErrorActionPreference = 'Stop'

$containerName = 'dr-host-poc-postgres18'
$expectedDatabase = 'dr_host_integration_poc'
$expectedRole = 'dr_host_migrator'

if (-not (Test-Path -LiteralPath './package.json')) {
  throw 'Run this script from the host directory.'
}
if (-not (Test-Path -LiteralPath './.env')) {
  throw 'The host/.env file is missing. Configure the two separate disposable role passwords locally first.'
}

# Read only the two disposable passwords and the local port through the same
# Node .env loader used by Host. Captured values stay in this process and are
# never written to console output or included in command-line arguments.
$secretsJson = & node --import ./src/load-env.mjs --input-type=module -e "process.stdout.write(JSON.stringify({migrator:process.env.DR_HOST_MIGRATOR_PASSWORD||'',runtime:process.env.DR_HOST_RUNTIME_PASSWORD||'',port:process.env.PGPORT||'5432',host:process.env.PGHOST||'127.0.0.1',database:process.env.PGDATABASE||'',user:process.env.PGUSER||'',password:process.env.PGPASSWORD||'',sslMode:process.env.PGSSLMODE||'disable'}))"
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace(($secretsJson -join ''))) {
  throw 'Could not load the local disposable database credentials.'
}
try { $secrets = ($secretsJson -join [Environment]::NewLine) | ConvertFrom-Json }
catch { throw 'The local disposable database configuration could not be parsed.' }

$migratorPassword = [string]$secrets.migrator
$runtimePassword = [string]$secrets.runtime
$backupPasswordOutput = & node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))"
if ($LASTEXITCODE -ne 0) { throw 'Could not generate an ephemeral integration-only Backup role password.' }
$backupPassword = ($backupPasswordOutput -join '').Trim()
$backupPasswordOutput = $null
$originalHost = [string]$secrets.host
$originalDatabase = [string]$secrets.database
$originalUser = [string]$secrets.user
$originalPassword = [string]$secrets.password
$originalSslMode = [string]$secrets.sslMode

if ($originalHost -notin @('127.0.0.1', '::1', 'localhost') -or
    $originalDatabase -notmatch '(?:_poc|_test)$' -or
    $originalSslMode -ne 'disable') {
  throw 'Safety stop: the existing .env must already target a loopback-only disposable _poc/_test database with PGSSLMODE=disable.'
}
if ($originalUser -notin @('dr_host_runtime', 'dr_host_migrator', 'postgres')) {
  throw 'Safety stop: the existing .env database role is not an approved local POC role.'
}
if (($originalUser -eq 'dr_host_runtime' -and $originalPassword -ne $runtimePassword) -or
    ($originalUser -eq 'dr_host_migrator' -and $originalPassword -ne $migratorPassword)) {
  throw 'Safety stop: PGPASSWORD does not match the existing Host role secret. No PostgreSQL role password will be changed.'
}
if ($migratorPassword.Length -lt 24 -or $migratorPassword.Length -gt 256 -or
    $runtimePassword.Length -lt 24 -or $runtimePassword.Length -gt 256 -or
    $backupPassword.Length -lt 24 -or $backupPassword.Length -gt 256 -or
    $migratorPassword -match '\s' -or $runtimePassword -match '\s' -or $backupPassword -match '\s' -or
    $migratorPassword -eq $runtimePassword -or $migratorPassword -eq $backupPassword -or $runtimePassword -eq $backupPassword -or
    $migratorPassword -notmatch '^[\x21-\x7E]+$' -or
    $runtimePassword -notmatch '^[\x21-\x7E]+$' -or
    $backupPassword -notmatch '^[\x21-\x7E]+$') {
  throw 'Migrator, Runtime and ephemeral Backup passwords must be distinct printable ASCII values of 24–256 characters with no whitespace.'
}

$pgPort = 5432
if (-not [string]::IsNullOrWhiteSpace([string]$secrets.port)) {
  if ([string]$secrets.port -notmatch '^\d{1,5}$' -or [int]$secrets.port -lt 1 -or [int]$secrets.port -gt 65535) {
    throw 'PGPORT must be a valid TCP port.'
  }
  $pgPort = [int]$secrets.port
}

# Confirm the one known disposable PostgreSQL container before provisioning.
$containerRunning = & docker inspect --format='{{.State.Running}}' $containerName 2>$null
if ($LASTEXITCODE -ne 0 -or $containerRunning -ne 'true') {
  throw "Docker container '$containerName' is not running. Start the existing POC container; do not create or reset another database."
}

$serverVersion = & docker exec $containerName psql -v ON_ERROR_STOP=1 -U postgres -d postgres -tA -c 'SHOW server_version_num'
if ($LASTEXITCODE -ne 0) { throw 'Could not verify the PostgreSQL server version in the POC container.' }
$serverVersionText = ($serverVersion -join '').Trim()
if ($serverVersionText -notmatch '^18\d{4}$') {
  throw "The POC container must run PostgreSQL 18; detected server_version_num '$serverVersionText'."
}

# Create/update only the two fixed, least-privilege roles and the explicitly
# named disposable integration database. SQL is sent over stdin, not argv.
$migratorSqlLiteral = $migratorPassword.Replace("'", "''")
$runtimeSqlLiteral = $runtimePassword.Replace("'", "''")
$backupSqlLiteral = $backupPassword.Replace("'", "''")
$provisionSql = @'
SELECT format('CREATE ROLE dr_host_migrator WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT', '__MIGRATOR_PASSWORD__')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_migrator');
\gexec
SELECT format('ALTER ROLE dr_host_migrator WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT', '__MIGRATOR_PASSWORD__')
WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_migrator');
\gexec
SELECT format('CREATE ROLE dr_host_runtime WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS', '__RUNTIME_PASSWORD__')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_runtime');
\gexec
SELECT format('ALTER ROLE dr_host_runtime WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS', '__RUNTIME_PASSWORD__')
WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_runtime');
\gexec
SELECT format('CREATE ROLE dr_host_backup WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT BYPASSRLS', '__BACKUP_PASSWORD__')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_backup');
\gexec
SELECT format('ALTER ROLE dr_host_backup WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT BYPASSRLS', '__BACKUP_PASSWORD__')
WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_backup');
\gexec
DO $backup_memberships$
DECLARE
  parent_role TEXT;
  member_role TEXT;
BEGIN
  FOR parent_role IN
    SELECT parent.rolname
    FROM pg_auth_members membership
    JOIN pg_roles member ON member.oid = membership.member
    JOIN pg_roles parent ON parent.oid = membership.roleid
    WHERE member.rolname = 'dr_host_backup'
  LOOP
    EXECUTE format('REVOKE %I FROM dr_host_backup', parent_role);
  END LOOP;
  FOR member_role IN
    SELECT member.rolname
    FROM pg_auth_members membership
    JOIN pg_roles member ON member.oid = membership.member
    JOIN pg_roles parent ON parent.oid = membership.roleid
    WHERE parent.rolname = 'dr_host_backup'
  LOOP
    EXECUTE format('REVOKE dr_host_backup FROM %I', member_role);
  END LOOP;
END
$backup_memberships$;
ALTER ROLE dr_host_backup SET default_transaction_read_only = on;
SELECT 'CREATE DATABASE dr_host_integration_poc OWNER postgres'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'dr_host_integration_poc');
\gexec
'@
$provisionSql = $provisionSql.Replace('__MIGRATOR_PASSWORD__', $migratorSqlLiteral)
$provisionSql = $provisionSql.Replace('__RUNTIME_PASSWORD__', $runtimeSqlLiteral)
$provisionSql = $provisionSql.Replace('__BACKUP_PASSWORD__', $backupSqlLiteral)
$provisionSql | & docker exec -i $containerName psql -v ON_ERROR_STOP=1 -U postgres -d postgres | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not provision the isolated PostgreSQL integration roles/database.' }

# The test is allowed to drop/recreate only these two application schemas in
# dr_host_integration_poc. Take schema ownership as migrator so repeat runs
# are deterministic even if an earlier POC run created them as postgres.
$databaseSql = @'
REVOKE CONNECT, TEMPORARY ON DATABASE dr_host_integration_poc FROM PUBLIC;
GRANT CONNECT ON DATABASE dr_host_integration_poc TO dr_host_migrator, dr_host_runtime, dr_host_backup;
GRANT CREATE ON DATABASE dr_host_integration_poc TO dr_host_migrator;
REVOKE CREATE, TEMPORARY ON DATABASE dr_host_integration_poc FROM dr_host_runtime, dr_host_backup;
CREATE SCHEMA IF NOT EXISTS dr AUTHORIZATION dr_host_migrator;
CREATE SCHEMA IF NOT EXISTS dr_meta AUTHORIZATION dr_host_migrator;
ALTER SCHEMA dr OWNER TO dr_host_migrator;
ALTER SCHEMA dr_meta OWNER TO dr_host_migrator;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA dr, dr_meta, public FROM dr_host_backup;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA dr, dr_meta, public FROM dr_host_backup;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA dr, dr_meta, public FROM dr_host_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator REVOKE ALL ON TABLES FROM dr_host_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator REVOKE ALL ON SEQUENCES FROM dr_host_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA dr REVOKE ALL ON TABLES FROM dr_host_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA dr_meta REVOKE ALL ON TABLES FROM dr_host_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA dr REVOKE ALL ON SEQUENCES FROM dr_host_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA dr_meta REVOKE ALL ON SEQUENCES FROM dr_host_backup;
GRANT USAGE ON SCHEMA dr, dr_meta, public TO dr_host_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA dr, dr_meta, public TO dr_host_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA dr, dr_meta, public TO dr_host_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA dr GRANT SELECT ON TABLES TO dr_host_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA dr_meta GRANT SELECT ON TABLES TO dr_host_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA dr GRANT SELECT ON SEQUENCES TO dr_host_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA dr_meta GRANT SELECT ON SEQUENCES TO dr_host_backup;
'@
& docker exec $containerName psql -v ON_ERROR_STOP=1 -U postgres -d $expectedDatabase -c $databaseSql
if ($LASTEXITCODE -ne 0) { throw 'Could not apply the restricted integration-database privileges.' }

# Save and temporarily override only this PowerShell process. The ordinary
# host/.env file and the dr_host_poc runtime target are never rewritten.
$environmentNames = @(
  'PGHOST','PGPORT','PGDATABASE','PGUSER','PGPASSWORD','PGSSLMODE',
  'DR_HOST_RUNTIME_PASSWORD','DR_HOST_BACKUP_PASSWORD','DR_RUN_POSTGRES_TESTS','DR_PG_DISPOSABLE_CONFIRM'
)
$previousEnvironment = @{}
foreach ($name in $environmentNames) {
  $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

try {
  $env:PGHOST = '127.0.0.1'
  $env:PGPORT = [string]$pgPort
  $env:PGDATABASE = $expectedDatabase
  $env:PGUSER = $expectedRole
  $env:PGPASSWORD = $migratorPassword
  $env:PGSSLMODE = 'disable'
  $env:DR_HOST_RUNTIME_PASSWORD = $runtimePassword
  $env:DR_HOST_BACKUP_PASSWORD = $backupPassword

  $targetJson = & node --import ./src/load-env.mjs ./scripts/print-postgres-target.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Could not load the isolated PostgreSQL integration configuration.' }
  $target = ($targetJson -join [Environment]::NewLine) | ConvertFrom-Json
  if ($target.database -ne $expectedDatabase -or $target.user -ne $expectedRole -or
      $target.host -ne '127.0.0.1' -or [int]$target.port -ne $pgPort) {
    throw 'Safety stop: the effective test connection does not match the fixed loopback integration target.'
  }
  Write-Host "Verified isolated test target: $($target.user)@$($target.host):$($target.port)/$($target.database)"

  if (-not (Test-Path -LiteralPath './node_modules/pg')) {
    Write-Host 'Installing the pinned Host dependencies...'
    & npm install --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Host dependency installation failed.' }
  }

  Remove-Item Env:DR_RUN_POSTGRES_TESTS -ErrorAction SilentlyContinue
  Remove-Item Env:DR_PG_DISPOSABLE_CONFIRM -ErrorAction SilentlyContinue

  Write-Host ([Environment]::NewLine + '[1/4] Syntax and configuration checks')
  & npm run check
  if ($LASTEXITCODE -ne 0) { throw 'Host syntax/configuration checks failed.' }

  Write-Host ([Environment]::NewLine + '[2/4] Windows service wrapper and installer syntax (no service installation)')
  & npm run check:windows-service
  if ($LASTEXITCODE -ne 0) { throw 'Windows Host service source checks failed.' }

  Write-Host ([Environment]::NewLine + '[3/4] Unit tests')
  & npm test
  if ($LASTEXITCODE -ne 0) { throw 'Host unit tests failed.' }

  Write-Host ([Environment]::NewLine + '[4/4] PostgreSQL 18 integration tests (dedicated disposable database only)')
  $env:DR_RUN_POSTGRES_TESTS = '1'
  $env:DR_PG_DISPOSABLE_CONFIRM = 'YES'
  & npm run test:postgres
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL integration tests failed.' }

  Write-Host ([Environment]::NewLine + 'SUCCESS: all local Host checks and PostgreSQL integration tests passed.')
}
finally {
  foreach ($name in $environmentNames) {
    [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process')
  }
}
 -or
    $runtimePassword -notmatch '^[\x21-\x7E]+
}

$pgPort = 5432
if (-not [string]::IsNullOrWhiteSpace([string]$secrets.port)) {
  if ([string]$secrets.port -notmatch '^\d{1,5}$' -or [int]$secrets.port -lt 1 -or [int]$secrets.port -gt 65535) {
    throw 'PGPORT must be a valid TCP port.'
  }
  $pgPort = [int]$secrets.port
}

# Confirm the one known disposable PostgreSQL container before provisioning.
$containerRunning = & docker inspect --format='{{.State.Running}}' $containerName 2>$null
if ($LASTEXITCODE -ne 0 -or $containerRunning -ne 'true') {
  throw "Docker container '$containerName' is not running. Start the existing POC container; do not create or reset another database."
}

$serverVersion = & docker exec $containerName psql -v ON_ERROR_STOP=1 -U postgres -d postgres -tA -c 'SHOW server_version_num'
if ($LASTEXITCODE -ne 0) { throw 'Could not verify the PostgreSQL server version in the POC container.' }
$serverVersionText = ($serverVersion -join '').Trim()
if ($serverVersionText -notmatch '^18\d{4}$') {
  throw "The POC container must run PostgreSQL 18; detected server_version_num '$serverVersionText'."
}

# Create/update only the two fixed, least-privilege roles and the explicitly
# named disposable integration database. SQL is sent over stdin, not argv.
$migratorSqlLiteral = $migratorPassword.Replace("'", "''")
$runtimeSqlLiteral = $runtimePassword.Replace("'", "''")
$provisionSql = @'
SELECT format('CREATE ROLE dr_host_migrator WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT', '__MIGRATOR_PASSWORD__')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_migrator');
\gexec
SELECT format('ALTER ROLE dr_host_migrator WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT', '__MIGRATOR_PASSWORD__')
WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_migrator');
\gexec
SELECT format('CREATE ROLE dr_host_runtime WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS', '__RUNTIME_PASSWORD__')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_runtime');
\gexec
SELECT format('ALTER ROLE dr_host_runtime WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS', '__RUNTIME_PASSWORD__')
WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_runtime');
\gexec
SELECT 'CREATE DATABASE dr_host_integration_poc OWNER postgres'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'dr_host_integration_poc');
\gexec
'@
$provisionSql = $provisionSql.Replace('__MIGRATOR_PASSWORD__', $migratorSqlLiteral)
$provisionSql = $provisionSql.Replace('__RUNTIME_PASSWORD__', $runtimeSqlLiteral)
$provisionSql | & docker exec -i $containerName psql -v ON_ERROR_STOP=1 -U postgres -d postgres | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not provision the isolated PostgreSQL integration roles/database.' }

# The test is allowed to drop/recreate only these two application schemas in
# dr_host_integration_poc. Take schema ownership as migrator so repeat runs
# are deterministic even if an earlier POC run created them as postgres.
$databaseSql = @'
REVOKE CONNECT, TEMPORARY ON DATABASE dr_host_integration_poc FROM PUBLIC;
GRANT CONNECT ON DATABASE dr_host_integration_poc TO dr_host_migrator, dr_host_runtime;
GRANT CREATE ON DATABASE dr_host_integration_poc TO dr_host_migrator;
REVOKE CREATE ON DATABASE dr_host_integration_poc FROM dr_host_runtime;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
DO $schema_owner$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'dr') THEN
    EXECUTE 'ALTER SCHEMA dr OWNER TO dr_host_migrator';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'dr_meta') THEN
    EXECUTE 'ALTER SCHEMA dr_meta OWNER TO dr_host_migrator';
  END IF;
END;
$schema_owner$;
'@
& docker exec $containerName psql -v ON_ERROR_STOP=1 -U postgres -d $expectedDatabase -c $databaseSql
if ($LASTEXITCODE -ne 0) { throw 'Could not apply the restricted integration-database privileges.' }

# Save and temporarily override only this PowerShell process. The ordinary
# host/.env file and the dr_host_poc runtime target are never rewritten.
$environmentNames = @(
  'PGHOST','PGPORT','PGDATABASE','PGUSER','PGPASSWORD','PGSSLMODE',
  'DR_HOST_RUNTIME_PASSWORD','DR_RUN_POSTGRES_TESTS','DR_PG_DISPOSABLE_CONFIRM'
)
$previousEnvironment = @{}
foreach ($name in $environmentNames) {
  $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

try {
  $env:PGHOST = '127.0.0.1'
  $env:PGPORT = [string]$pgPort
  $env:PGDATABASE = $expectedDatabase
  $env:PGUSER = $expectedRole
  $env:PGPASSWORD = $migratorPassword
  $env:PGSSLMODE = 'disable'
  $env:DR_HOST_RUNTIME_PASSWORD = $runtimePassword

  $targetJson = & node --import ./src/load-env.mjs ./scripts/print-postgres-target.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Could not load the isolated PostgreSQL integration configuration.' }
  $target = ($targetJson -join [Environment]::NewLine) | ConvertFrom-Json
  if ($target.database -ne $expectedDatabase -or $target.user -ne $expectedRole -or
      $target.host -ne '127.0.0.1' -or [int]$target.port -ne $pgPort) {
    throw 'Safety stop: the effective test connection does not match the fixed loopback integration target.'
  }
  Write-Host "Verified isolated test target: $($target.user)@$($target.host):$($target.port)/$($target.database)"

  if (-not (Test-Path -LiteralPath './node_modules/pg')) {
    Write-Host 'Installing the pinned Host dependencies...'
    & npm install --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Host dependency installation failed.' }
  }

  Remove-Item Env:DR_RUN_POSTGRES_TESTS -ErrorAction SilentlyContinue
  Remove-Item Env:DR_PG_DISPOSABLE_CONFIRM -ErrorAction SilentlyContinue

  Write-Host ([Environment]::NewLine + '[1/4] Syntax and configuration checks')
  & npm run check
  if ($LASTEXITCODE -ne 0) { throw 'Host syntax/configuration checks failed.' }

  Write-Host ([Environment]::NewLine + '[2/4] Windows service wrapper and installer syntax (no service installation)')
  & npm run check:windows-service
  if ($LASTEXITCODE -ne 0) { throw 'Windows Host service source checks failed.' }

  Write-Host ([Environment]::NewLine + '[3/4] Unit tests')
  & npm test
  if ($LASTEXITCODE -ne 0) { throw 'Host unit tests failed.' }

  Write-Host ([Environment]::NewLine + '[4/4] PostgreSQL 18 integration tests (dedicated disposable database only)')
  $env:DR_RUN_POSTGRES_TESTS = '1'
  $env:DR_PG_DISPOSABLE_CONFIRM = 'YES'
  & npm run test:postgres
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL integration tests failed.' }

  Write-Host ([Environment]::NewLine + 'SUCCESS: all local Host checks and PostgreSQL integration tests passed.')
}
finally {
  foreach ($name in $environmentNames) {
    [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process')
  }
}
 -or $backupPassword -notmatch '^[\x21-\x7E]+
}

$pgPort = 5432
if (-not [string]::IsNullOrWhiteSpace([string]$secrets.port)) {
  if ([string]$secrets.port -notmatch '^\d{1,5}$' -or [int]$secrets.port -lt 1 -or [int]$secrets.port -gt 65535) {
    throw 'PGPORT must be a valid TCP port.'
  }
  $pgPort = [int]$secrets.port
}

# Confirm the one known disposable PostgreSQL container before provisioning.
$containerRunning = & docker inspect --format='{{.State.Running}}' $containerName 2>$null
if ($LASTEXITCODE -ne 0 -or $containerRunning -ne 'true') {
  throw "Docker container '$containerName' is not running. Start the existing POC container; do not create or reset another database."
}

$serverVersion = & docker exec $containerName psql -v ON_ERROR_STOP=1 -U postgres -d postgres -tA -c 'SHOW server_version_num'
if ($LASTEXITCODE -ne 0) { throw 'Could not verify the PostgreSQL server version in the POC container.' }
$serverVersionText = ($serverVersion -join '').Trim()
if ($serverVersionText -notmatch '^18\d{4}$') {
  throw "The POC container must run PostgreSQL 18; detected server_version_num '$serverVersionText'."
}

# Create/update only the two fixed, least-privilege roles and the explicitly
# named disposable integration database. SQL is sent over stdin, not argv.
$migratorSqlLiteral = $migratorPassword.Replace("'", "''")
$runtimeSqlLiteral = $runtimePassword.Replace("'", "''")
$provisionSql = @'
SELECT format('CREATE ROLE dr_host_migrator WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT', '__MIGRATOR_PASSWORD__')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_migrator');
\gexec
SELECT format('ALTER ROLE dr_host_migrator WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT', '__MIGRATOR_PASSWORD__')
WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_migrator');
\gexec
SELECT format('CREATE ROLE dr_host_runtime WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS', '__RUNTIME_PASSWORD__')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_runtime');
\gexec
SELECT format('ALTER ROLE dr_host_runtime WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS', '__RUNTIME_PASSWORD__')
WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_runtime');
\gexec
SELECT 'CREATE DATABASE dr_host_integration_poc OWNER postgres'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'dr_host_integration_poc');
\gexec
'@
$provisionSql = $provisionSql.Replace('__MIGRATOR_PASSWORD__', $migratorSqlLiteral)
$provisionSql = $provisionSql.Replace('__RUNTIME_PASSWORD__', $runtimeSqlLiteral)
$provisionSql | & docker exec -i $containerName psql -v ON_ERROR_STOP=1 -U postgres -d postgres | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not provision the isolated PostgreSQL integration roles/database.' }

# The test is allowed to drop/recreate only these two application schemas in
# dr_host_integration_poc. Take schema ownership as migrator so repeat runs
# are deterministic even if an earlier POC run created them as postgres.
$databaseSql = @'
REVOKE CONNECT, TEMPORARY ON DATABASE dr_host_integration_poc FROM PUBLIC;
GRANT CONNECT ON DATABASE dr_host_integration_poc TO dr_host_migrator, dr_host_runtime;
GRANT CREATE ON DATABASE dr_host_integration_poc TO dr_host_migrator;
REVOKE CREATE ON DATABASE dr_host_integration_poc FROM dr_host_runtime;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
DO $schema_owner$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'dr') THEN
    EXECUTE 'ALTER SCHEMA dr OWNER TO dr_host_migrator';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'dr_meta') THEN
    EXECUTE 'ALTER SCHEMA dr_meta OWNER TO dr_host_migrator';
  END IF;
END;
$schema_owner$;
'@
& docker exec $containerName psql -v ON_ERROR_STOP=1 -U postgres -d $expectedDatabase -c $databaseSql
if ($LASTEXITCODE -ne 0) { throw 'Could not apply the restricted integration-database privileges.' }

# Save and temporarily override only this PowerShell process. The ordinary
# host/.env file and the dr_host_poc runtime target are never rewritten.
$environmentNames = @(
  'PGHOST','PGPORT','PGDATABASE','PGUSER','PGPASSWORD','PGSSLMODE',
  'DR_HOST_RUNTIME_PASSWORD','DR_RUN_POSTGRES_TESTS','DR_PG_DISPOSABLE_CONFIRM'
)
$previousEnvironment = @{}
foreach ($name in $environmentNames) {
  $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

try {
  $env:PGHOST = '127.0.0.1'
  $env:PGPORT = [string]$pgPort
  $env:PGDATABASE = $expectedDatabase
  $env:PGUSER = $expectedRole
  $env:PGPASSWORD = $migratorPassword
  $env:PGSSLMODE = 'disable'
  $env:DR_HOST_RUNTIME_PASSWORD = $runtimePassword

  $targetJson = & node --import ./src/load-env.mjs ./scripts/print-postgres-target.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Could not load the isolated PostgreSQL integration configuration.' }
  $target = ($targetJson -join [Environment]::NewLine) | ConvertFrom-Json
  if ($target.database -ne $expectedDatabase -or $target.user -ne $expectedRole -or
      $target.host -ne '127.0.0.1' -or [int]$target.port -ne $pgPort) {
    throw 'Safety stop: the effective test connection does not match the fixed loopback integration target.'
  }
  Write-Host "Verified isolated test target: $($target.user)@$($target.host):$($target.port)/$($target.database)"

  if (-not (Test-Path -LiteralPath './node_modules/pg')) {
    Write-Host 'Installing the pinned Host dependencies...'
    & npm install --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Host dependency installation failed.' }
  }

  Remove-Item Env:DR_RUN_POSTGRES_TESTS -ErrorAction SilentlyContinue
  Remove-Item Env:DR_PG_DISPOSABLE_CONFIRM -ErrorAction SilentlyContinue

  Write-Host ([Environment]::NewLine + '[1/4] Syntax and configuration checks')
  & npm run check
  if ($LASTEXITCODE -ne 0) { throw 'Host syntax/configuration checks failed.' }

  Write-Host ([Environment]::NewLine + '[2/4] Windows service wrapper and installer syntax (no service installation)')
  & npm run check:windows-service
  if ($LASTEXITCODE -ne 0) { throw 'Windows Host service source checks failed.' }

  Write-Host ([Environment]::NewLine + '[3/4] Unit tests')
  & npm test
  if ($LASTEXITCODE -ne 0) { throw 'Host unit tests failed.' }

  Write-Host ([Environment]::NewLine + '[4/4] PostgreSQL 18 integration tests (dedicated disposable database only)')
  $env:DR_RUN_POSTGRES_TESTS = '1'
  $env:DR_PG_DISPOSABLE_CONFIRM = 'YES'
  & npm run test:postgres
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL integration tests failed.' }

  Write-Host ([Environment]::NewLine + 'SUCCESS: all local Host checks and PostgreSQL integration tests passed.')
}
finally {
  foreach ($name in $environmentNames) {
    [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process')
  }
}
) {
  throw 'Migrator, Runtime and ephemeral Backup passwords must be distinct printable ASCII values of 24–256 characters with no whitespace.'
}

$pgPort = 5432
if (-not [string]::IsNullOrWhiteSpace([string]$secrets.port)) {
  if ([string]$secrets.port -notmatch '^\d{1,5}$' -or [int]$secrets.port -lt 1 -or [int]$secrets.port -gt 65535) {
    throw 'PGPORT must be a valid TCP port.'
  }
  $pgPort = [int]$secrets.port
}

# Confirm the one known disposable PostgreSQL container before provisioning.
$containerRunning = & docker inspect --format='{{.State.Running}}' $containerName 2>$null
if ($LASTEXITCODE -ne 0 -or $containerRunning -ne 'true') {
  throw "Docker container '$containerName' is not running. Start the existing POC container; do not create or reset another database."
}

$serverVersion = & docker exec $containerName psql -v ON_ERROR_STOP=1 -U postgres -d postgres -tA -c 'SHOW server_version_num'
if ($LASTEXITCODE -ne 0) { throw 'Could not verify the PostgreSQL server version in the POC container.' }
$serverVersionText = ($serverVersion -join '').Trim()
if ($serverVersionText -notmatch '^18\d{4}$') {
  throw "The POC container must run PostgreSQL 18; detected server_version_num '$serverVersionText'."
}

# Create/update only the two fixed, least-privilege roles and the explicitly
# named disposable integration database. SQL is sent over stdin, not argv.
$migratorSqlLiteral = $migratorPassword.Replace("'", "''")
$runtimeSqlLiteral = $runtimePassword.Replace("'", "''")
$provisionSql = @'
SELECT format('CREATE ROLE dr_host_migrator WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT', '__MIGRATOR_PASSWORD__')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_migrator');
\gexec
SELECT format('ALTER ROLE dr_host_migrator WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT', '__MIGRATOR_PASSWORD__')
WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_migrator');
\gexec
SELECT format('CREATE ROLE dr_host_runtime WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS', '__RUNTIME_PASSWORD__')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_runtime');
\gexec
SELECT format('ALTER ROLE dr_host_runtime WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS', '__RUNTIME_PASSWORD__')
WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dr_host_runtime');
\gexec
SELECT 'CREATE DATABASE dr_host_integration_poc OWNER postgres'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'dr_host_integration_poc');
\gexec
'@
$provisionSql = $provisionSql.Replace('__MIGRATOR_PASSWORD__', $migratorSqlLiteral)
$provisionSql = $provisionSql.Replace('__RUNTIME_PASSWORD__', $runtimeSqlLiteral)
$provisionSql | & docker exec -i $containerName psql -v ON_ERROR_STOP=1 -U postgres -d postgres | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not provision the isolated PostgreSQL integration roles/database.' }

# The test is allowed to drop/recreate only these two application schemas in
# dr_host_integration_poc. Take schema ownership as migrator so repeat runs
# are deterministic even if an earlier POC run created them as postgres.
$databaseSql = @'
REVOKE CONNECT, TEMPORARY ON DATABASE dr_host_integration_poc FROM PUBLIC;
GRANT CONNECT ON DATABASE dr_host_integration_poc TO dr_host_migrator, dr_host_runtime;
GRANT CREATE ON DATABASE dr_host_integration_poc TO dr_host_migrator;
REVOKE CREATE ON DATABASE dr_host_integration_poc FROM dr_host_runtime;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
DO $schema_owner$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'dr') THEN
    EXECUTE 'ALTER SCHEMA dr OWNER TO dr_host_migrator';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'dr_meta') THEN
    EXECUTE 'ALTER SCHEMA dr_meta OWNER TO dr_host_migrator';
  END IF;
END;
$schema_owner$;
'@
& docker exec $containerName psql -v ON_ERROR_STOP=1 -U postgres -d $expectedDatabase -c $databaseSql
if ($LASTEXITCODE -ne 0) { throw 'Could not apply the restricted integration-database privileges.' }

# Save and temporarily override only this PowerShell process. The ordinary
# host/.env file and the dr_host_poc runtime target are never rewritten.
$environmentNames = @(
  'PGHOST','PGPORT','PGDATABASE','PGUSER','PGPASSWORD','PGSSLMODE',
  'DR_HOST_RUNTIME_PASSWORD','DR_RUN_POSTGRES_TESTS','DR_PG_DISPOSABLE_CONFIRM'
)
$previousEnvironment = @{}
foreach ($name in $environmentNames) {
  $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

try {
  $env:PGHOST = '127.0.0.1'
  $env:PGPORT = [string]$pgPort
  $env:PGDATABASE = $expectedDatabase
  $env:PGUSER = $expectedRole
  $env:PGPASSWORD = $migratorPassword
  $env:PGSSLMODE = 'disable'
  $env:DR_HOST_RUNTIME_PASSWORD = $runtimePassword

  $targetJson = & node --import ./src/load-env.mjs ./scripts/print-postgres-target.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Could not load the isolated PostgreSQL integration configuration.' }
  $target = ($targetJson -join [Environment]::NewLine) | ConvertFrom-Json
  if ($target.database -ne $expectedDatabase -or $target.user -ne $expectedRole -or
      $target.host -ne '127.0.0.1' -or [int]$target.port -ne $pgPort) {
    throw 'Safety stop: the effective test connection does not match the fixed loopback integration target.'
  }
  Write-Host "Verified isolated test target: $($target.user)@$($target.host):$($target.port)/$($target.database)"

  if (-not (Test-Path -LiteralPath './node_modules/pg')) {
    Write-Host 'Installing the pinned Host dependencies...'
    & npm install --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Host dependency installation failed.' }
  }

  Remove-Item Env:DR_RUN_POSTGRES_TESTS -ErrorAction SilentlyContinue
  Remove-Item Env:DR_PG_DISPOSABLE_CONFIRM -ErrorAction SilentlyContinue

  Write-Host ([Environment]::NewLine + '[1/4] Syntax and configuration checks')
  & npm run check
  if ($LASTEXITCODE -ne 0) { throw 'Host syntax/configuration checks failed.' }

  Write-Host ([Environment]::NewLine + '[2/4] Windows service wrapper and installer syntax (no service installation)')
  & npm run check:windows-service
  if ($LASTEXITCODE -ne 0) { throw 'Windows Host service source checks failed.' }

  Write-Host ([Environment]::NewLine + '[3/4] Unit tests')
  & npm test
  if ($LASTEXITCODE -ne 0) { throw 'Host unit tests failed.' }

  Write-Host ([Environment]::NewLine + '[4/4] PostgreSQL 18 integration tests (dedicated disposable database only)')
  $env:DR_RUN_POSTGRES_TESTS = '1'
  $env:DR_PG_DISPOSABLE_CONFIRM = 'YES'
  & npm run test:postgres
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL integration tests failed.' }

  Write-Host ([Environment]::NewLine + 'SUCCESS: all local Host checks and PostgreSQL integration tests passed.')
}
finally {
  foreach ($name in $environmentNames) {
    [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process')
  }
}
