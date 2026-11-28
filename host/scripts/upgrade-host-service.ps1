[CmdletBinding()]
param(
  [string]$NodeArchivePath,
  [switch]$TestForceReadinessFailureAfterSwap
)

$ErrorActionPreference = 'Stop'
$serviceName = 'DRClinicHostPoc'
$serviceAccount = "NT SERVICE\$serviceName"
$installParent = Join-Path $env:ProgramFiles 'DR Clinic'
$installRoot = Join-Path $installParent 'Host POC'
$serviceExecutable = Join-Path $installRoot 'service\DRClinicHostService.exe'
$serviceConfigPath = Join-Path $env:ProgramData 'DR Clinic\Host\Service\service-config.dpapi'
$hostTlsPath = Join-Path $env:ProgramData 'DR Clinic\Host\Tls\host-tls-identity.json'
$trustBundlePath = Join-Path $env:ProgramData 'DR Clinic\Host\Tls\host-trust.json'
$logDirectory = Join-Path $env:ProgramData 'DR Clinic\Host\Logs'
$hostDirectory = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$sc = Join-Path $env:WINDIR 'System32\sc.exe'
$icacls = Join-Path $env:WINDIR 'System32\icacls.exe'
$nodeRuntimeInstaller = Join-Path $hostDirectory 'scripts\install-host-node-runtime.ps1'
$entropy = [Text.Encoding]::UTF8.GetBytes('DR.Clinic.HostServiceConfig.v1')

function Assert-NativeSuccess([string]$Operation) {
  if ($LASTEXITCODE -ne 0) { throw "$Operation failed with exit code $LASTEXITCODE." }
}

function Show-HostUpgradeDiagnostics {
  Write-Host ''
  Write-Host '--- HOST SERVICE STARTUP DIAGNOSTICS (last 40 lines; secret-like values redacted) ---'
  $logFiles = @(
    (Join-Path $logDirectory 'service-bootstrap.log'),
    (Join-Path $logDirectory 'host-service.log')
  )
  $secretPattern = '(?i)(["'']?(?:password|passphrase|token|secret|authorization|pgpassword)["'']?\s*[:=]\s*["'']?)[^"'',;\s}]+'
  foreach ($logPath in $logFiles) {
    if (-not (Test-Path -LiteralPath $logPath -PathType Leaf)) { continue }
    Write-Host ("--- " + [IO.Path]::GetFileName($logPath) + " ---")
    try {
      Get-Content -LiteralPath $logPath -Tail 40 -ErrorAction Stop | ForEach-Object {
        $safeLine = [string]$_
        $safeLine = [regex]::Replace($safeLine, $secretPattern, '$1<redacted>')
        $safeLine = [regex]::Replace($safeLine, '(?i)\bBearer\s+[A-Za-z0-9._~+/-]+=*', 'Bearer <redacted>')
        Write-Host $safeLine
      }
    }
    catch {
      Write-Host ("[diagnostic log unavailable: " + $_.Exception.GetType().Name + "]")
    }
  }
}

