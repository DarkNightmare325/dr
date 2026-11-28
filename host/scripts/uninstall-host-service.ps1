[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$serviceName = 'DRClinicHostPoc'
$sc = Join-Path $env:WINDIR 'System32\sc.exe'
$ownedFirewallRuleNames = @(
  'DR Clinic Host POC HTTPS LAN Allow',
  'DR Clinic Host POC HTTPS Public Block'
)

function Remove-ProductHostFirewallRules {
  if (-not (Get-Command Get-NetFirewallRule -ErrorAction SilentlyContinue) -or
      -not (Get-Command Remove-NetFirewallRule -ErrorAction SilentlyContinue)) {
    return
  }
  foreach ($ruleName in $ownedFirewallRuleNames) {
    foreach ($rule in @(Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue)) {
      Remove-NetFirewallRule -InputObject $rule -Confirm:$false -ErrorAction Stop
    }
  }
}
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Run this uninstall script from an elevated Windows PowerShell terminal.'
}

$service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
if (-not $service) {
  Remove-ProductHostFirewallRules
  Write-Host 'HOST_SERVICE_NOT_INSTALLED'
  Write-Host 'Product-owned Host LAN firewall rules, if present, were removed; protected data and installation files were preserved.'
  return
}

if ($service.Status -ne 'Stopped') {
  & $sc stop $serviceName | Out-Null
  if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 1062) {
    throw "Windows could not request service stop (exit code $LASTEXITCODE)."
  }
  $deadline = [DateTime]::UtcNow.AddSeconds(30)
  do {
    Start-Sleep -Milliseconds 500
    $service.Refresh()
  } while ($service.Status -ne 'Stopped' -and [DateTime]::UtcNow -lt $deadline)
  if ($service.Status -ne 'Stopped') {
    throw 'The Host service did not stop within 30 seconds. No files or configuration were deleted.'
  }
}

$service.Dispose()
$service = $null
[GC]::Collect()

& $sc delete $serviceName | Out-Null
if ($LASTEXITCODE -ne 0) {
  throw "Windows could not delete the service registration (exit code $LASTEXITCODE)."
}

# SCM deletion can be asynchronous. Query from a child process so this script's
# ServiceController object does not keep a handle open on the deleted service.
$deleteDeadline = [DateTime]::UtcNow.AddSeconds(30)
$serviceRegistrationRemoved = $false
do {
  & $sc query $serviceName 2>$null | Out-Null
  $queryExitCode = $LASTEXITCODE
  if ($queryExitCode -eq 1060) { $serviceRegistrationRemoved = $true; break }
  if ($queryExitCode -ne 0 -and $queryExitCode -ne 1072) {
    throw "Windows could not verify service deletion (sc.exe exit code $queryExitCode)."
  }
  Start-Sleep -Milliseconds 500
} while ([DateTime]::UtcNow -lt $deleteDeadline)
if (-not $serviceRegistrationRemoved) {
  throw 'Windows marked the service for deletion but has not released its registration yet. Data and installation files were preserved; close Service Control Manager consoles and retry verification.'
}

Remove-ProductHostFirewallRules

Write-Host 'HOST_SERVICE_REMOVED'
Write-Host 'The two product-owned Host LAN firewall rules were removed.'
Write-Host 'The protected DPAPI service configuration, Host TLS identity, public trust bundle, logs, PostgreSQL data and installation files were deliberately preserved.'
Write-Host 'Remove those paths manually only after confirming you no longer need the Host identity or service recovery data.'
