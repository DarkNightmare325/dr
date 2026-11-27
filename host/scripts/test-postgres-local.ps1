$ErrorActionPreference = 'Stop'

$containerName = 'dr-host-poc-postgres18'
$expectedDatabase = 'dr_host_integration_poc'
$expectedRole = 'dr_host_migrator'

if (-not (Test-Path -LiteralPath './package.json')) {
  throw 'Run this script from the host directory.'
}
if (-not (Test-Path -LiteralPath './.env')) {
  throw 'The host/.env file is missing. Do not paste its contents; configure it locally first.'
}

# Verify the exact target from the same .env loader used by the Node tests.
$targetJson = & node --import ./src/load-env.mjs ./scripts/print-postgres-target.mjs
if ($LASTEXITCODE -ne 0) { throw 'Could not load the local PostgreSQL configuration.' }
$target = $targetJson | ConvertFrom-Json
if ($target.database -ne $expectedDatabase -or $target.user -ne $expectedRole -or $target.host -notin @('127.0.0.1', '::1', 'localhost')) {
  throw "Safety stop: .env must target $expectedRole on loopback and database $expectedDatabase. Actual target: $($target.user)@$($target.host):$($target.port)/$($target.database)"
}
Write-Host "Verified test target: $($target.user)@$($target.host):$($target.port)/$($target.database)"

# Confirm that the known disposable PostgreSQL container is running.
$containerRunning = & docker inspect --format='{{.State.Running}}' $containerName 2>$null
if ($LASTEXITCODE -ne 0 -or $containerRunning -ne 'true') {
  throw "Docker container '$containerName' is not running. Start the existing POC container; do not create or reset another database."
}

# Only adjust privileges inside the explicitly named disposable integration database.
$sql = 'GRANT CREATE ON DATABASE dr_host_integration_poc TO dr_host_migrator; REVOKE CREATE ON DATABASE dr_host_integration_poc FROM dr_host_runtime;'
& docker exec $containerName psql -v ON_ERROR_STOP=1 -U postgres -d postgres -c $sql
if ($LASTEXITCODE -ne 0) { throw 'Could not apply the restricted test-database role privileges.' }

if (-not (Test-Path -LiteralPath './node_modules/pg')) {
  Write-Host 'Installing the pinned Host dependencies...'
  & npm install --ignore-scripts --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'npm dependency installation failed.' }
}

$previousRun = $env:DR_RUN_POSTGRES_TESTS
$previousConfirm = $env:DR_PG_DISPOSABLE_CONFIRM
try {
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

  Write-Host ([Environment]::NewLine + '[4/4] PostgreSQL 18 integration tests (disposable database only)')
  $env:DR_RUN_POSTGRES_TESTS = '1'
  $env:DR_PG_DISPOSABLE_CONFIRM = 'YES'
  & npm run test:postgres
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL integration tests failed.' }

  Write-Host ([Environment]::NewLine + 'SUCCESS: all local Host checks and PostgreSQL integration tests passed.')
}
finally {
  if ($null -eq $previousRun) { Remove-Item Env:DR_RUN_POSTGRES_TESTS -ErrorAction SilentlyContinue } else { $env:DR_RUN_POSTGRES_TESTS = $previousRun }
  if ($null -eq $previousConfirm) { Remove-Item Env:DR_PG_DISPOSABLE_CONFIRM -ErrorAction SilentlyContinue } else { $env:DR_PG_DISPOSABLE_CONFIRM = $previousConfirm }
}