function Read-ProtectedServiceConfiguration([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "The protected Host service configuration is missing: $Path" }
  Add-Type -AssemblyName System.Security
  $cipherBytes = [IO.File]::ReadAllBytes($Path)
  $plainBytes = [Security.Cryptography.ProtectedData]::Unprotect($cipherBytes, $entropy, [Security.Cryptography.DataProtectionScope]::LocalMachine)
  try {
    $plainText = [Text.Encoding]::UTF8.GetString($plainBytes)
    $lines = $plainText -split '\r?\n' | Where-Object { $_ -ne '' }
    $versionTwo = $lines.Count -gt 0 -and $lines[0] -eq 'version=2'
    $baseRequired = @('nodeExePath','hostDirectory','hostTlsIdentityFile','logDirectory','pgHost','pgPort','pgDatabase','pgUser','pgPassword','hostPort')
    $lanRequired = @('hostBindAddress','hostTlsServerName','hostLanEnabled','hostAllowedClientSubnet')
    $required = if ($versionTwo) { $baseRequired + $lanRequired } else { $baseRequired }
    $expectedVersion = if ($versionTwo) { 'version=2' } else { 'version=1' }
    if ($lines.Count -ne ($required.Count + 1) -or $lines[0] -ne $expectedVersion) {
      throw 'The protected Host service configuration has an unsupported shape.'
    }
    $values = @{}
    foreach ($line in $lines | Select-Object -Skip 1) {
      $separator = $line.IndexOf('=')
      if ($separator -lt 1) { throw 'The protected Host service configuration is malformed.' }
      $key = $line.Substring(0, $separator)
      if (($required -notcontains $key) -or $values.ContainsKey($key)) {
        throw 'The protected Host service configuration contains an unknown or duplicate field.'
      }
      $values[$key] = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line.Substring($separator + 1)))
    }
    if ($values.Count -ne $required.Count -or @($required | Where-Object { -not $values.ContainsKey($_) }).Count -ne 0) {
      throw 'The protected Host service configuration does not contain the exact required fields.'
    }
    if (-not $versionTwo) {
      $values['hostBindAddress'] = '127.0.0.1'
      $values['hostTlsServerName'] = '127.0.0.1'
      $values['hostLanEnabled'] = '0'
      $values['hostAllowedClientSubnet'] = 'none'
    }
    return $values
  }
  finally {
    [Array]::Clear($plainBytes, 0, $plainBytes.Length)
    $plainText = $null
  }
}

function Stop-HostService {
  $service = Get-Service -Name $serviceName -ErrorAction Stop
  if ($service.Status -eq 'Stopped') { return }
  & $sc stop $serviceName | Out-Null
  if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 1062) { throw "Windows could not request Host service stop (exit code $LASTEXITCODE)." }
  $deadline = [DateTime]::UtcNow.AddSeconds(30)
  do {
    Start-Sleep -Milliseconds 300
    $service = Get-Service -Name $serviceName
  } while ($service.Status -ne 'Stopped' -and [DateTime]::UtcNow -lt $deadline)
  if ($service.Status -ne 'Stopped') { throw 'The Host service did not stop gracefully; upgrade did not replace any installed files.' }
}

function Start-HostServiceAndCheck([string]$NodePath, [switch]$InjectReadinessFailure) {
  # Start only when Stopped. This also lets a failed pre-swap upgrade recover
  # an original service that was still Running or had reached StopPending.
  $service = Get-Service -Name $serviceName -ErrorAction Stop
  $stateDeadline = [DateTime]::UtcNow.AddSeconds(30)
  while ($service.Status -ne 'Stopped' -and $service.Status -ne 'Running' -and [DateTime]::UtcNow -lt $stateDeadline) {
    Start-Sleep -Milliseconds 300
    $service = Get-Service -Name $serviceName
  }
  if ($service.Status -eq 'Stopped') {
    & $sc start $serviceName | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Windows could not start the Host service (exit code $LASTEXITCODE)." }
  }
  elseif ($service.Status -ne 'Running') {
    throw 'The Host service did not leave its pending state; no binary rollback was attempted.'
  }
  $deadline = [DateTime]::UtcNow.AddSeconds(45)
  do {
    Start-Sleep -Milliseconds 500
    $service = Get-Service -Name $serviceName
    if ($service.Status -eq 'Stopped') { throw 'The Host service stopped during startup. Inspect the Host service log.' }
  } while ($service.Status -ne 'Running' -and [DateTime]::UtcNow -lt $deadline)
  if ($service.Status -ne 'Running') { throw 'The Host service did not reach Running state within 45 seconds.' }
  if ($InjectReadinessFailure) {
    throw 'Injected readiness failure after the staged swap for the disposable POC rollback acceptance test.'
  }
  $healthScript = Join-Path $installRoot 'scripts\host-preview-healthcheck.mjs'
  if (-not (Test-Path -LiteralPath $healthScript -PathType Leaf)) {
    $healthScript = Join-Path $hostDirectory 'scripts\host-preview-healthcheck.mjs'
  }
  if (-not (Test-Path -LiteralPath $healthScript -PathType Leaf)) {
    throw 'The pinned HTTPS Host readiness check is missing from both the installed version and the current source tree.'
  }
  $previousTrust = $env:DR_HOST_POC_TRUST_BUNDLE_FILE
  try {
    $env:DR_HOST_POC_TRUST_BUNDLE_FILE = $trustBundlePath
    $healthDeadline = [DateTime]::UtcNow.AddSeconds(30)
    do {
      $healthOutput = & $NodePath $healthScript 2>&1
      if ($LASTEXITCODE -eq 0 -and ($healthOutput -join [Environment]::NewLine).Contains('HOST_PREVIEW_PINNED_HTTPS_READY')) { return }
      Start-Sleep -Milliseconds 1000
    } while ([DateTime]::UtcNow -lt $healthDeadline)
    throw 'The Host service is running but its pinned HTTPS/PostgreSQL readiness check did not pass.'
  }
  finally {
    if ($null -eq $previousTrust) { Remove-Item Env:DR_HOST_POC_TRUST_BUNDLE_FILE -ErrorAction SilentlyContinue }
    else { Set-Item Env:DR_HOST_POC_TRUST_BUNDLE_FILE $previousTrust }
  }
}

