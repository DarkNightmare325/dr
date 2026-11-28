$ErrorActionPreference = 'Stop'
$hostDirectory = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$serviceSource = Join-Path $hostDirectory 'service\DRClinicHostService.cs'
$serviceInstallerSource = Join-Path $hostDirectory 'service\HostServiceInstaller.cs'
$scriptFiles = @(
  (Join-Path $PSScriptRoot 'install-host-service.ps1'),
  (Join-Path $PSScriptRoot 'uninstall-host-service.ps1'),
  (Join-Path $PSScriptRoot 'repair-host-service.ps1'),
  (Join-Path $PSScriptRoot 'upgrade-host-service.ps1'),
  (Join-Path $PSScriptRoot 'host-firewall-policy.ps1'),
  (Join-Path $PSScriptRoot 'install-host-node-runtime.ps1'),
  (Join-Path $PSScriptRoot 'test-postgres-local.ps1'),
  (Join-Path $PSScriptRoot 'install-host-preview.ps1'),
  (Join-Path $PSScriptRoot 'uninstall-host-preview.ps1')
)

$installerText = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'install-host-service.ps1') -Raw
if ($installerText.Contains('Get-Command node.exe')) {
  throw 'The Host service installer must not depend on globally installed Node.js.'
}
foreach ($marker in @(
  '[switch]$EnableLan',
  '[string]$HostServerName',
  '[string]$AllowedClientSubnet',
  'Assert-PrivateClientSubnet $AllowedClientSubnet',
  "'version=2'",
  'hostBindAddress = $hostBindAddress',
  'hostTlsServerName = $hostTlsServerName',
  'hostLanEnabled = $hostLanEnabled',
  'hostAllowedClientSubnet = $hostAllowedClientSubnet',
  'Name = $firewallRuleId',
  'Name = $firewallPublicBlockRuleId',
  'Assert-HostLanFirewallPolicy -NodePath $runtimeNode -HostPort $hostPort -AllowedClientSubnet $hostAllowedClientSubnet',
  'RemoteAddress = $AllowedClientSubnet',
  "Profile = 'Domain,Private'",
  'Program = $runtimeNode',
  "Action = 'Block'",
  "Profile = 'Public'",
  "RemoteAddress = 'Any'",
  'Remove-NetFirewallRule'
)) {
  if (-not $installerText.Contains($marker)) { throw "The Host installer is missing a LAN safety control: $marker" }
}
$allowRuleStart = $installerText.IndexOf('$firewallParameters = @{', [StringComparison]::Ordinal)
$publicBlockStart = $installerText.IndexOf('$publicBlockParameters = @{', [StringComparison]::Ordinal)
if ($allowRuleStart -lt 0 -or $publicBlockStart -lt 0 -or $publicBlockStart -le $allowRuleStart) {
  throw 'Both Host LAN firewall rule definitions must be present in their expected order.'
}
$allowRuleEnd = $installerText.IndexOf('    }', $allowRuleStart, [StringComparison]::Ordinal)
$publicBlockEnd = $installerText.IndexOf('    }', $publicBlockStart, [StringComparison]::Ordinal)
if ($allowRuleEnd -lt 0 -or $publicBlockEnd -lt 0) {
  throw 'The Host LAN firewall rule hashtable is incomplete.'
}
$allowRuleText = $installerText.Substring($allowRuleStart, $allowRuleEnd - $allowRuleStart)
$publicBlockText = $installerText.Substring($publicBlockStart, $publicBlockEnd - $publicBlockStart)
if (-not $allowRuleText.Contains('Name = $firewallRuleId') -or
    -not $allowRuleText.Contains("Action = 'Allow'") -or
    -not $allowRuleText.Contains("Profile = 'Domain,Private'") -or
    $allowRuleText.Contains("Profile = 'Public'") -or
    -not $publicBlockText.Contains('Name = $firewallPublicBlockRuleId') -or
    -not $publicBlockText.Contains("Action = 'Block'") -or
    -not $publicBlockText.Contains("Profile = 'Public'")) {
  throw 'The Host LAN firewall policy must use stable rule IDs, allow only Domain/Private profiles and explicitly block Public.'
}
$upgradeText = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'upgrade-host-service.ps1') -Raw
foreach ($marker in @('Host POC.stage-', 'Host POC.previous-', 'HOST_SERVICE_UPGRADED_AND_READY', 'HOST_SERVICE_UPGRADE_ROLLED_BACK', 'host-preview-healthcheck.mjs', 'service-config.dpapi', 'Assert-HostLanFirewallPolicy', 'hostAllowedClientSubnet')) {
  if (-not $upgradeText.Contains($marker)) { throw "The Host upgrade/rollback flow is missing a required safety marker: $marker" }
}
$firewallHelperText = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'host-firewall-policy.ps1') -Raw
foreach ($marker in @('Test-CanonicalPrivateIpv4Cidr', 'Read-HostServiceNetworkSettings', 'Assert-HostLanFirewallPolicy', 'Get-NetFirewallApplicationFilter')) {
  if (-not $firewallHelperText.Contains($marker)) { throw "Host LAN firewall helper is missing a required verification: $marker" }
}
$repairText = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'repair-host-service.ps1') -Raw
if (-not $repairText.Contains('Read-HostServiceNetworkSettings') -or -not $repairText.Contains('Assert-HostLanFirewallPolicy')) {
  throw 'Host service repair must verify the protected LAN firewall policy before starting the service.'
}
. (Join-Path $PSScriptRoot 'host-firewall-policy.ps1')
foreach ($validSubnet in @('10.0.0.0/16','172.16.0.0/16','192.168.10.0/24','192.168.10.10/32')) {
  if (-not (Test-CanonicalPrivateIpv4Cidr $validSubnet)) {
    throw "Host LAN CIDR validator rejected a valid canonical private subnet: $validSubnet"
  }
}
foreach ($invalidSubnet in @('8.8.8.0/24','172.32.0.0/16','172.16.0.0/12','192.168.10.1/24','192.168.10.0/024','192.168.10.0/15','192.168.10.0/33')) {
  if (Test-CanonicalPrivateIpv4Cidr $invalidSubnet) {
    throw "Host LAN CIDR validator accepted an invalid or non-canonical subnet: $invalidSubnet"
  }
}
$wrapperText = Get-Content -LiteralPath $serviceSource -Raw
$requiredWrapperMarkers = @(
  'Environment.SpecialFolder.Windows',
  'start.EnvironmentVariables["SystemRoot"] = windowsDirectory;',
  'start.EnvironmentVariables["WINDIR"] = windowsDirectory;',
  'EnvironmentVariableTarget.Process',
  'VerifyNodeCsprng(start);',
  'NODE_CSPRNG_OK',
  'Process exitedProcess = sender as Process;',
  'Object.ReferenceEquals(exitedProcess, _hostProcess)',
  'exitedProcess.ExitCode',
  'Ignoring exit event from a superseded Host child process.',
  'DR_HOST_BIND_ADDRESS',
  'DR_HOST_LAN_ENABLED',
  'DR_HOST_TLS_SERVER_NAME',
  '_configuration.HostBindAddress',
  'HostLanEnabled == "1"',
  'versionTwo ? values["hostBindAddress"] : "127.0.0.1"',
  'IsCanonicalPrivateSubnet(config.HostAllowedClientSubnet)',
  'address.ToString() != value',
  'value.StartsWith("localhost.", StringComparison.OrdinalIgnoreCase)'
)
foreach ($marker in $requiredWrapperMarkers) {
  if (-not $wrapperText.Contains($marker)) {
    throw "Windows Host service wrapper is missing the required child-environment/CSPRNG safeguard: $marker"
  }
}