function Grant-InstalledBinaryRead([string]$Path) {
  & $icacls $Path '/grant' "$($serviceAccount):(OI)(CI)(RX)" '/T' '/C' | Out-Null
  Assert-NativeSuccess 'Restoring the Host service binary ACL'
}

if (-not $env:OS -or $env:OS -ne 'Windows_NT') { throw 'Host service upgrade is supported on Windows only.' }
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run Host service upgrade from an elevated Windows PowerShell terminal.' }
if (-not (Test-Path -LiteralPath $nodeRuntimeInstaller -PathType Leaf)) { throw 'The pinned private Node.js runtime installer is missing.' }
if (-not (Test-Path -LiteralPath $hostTlsPath -PathType Leaf) -or -not (Test-Path -LiteralPath $trustBundlePath -PathType Leaf)) {
  throw 'The installed Host TLS identity or trust bundle is missing; upgrade refuses to recreate either file.'
}

$registered = Get-CimInstance Win32_Service -Filter "Name='$serviceName'"
$expectedImagePath = '"' + $serviceExecutable + '" "' + $serviceConfigPath + '"'
if (-not $registered -or $registered.PathName -ne $expectedImagePath -or $registered.StartName -ne $serviceAccount) {
  throw 'The registered service executable/config path or virtual service account differs from the approved POC. Refusing upgrade.'
}

$config = Read-ProtectedServiceConfiguration $serviceConfigPath
$expectedNodePath = Join-Path $installRoot 'runtime\node.exe'
if ([IO.Path]::GetFullPath($config.hostDirectory).TrimEnd('\') -ne [IO.Path]::GetFullPath($installRoot).TrimEnd('\') -or
    [IO.Path]::GetFullPath($config.nodeExePath) -ne [IO.Path]::GetFullPath($expectedNodePath) -or
    $config.hostTlsIdentityFile -ne $hostTlsPath -or $config.logDirectory -ne $logDirectory -or
    $config.pgHost -ne '127.0.0.1' -or $config.pgPort -ne '5432' -or $config.pgUser -ne 'dr_host_runtime' -or
    $config.hostPort -ne '48321' -or $config.pgDatabase -eq 'dr_host_integration_poc' -or
    ($config.pgDatabase -notlike '*_poc' -and $config.pgDatabase -notlike '*_test') -or
    ($config.hostLanEnabled -notin @('0','1')) -or
    ($config.hostLanEnabled -eq '0' -and ($config.hostBindAddress -ne '127.0.0.1' -or $config.hostTlsServerName -ne '127.0.0.1' -or $config.hostAllowedClientSubnet -ne 'none')) -or
    ($config.hostLanEnabled -eq '1' -and (
      $config.hostBindAddress -ne '0.0.0.0' -or
      -not (Test-CanonicalPrivateIpv4Cidr $config.hostAllowedClientSubnet) -or
      [string]::IsNullOrWhiteSpace($config.hostTlsServerName) -or
      $config.hostTlsServerName -match '[:/\\\s]' -or
      $config.hostTlsServerName -match '^(?i:localhost)([.]|$)' -or
      $config.hostTlsServerName -notmatch '^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)(?:[.](?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?))*$'
    ))) {
  $config['pgPassword'] = $null
  $config = $null
  throw 'Protected service config does not match the approved POC network policy or disposable _poc/_test target. No files were changed.'
}
if ($config.hostLanEnabled -eq '1') {
  . (Join-Path $PSScriptRoot 'host-firewall-policy.ps1')
  Assert-HostLanFirewallPolicy -NodePath $config.nodeExePath -HostPort $config.hostPort -AllowedClientSubnet $config.hostAllowedClientSubnet
}
$config['pgPassword'] = $null
$config = $null
$originalService = Get-Service -Name $serviceName -ErrorAction Stop
$originalServiceWasRunning = $originalService.Status -eq 'Running'
if ($TestForceReadinessFailureAfterSwap -and -not $originalServiceWasRunning) {
  $originalService.Dispose()
  throw 'The rollback acceptance switch requires the existing Host service to be Running before the test.'
}
$originalService.Dispose()
$originalService = $null

$runtimeSource = Join-Path $installRoot 'runtime\node.exe'
if (-not (Test-Path -LiteralPath $runtimeSource -PathType Leaf)) { throw 'The existing private Host Node runtime is missing; repair the runtime before upgrade.' }
$stageRoot = Join-Path $installParent ('.Host POC.stage-' + [guid]::NewGuid().ToString('N'))
$backupRoot = Join-Path $installParent ('Host POC.previous-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N'))
$failedRoot = Join-Path $installParent ('Host POC.failed-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N'))
$oldMoved = $false
$newMoved = $false

try {
  New-Item -ItemType Directory -Path $stageRoot -Force | Out-Null
  foreach ($folder in @('src','node_modules','scripts','service')) {
    $sourceFolder = Join-Path $hostDirectory $folder
    if (-not (Test-Path -LiteralPath $sourceFolder -PathType Container)) { throw "Required Host upgrade source folder is missing: $folder" }
    Copy-Item -LiteralPath $sourceFolder -Destination $stageRoot -Recurse -Force
  }

  $stageRuntime = Join-Path $stageRoot 'runtime'
  New-Item -ItemType Directory -Path $stageRuntime -Force | Out-Null
  Copy-Item -LiteralPath $runtimeSource -Destination (Join-Path $stageRuntime 'node.exe')
  if (-not [string]::IsNullOrWhiteSpace($NodeArchivePath)) {
    & $nodeRuntimeInstaller -DestinationDirectory $stageRuntime -ArchivePath ([IO.Path]::GetFullPath($NodeArchivePath))
  }
  else {
    & $nodeRuntimeInstaller -DestinationDirectory $stageRuntime
  }
  Assert-NativeSuccess 'Preparing the private Host Node runtime'

  $stageNode = Join-Path $stageRuntime 'node.exe'
  $stageVersion = (& $stageNode --version).Trim()
  if ($LASTEXITCODE -ne 0 -or $stageVersion -ne 'v24.22.3') { throw "The staged private Node runtime is not v24.22.3: $stageVersion" }
  Push-Location $stageRoot
  try {
    $runtimeProbe = & $stageNode -e "const c=require('node:crypto'); c.randomBytes(64); require('pg'); process.stdout.write('HOST_RUNTIME_OK');"
    if ($LASTEXITCODE -ne 0 -or ($runtimeProbe -join '') -ne 'HOST_RUNTIME_OK') { throw 'The staged Node runtime failed CSPRNG or PostgreSQL driver preflight.' }
    $sourceFiles = Get-ChildItem -LiteralPath (Join-Path $stageRoot 'src') -Recurse -File | Where-Object { @('.mjs','.cjs','.js') -contains $_.Extension }
    foreach ($sourceFile in $sourceFiles) {
      & $stageNode --check $sourceFile.FullName | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Staged Host syntax check failed: $($sourceFile.FullName)" }
    }
  }
  finally { Pop-Location }

  $frameworkCandidates = @(
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'),
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319')
  )
  $frameworkDirectory = $frameworkCandidates | Where-Object { Test-Path -LiteralPath (Join-Path $_ 'csc.exe') } | Select-Object -First 1
  if (-not $frameworkDirectory) { throw 'The .NET Framework C# compiler was not found for the service upgrade.' }
  $tempExecutable = Join-Path $stageRoot 'service\DRClinicHostService.exe'
  $compiler = Join-Path $frameworkDirectory 'csc.exe'
  $arguments = @(
    '/nologo', '/target:exe', "/out:$tempExecutable",
    "/reference:$(Join-Path $frameworkDirectory 'System.dll')",
    "/reference:$(Join-Path $frameworkDirectory 'System.ServiceProcess.dll')",
    "/reference:$(Join-Path $frameworkDirectory 'System.Security.dll')",
    (Join-Path $stageRoot 'service\DRClinicHostService.cs'),
    (Join-Path $stageRoot 'service\HostServiceInstaller.cs')
  )
  & $compiler @arguments
  Assert-NativeSuccess 'Compiling the staged Host service supervisor'

  Stop-HostService
  Move-Item -LiteralPath $installRoot -Destination $backupRoot
  $oldMoved = $true
  Move-Item -LiteralPath $stageRoot -Destination $installRoot
  $newMoved = $true
  Grant-InstalledBinaryRead $installRoot
  & $sc config $serviceName start= delayed-auto | Out-Null
  Assert-NativeSuccess 'Preserving delayed automatic service startup'
  & $sc failure $serviceName reset= 86400 actions= 'restart/5000/restart/15000/restart/60000' | Out-Null
  Assert-NativeSuccess 'Preserving SCM failure recovery actions'
  & $sc failureflag $serviceName 1 | Out-Null
  Assert-NativeSuccess 'Preserving SCM failure recovery flag'
  Start-HostServiceAndCheck (Join-Path $installRoot 'runtime\node.exe') -InjectReadinessFailure:$TestForceReadinessFailureAfterSwap

  Write-Host 'HOST_SERVICE_UPGRADED_AND_READY'
  Write-Host "Service: $serviceName"
  Write-Host "Private Node runtime: $stageVersion"
  Write-Host "Previous binaries retained: $backupRoot"
  Write-Host 'The DPAPI service config, TLS identity/trust, logs and PostgreSQL data were not moved or modified.'
  Write-Host 'No database migrations were run by this service-code upgrade.'
}
catch {
  $upgradeError = $_
  Show-HostUpgradeDiagnostics
  if ($oldMoved -and (Test-Path -LiteralPath $backupRoot -PathType Container)) {
    try {
      Stop-HostService
      if ($newMoved -and (Test-Path -LiteralPath $installRoot -PathType Container)) { Move-Item -LiteralPath $installRoot -Destination $failedRoot }
      Move-Item -LiteralPath $backupRoot -Destination $installRoot
      Grant-InstalledBinaryRead $installRoot
      if ($originalServiceWasRunning) {
        Start-HostServiceAndCheck (Join-Path $installRoot 'runtime\node.exe')
      }
      Write-Host 'HOST_SERVICE_UPGRADE_ROLLED_BACK'
      Write-Host "Failed upgrade files retained: $failedRoot"
      if ($TestForceReadinessFailureAfterSwap) {
        Write-Host 'HOST_SERVICE_ROLLBACK_TEST_PASSED'
        return
      }
    }
    catch {
      throw "Host upgrade failed and automatic rollback could not restore a ready service. Original error: $($upgradeError.Exception.Message). Rollback error: $($_.Exception.Message). Previous binaries: $backupRoot"
    }
  }
  elseif ($originalServiceWasRunning) {
    try {
      Start-HostServiceAndCheck (Join-Path $installRoot 'runtime\node.exe')
      Write-Host 'HOST_SERVICE_UNCHANGED_AND_RECOVERED'
    }
    catch {
      throw "Upgrade failed before the installed files were swapped, but the prior service could not be returned to a ready state. Original error: $($upgradeError.Exception.Message). Recovery error: $($_.Exception.Message)"
    }
  }
  throw $upgradeError
}
finally {
  $config = $null
  if (Test-Path -LiteralPath $stageRoot -PathType Container) {
    Remove-Item -LiteralPath $stageRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}