foreach ($path in $scriptFiles) {
  $tokens = $null
  $parseErrors = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$parseErrors)
  if ($parseErrors.Count -gt 0) {
    $details = ($parseErrors | ForEach-Object { $_.Message + ' (line ' + $_.Extent.StartLineNumber + ')' }) -join '; '
    throw "PowerShell service script syntax failed for $path : $details"
  }
}

$frameworkCandidates = @(
  (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'),
  (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319')
)
$frameworkDirectory = $frameworkCandidates | Where-Object { Test-Path -LiteralPath (Join-Path $_ 'csc.exe') } | Select-Object -First 1
if (-not $frameworkDirectory) {
  throw 'The .NET Framework C# compiler was not found; the Windows Host service cannot be built on this machine.'
}

$outputDirectory = Join-Path $env:TEMP ('DR-Host-Service-Check-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
$outputPath = Join-Path $outputDirectory 'DRClinicHostService.exe'
$compiler = Join-Path $frameworkDirectory 'csc.exe'
$arguments = @(
  '/nologo',
  '/target:exe',
  "/out:$outputPath",
  "/reference:$(Join-Path $frameworkDirectory 'System.dll')",
  "/reference:$(Join-Path $frameworkDirectory 'System.ServiceProcess.dll')",
  "/reference:$(Join-Path $frameworkDirectory 'System.Security.dll')",
  $serviceSource,
  $serviceInstallerSource
)

try {
  & $compiler @arguments
  if ($LASTEXITCODE -ne 0) { throw "Windows Host service C# compilation failed with exit code $LASTEXITCODE." }
  $hash = (Get-FileHash -LiteralPath $outputPath -Algorithm SHA256).Hash.ToLowerInvariant()
  Write-Host 'WINDOWS_HOST_SERVICE_SOURCE_CHECKS_PASSED'
  Write-Host "Compiled temporary service wrapper SHA-256: $hash"
}
finally {
  Remove-Item -LiteralPath $outputDirectory -Recurse -Force -ErrorAction SilentlyContinue
}
