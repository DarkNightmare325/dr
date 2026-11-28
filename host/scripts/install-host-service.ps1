[CmdletBinding()]
param(
  [ValidatePattern('^[a-z][a-z0-9_]{2,47}$')]
  [string]$DatabaseName = 'dr_host_poc',
  [string]$NodeArchivePath,
  [switch]$Resume,
  [switch]$EnableLan,
  [string]$HostServerName,
  [string]$AllowedClientSubnet
)

$ErrorActionPreference = 'Stop'
$serviceName = 'DRClinicHostPoc'
$serviceAccount = "NT SERVICE\$serviceName"
$pgHost = '127.0.0.1'
$pgPort = '5432'
$hostPort = '48321'
$pgUser = 'dr_host_runtime'
$firewallRuleName = 'DR Clinic Host POC HTTPS LAN'
$hostBindAddress = '127.0.0.1'
$hostTlsServerName = '127.0.0.1'
$hostLanEnabled = '0'
$firewallRuleCreated = $false
$repoHostDirectory = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$installRoot = Join-Path $env:ProgramFiles 'DR Clinic\Host POC'
$programDataParent = Join-Path $env:ProgramData 'DR Clinic'
$programDataRoot = Join-Path $programDataParent 'Host'
$tlsDirectory = Join-Path $programDataRoot 'Tls'
$identityPath = Join-Path $tlsDirectory 'host-tls-identity.json'
$trustBundlePath = Join-Path $tlsDirectory 'host-trust.json'
$serviceDataDirectory = Join-Path $programDataRoot 'Service'
$logDirectory = Join-Path $programDataRoot 'Logs'
$configPath = Join-Path $serviceDataDirectory 'service-config.dpapi'
$runtimeDirectory = Join-Path $installRoot 'runtime'
$serviceDirectory = Join-Path $installRoot 'service'
$serviceExecutable = Join-Path $serviceDirectory 'DRClinicHostService.exe'
$serviceSource = Join-Path $repoHostDirectory 'service\DRClinicHostService.cs'
$serviceInstallerSource = Join-Path $repoHostDirectory 'service\HostServiceInstaller.cs'
$sc = Join-Path $env:WINDIR 'System32\sc.exe'
$icacls = Join-Path $env:WINDIR 'System32\icacls.exe'
$entropy = [Text.Encoding]::UTF8.GetBytes('DR.Clinic.HostServiceConfig.v1')

function Assert-NativeSuccess([string]$Operation) {
  if ($LASTEXITCODE -ne 0) { throw "$Operation failed with exit code $LASTEXITCODE." }
}

function Test-PrivateIpv4([string]$Address) {
  $parsed = $null
  if (-not [System.Net.IPAddress]::TryParse($Address, [ref]$parsed)) { return $false }
  if ($parsed.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork) { return $false }
  $octets = $parsed.GetAddressBytes()
  return $octets[0] -eq 10 -or
    ($octets[0] -eq 172 -and $octets[1] -ge 16 -and $octets[1] -le 31) -or
    ($octets[0] -eq 192 -and $octets[1] -eq 168)
}

function Test-ValidLanServerName([string]$Name) {
  if ([string]::IsNullOrWhiteSpace($Name) -or $Name -ne $Name.Trim()) { return $false }
  $parsed = $null
  if ([System.Net.IPAddress]::TryParse($Name, [ref]$parsed)) {
    return Test-PrivateIpv4 $Name
  }
  if ($Name -match '^(?i:localhost)([.]|$)') { return $false }
  return $Name -match '^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)(?:[.](?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?))*

function Grant-PathAccess([string]$Path, [string]$Rule, [switch]$Recursive) {
  $arguments = @($Path, '/grant', $Rule, '/C')
  if ($Recursive) { $arguments += '/T' }
  & $icacls @arguments | Out-Null
  Assert-NativeSuccess "ACL update for $Path"
}

function New-HostServiceRegistration([string]$Name, [string]$DisplayName, [string]$BinaryPath, [string]$Account) {
  $assembly = [Reflection.Assembly]::LoadFrom($serviceExecutable)
  $installerType = $assembly.GetType('DrHostScmNative', $true)
  $installerMethod = $installerType.GetMethod('CreateVirtualAccountService')
  if (-not $installerMethod) {
    throw 'The compiled Host service assembly does not contain its SCM registration helper.'
  }
  [void]$installerMethod.Invoke($null, [object[]]@($Name, $DisplayName, $BinaryPath, $Account))
}

function Convert-SecureStringToPlainText([Security.SecureString]$Value) {
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
  try {
    return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
  }
  finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
  }
}

if (-not $env:OS -or $env:OS -ne 'Windows_NT') { throw 'This installer is supported on Windows only.' }
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Run this installer from an elevated Windows PowerShell terminal (Run as administrator).'
}
if ($DatabaseName -eq 'dr_host_integration_poc' -or
    ($DatabaseName -notlike '*_poc' -and $DatabaseName -notlike '*_test')) {
  throw 'The POC Windows service may target only a disposable database ending in _poc or _test (never the integration-test database).'
}
if (Get-Service -Name $serviceName -ErrorAction SilentlyContinue) {
  throw "The $serviceName service already exists. Use the dedicated uninstall/upgrade procedure; this installer never overwrites a service."
}

if ($EnableLan) {
  if (-not (Test-ValidLanServerName $HostServerName)) {
    throw 'EnableLan requires HostServerName to be a valid clinic DNS name or private IPv4 address (not loopback).'
  }
  Assert-PrivateClientSubnet $AllowedClientSubnet
  if (-not (Get-Command New-NetFirewallRule -ErrorAction SilentlyContinue) -or
      -not (Get-Command Get-NetFirewallRule -ErrorAction SilentlyContinue) -or
      -not (Get-Command Remove-NetFirewallRule -ErrorAction SilentlyContinue)) {
    throw 'Windows Defender Firewall PowerShell cmdlets are required for an explicit LAN Host installation.'
  }
  if (@(Get-NetFirewallRule -DisplayName $firewallRuleName -ErrorAction SilentlyContinue).Count -gt 0) {
    throw "A firewall rule named '$firewallRuleName' already exists. Inspect it manually; the installer will not overwrite it."
  }
  $hostBindAddress = '0.0.0.0'
  $hostTlsServerName = $HostServerName.ToLowerInvariant()
  $hostLanEnabled = '1'
}
elseif (-not [string]::IsNullOrWhiteSpace($HostServerName) -or -not [string]::IsNullOrWhiteSpace($AllowedClientSubnet)) {
  throw 'HostServerName and AllowedClientSubnet are accepted only together with -EnableLan.'
}
$installRootExists = Test-Path -LiteralPath $installRoot
if ($installRootExists -and -not $Resume) {
  throw "The installation directory already exists. For a verified partial installation with no registered service, rerun with -Resume: $installRoot"
}
if ($Resume -and -not $installRootExists) {
  throw "Resume was requested but the partial installation directory does not exist: $installRoot"
}
if ($Resume) {
  foreach ($requiredPath in @(
    (Join-Path $installRoot 'node_modules\pg\package.json'),
    (Join-Path $installRoot 'runtime\node.exe'),
    (Join-Path $installRoot 'src\main.mjs'),
    (Join-Path $installRoot 'scripts\setup-host-tls.mjs'),
    (Join-Path $installRoot 'service\DRClinicHostService.cs')
  )) {
    if (-not (Test-Path -LiteralPath $requiredPath -PathType Leaf)) {
      throw "The existing partial installation is incomplete or unexpected; refusing automatic resume: $requiredPath"
    }
  }
  if ((Test-Path -LiteralPath $tlsDirectory) -or (Test-Path -LiteralPath $identityPath) -or (Test-Path -LiteralPath $trustBundlePath)) {
    throw 'TLS material already exists in an incomplete installation. It will not be overwritten; inspect the existing identity before continuing.'
  }
}
foreach ($folder in @('src', 'node_modules', 'scripts', 'service')) {
  if (-not (Test-Path -LiteralPath (Join-Path $repoHostDirectory $folder) -PathType Container)) {
    throw "Required Host source folder is missing: $folder"
  }
}
if (-not (Test-Path -LiteralPath $serviceSource -PathType Leaf)) {
  throw "Windows service wrapper source is missing: $serviceSource"
}
if (-not (Test-Path -LiteralPath $serviceInstallerSource -PathType Leaf)) {
  throw "Windows service installer helper source is missing: $serviceInstallerSource"
}


$dbPasswordSecure = Read-Host "PostgreSQL password for the restricted $pgUser role (will be DPAPI-protected for the service)" -AsSecureString
$dbPassword = Convert-SecureStringToPlainText $dbPasswordSecure
if ([string]::IsNullOrWhiteSpace($dbPassword) -or $dbPassword.Length -lt 16) {
  $dbPassword = $null
  throw 'The Runtime-role database password must contain at least 16 characters.'
}

try {
  New-Item -ItemType Directory -Path $installRoot -Force | Out-Null
  foreach ($folder in @('src', 'node_modules', 'scripts', 'service')) {
    $sourceFolder = Join-Path $repoHostDirectory $folder
    $destinationFolder = Join-Path $installRoot $folder
    New-Item -ItemType Directory -Path $destinationFolder -Force | Out-Null
    Get-ChildItem -LiteralPath $sourceFolder -Force |
      Copy-Item -Destination $destinationFolder -Recurse -Force
  }

  New-Item -ItemType Directory -Path $runtimeDirectory -Force | Out-Null
  $nodeRuntimeInstaller = Join-Path $repoHostDirectory 'scripts\install-host-node-runtime.ps1'
  if (-not (Test-Path -LiteralPath $nodeRuntimeInstaller -PathType Leaf)) {
    throw 'The pinned Windows-safe Node.js service runtime installer is missing.'
  }
  if (-not [string]::IsNullOrWhiteSpace($NodeArchivePath)) {
    & $nodeRuntimeInstaller -DestinationDirectory $runtimeDirectory -ArchivePath ([IO.Path]::GetFullPath($NodeArchivePath))
  }
  else {
    $bundledArchive = Join-Path $repoHostDirectory 'vendor\node-v24.22.3-win-x64.zip'
    if (Test-Path -LiteralPath $bundledArchive -PathType Leaf) {
      & $nodeRuntimeInstaller -DestinationDirectory $runtimeDirectory -ArchivePath $bundledArchive
    }
    else {
      & $nodeRuntimeInstaller -DestinationDirectory $runtimeDirectory
    }
  }
  Assert-NativeSuccess 'Installing the private checksum-verified Node.js service runtime'
  $runtimeNode = Join-Path $runtimeDirectory 'node.exe'
  $runtimeVersion = (& $runtimeNode --version).Trim()
  if ($LASTEXITCODE -ne 0 -or $runtimeVersion -ne 'v24.22.3') {
    throw "The private Windows service runtime must be Node.js v24.22.3; found $runtimeVersion."
  }
  Push-Location $installRoot
  try {
    $runtimeProbe = & $runtimeNode -e "const c=require('node:crypto'); c.randomBytes(64); require('pg'); process.stdout.write('HOST_RUNTIME_OK');"
    if ($LASTEXITCODE -ne 0 -or ($runtimeProbe -join '') -ne 'HOST_RUNTIME_OK') {
      throw 'The private Node runtime failed its CSPRNG or PostgreSQL driver preflight.'
    }
  }
  finally { Pop-Location }

  New-Item -ItemType Directory -Path $programDataRoot -Force | Out-Null
  New-Item -ItemType Directory -Path $serviceDataDirectory -Force | Out-Null
  New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null

  $frameworkCandidates = @(
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'),
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319')
  )
  $frameworkDirectory = $frameworkCandidates | Where-Object { Test-Path -LiteralPath (Join-Path $_ 'csc.exe') } | Select-Object -First 1
  if (-not $frameworkDirectory) {
    throw 'The .NET Framework C# compiler was not found. Install the .NET Framework 4.x developer/compiler tools before installing the service.'
  }
  $compiler = Join-Path $frameworkDirectory 'csc.exe'
  $compilerArguments = @(
    '/nologo',
    '/target:exe',
    "/out:$serviceExecutable",
    "/reference:$(Join-Path $frameworkDirectory 'System.dll')",
    "/reference:$(Join-Path $frameworkDirectory 'System.ServiceProcess.dll')",
    "/reference:$(Join-Path $frameworkDirectory 'System.Security.dll')",
    $serviceSource,
    $serviceInstallerSource
  )
  & $compiler @compilerArguments
  Assert-NativeSuccess 'Compiling the Windows service supervisor'

  # Create the virtual service account first so its service SID can receive
  # explicit read/execute and data-directory permissions.
  $binaryPath = '"' + $serviceExecutable + '" "' + $configPath + '"'
  New-HostServiceRegistration $serviceName 'DR Clinic Host POC' $binaryPath $serviceAccount
  & $sc sidtype $serviceName unrestricted | Out-Null
  Assert-NativeSuccess 'Enabling the service SID'

  Grant-PathAccess $installRoot "$($serviceAccount):(OI)(CI)(RX)" -Recursive
  Grant-PathAccess $programDataParent "$($serviceAccount):(RX)"
  Grant-PathAccess $programDataRoot "$($serviceAccount):(RX)"
  Grant-PathAccess $serviceDataDirectory "$($serviceAccount):(OI)(CI)(RX)"
  $logAclArguments = @(
    $logDirectory,
    '/inheritance:r',
    '/grant',
    "$($serviceAccount):(OI)(CI)(M)",
    '*S-1-5-18:(OI)(CI)(F)',
    '*S-1-5-32-544:(OI)(CI)(F)',
    '/C'
  )
  & $icacls @logAclArguments | Out-Null
  Assert-NativeSuccess 'Restricting the service log directory ACL'

  if (-not (Test-Path -LiteralPath $identityPath)) {
    $oldIdentity = $env:DR_HOST_TLS_IDENTITY_FILE
    $oldTrust = $env:DR_HOST_TRUST_BUNDLE_FILE
    $oldServerName = $env:DR_HOST_TLS_SERVER_NAME
    $oldNames = $env:DR_HOST_TLS_DNS_NAMES
    $locationPushed = $false
    try {
      $env:DR_HOST_TLS_IDENTITY_FILE = $identityPath
      $env:DR_HOST_TRUST_BUNDLE_FILE = $trustBundlePath
      $env:DR_HOST_TLS_SERVER_NAME = $hostTlsServerName
      $env:DR_HOST_TLS_DNS_NAMES = "localhost,127.0.0.1,::1,$hostTlsServerName"
      Push-Location $installRoot
      $locationPushed = $true
      & $runtimeNode (Join-Path $installRoot 'scripts\setup-host-tls.mjs')
      Assert-NativeSuccess 'Provisioning the Host HTTPS identity'
    }
    finally {
      if ($locationPushed) { Pop-Location }
      foreach ($entry in @(
        @{ Name = 'DR_HOST_TLS_IDENTITY_FILE'; Value = $oldIdentity },
        @{ Name = 'DR_HOST_TRUST_BUNDLE_FILE'; Value = $oldTrust },
        @{ Name = 'DR_HOST_TLS_SERVER_NAME'; Value = $oldServerName },
        @{ Name = 'DR_HOST_TLS_DNS_NAMES'; Value = $oldNames }
      )) {
        if ($null -eq $entry.Value) { Remove-Item "Env:$($entry.Name)" -ErrorAction SilentlyContinue }
        else { Set-Item "Env:$($entry.Name)" $entry.Value }
      }
    }
  }
  if (-not (Test-Path -LiteralPath $identityPath -PathType Leaf) -or
    -not (Test-Path -LiteralPath $trustBundlePath -PathType Leaf)) {
    throw 'The Host TLS identity or public trust bundle is missing.'
  }
  Grant-PathAccess $tlsDirectory "$($serviceAccount):(OI)(CI)(RX)" -Recursive

  $configuration = [ordered]@{
    nodeExePath = $runtimeNode
    hostDirectory = $installRoot
    hostTlsIdentityFile = $identityPath
    logDirectory = $logDirectory
    pgHost = $pgHost
    pgPort = $pgPort
    pgDatabase = $DatabaseName
    pgUser = $pgUser
    pgPassword = $dbPassword
    hostPort = $hostPort
    hostBindAddress = $hostBindAddress
    hostTlsServerName = $hostTlsServerName
    hostLanEnabled = $hostLanEnabled
  }
  $lines = @('version=2')
  foreach ($key in $configuration.Keys) {
    $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$configuration[$key]))
    $lines += "$key=$encoded"
  }
  $plainConfiguration = [Text.Encoding]::UTF8.GetBytes(($lines -join [Environment]::NewLine))
  Add-Type -AssemblyName System.Security
  $protectedConfiguration = [Security.Cryptography.ProtectedData]::Protect(
    $plainConfiguration,
    $entropy,
    [Security.Cryptography.DataProtectionScope]::LocalMachine
  )
  [IO.File]::WriteAllBytes($configPath, $protectedConfiguration)

  $configAclArguments = @(
    $serviceDataDirectory,
    '/inheritance:r',
    '/grant',
    "$($serviceAccount):(OI)(CI)(RX)",
    '*S-1-5-18:(OI)(CI)(F)',
    '*S-1-5-32-544:(OI)(CI)(F)',
    '/C'
  )
  & $icacls @configAclArguments | Out-Null
  Assert-NativeSuccess 'Restricting the protected service configuration ACL'

  & $sc config $serviceName start= delayed-auto | Out-Null
  Assert-NativeSuccess 'Configuring delayed automatic service startup'
  & $sc failure $serviceName reset= 86400 actions= 'restart/5000/restart/15000/restart/60000' | Out-Null
  Assert-NativeSuccess 'Configuring SCM restart recovery'
  & $sc failureflag $serviceName 1 | Out-Null
  Assert-NativeSuccess 'Enabling recovery actions for non-zero service exits'

  if ($EnableLan) {
    $firewallParameters = @{
      DisplayName = $firewallRuleName
      Description = 'DR Clinic Host POC HTTPS; inbound TCP only from the explicitly approved private clinic subnet.'
      Direction = 'Inbound'
      Action = 'Allow'
      Protocol = 'TCP'
      LocalPort = $hostPort
      Program = $runtimeNode
      RemoteAddress = $AllowedClientSubnet
      Profile = @('Domain', 'Private')
      EdgeTraversalPolicy = 'Block'
      Enabled = 'True'
    }
    $null = New-NetFirewallRule @firewallParameters -ErrorAction Stop
    $firewallRuleCreated = $true
  }

  & $sc start $serviceName | Out-Null
  Assert-NativeSuccess 'Starting the Host service'
  $deadline = [DateTime]::UtcNow.AddSeconds(45)
  do {
    Start-Sleep -Milliseconds 500
    $service = Get-Service -Name $serviceName
    if ($service.Status -eq 'Running') { break }
    if ($service.Status -eq 'Stopped') {
      throw 'The Host service stopped during startup. Inspect the protected service log directory and Windows Service Control Manager events.'
    }
  } while ([DateTime]::UtcNow -lt $deadline)
  if ($service.Status -ne 'Running') { throw 'The Host service did not reach Running state within 45 seconds.' }

  Write-Host ''
  Write-Host 'HOST_SERVICE_INSTALLED_AND_RUNNING'
  Write-Host "Service: $serviceName ($serviceAccount)"
  Write-Host "Service Node runtime: $((& $runtimeNode --version).Trim())"
  Write-Host "Database: $pgUser@$pgHost/$DatabaseName"
  if ($EnableLan) {
    Write-Host "Host URL: https://\${hostTlsServerName}:$hostPort"
    Write-Host "LAN firewall: TCP $hostPort from $AllowedClientSubnet on Domain/Private profiles only"
  }
  else {
    Write-Host "Host URL: https://127.0.0.1:$hostPort"
    Write-Host 'LAN binding and firewall rules remain disabled.'
  }
  Write-Host "Protected Host identity: $identityPath"
  Write-Host "Public trust bundle (transfer out of band): $trustBundlePath"
  Write-Host "Service logs: $logDirectory"
  Write-Host 'The service uses a DPAPI LocalMachine-protected configuration and does not load the developer .env file.'
}
catch {
  if ($firewallRuleCreated) {
    try { Remove-NetFirewallRule -DisplayName $firewallRuleName -ErrorAction Stop } catch { }
  }
  try {
    $failedService = Get-Service -Name $serviceName -ErrorAction Stop
    if ($failedService.Status -ne 'Stopped') {
      & $sc stop $serviceName | Out-Null
      $deadline = [DateTime]::UtcNow.AddSeconds(20)
      do {
        Start-Sleep -Milliseconds 300
        $failedService = Get-Service -Name $serviceName
      } while ($failedService.Status -ne 'Stopped' -and [DateTime]::UtcNow -lt $deadline)
    }
  }
  catch { }
  throw
}
finally {
  $dbPassword = $null
  $plainConfiguration = $null
  $protectedConfiguration = $null
  $lines = $null
  $configuration = $null
  $dbPasswordSecure = $null
  [GC]::Collect()
}

}

function Assert-PrivateClientSubnet([string]$Subnet) {
  if ($Subnet -notmatch '^(\d{1,3}(?:[.]\d{1,3}){3})/(\d{1,2})

function Grant-PathAccess([string]$Path, [string]$Rule, [switch]$Recursive) {
  $arguments = @($Path, '/grant', $Rule, '/C')
  if ($Recursive) { $arguments += '/T' }
  & $icacls @arguments | Out-Null
  Assert-NativeSuccess "ACL update for $Path"
}

function New-HostServiceRegistration([string]$Name, [string]$DisplayName, [string]$BinaryPath, [string]$Account) {
  $assembly = [Reflection.Assembly]::LoadFrom($serviceExecutable)
  $installerType = $assembly.GetType('DrHostScmNative', $true)
  $installerMethod = $installerType.GetMethod('CreateVirtualAccountService')
  if (-not $installerMethod) {
    throw 'The compiled Host service assembly does not contain its SCM registration helper.'
  }
  [void]$installerMethod.Invoke($null, [object[]]@($Name, $DisplayName, $BinaryPath, $Account))
}

function Convert-SecureStringToPlainText([Security.SecureString]$Value) {
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
  try {
    return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
  }
  finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
  }
}

if (-not $env:OS -or $env:OS -ne 'Windows_NT') { throw 'This installer is supported on Windows only.' }
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Run this installer from an elevated Windows PowerShell terminal (Run as administrator).'
}
if ($DatabaseName -eq 'dr_host_integration_poc' -or
    ($DatabaseName -notlike '*_poc' -and $DatabaseName -notlike '*_test')) {
  throw 'The POC Windows service may target only a disposable database ending in _poc or _test (never the integration-test database).'
}
if (Get-Service -Name $serviceName -ErrorAction SilentlyContinue) {
  throw "The $serviceName service already exists. Use the dedicated uninstall/upgrade procedure; this installer never overwrites a service."
}
$installRootExists = Test-Path -LiteralPath $installRoot
if ($installRootExists -and -not $Resume) {
  throw "The installation directory already exists. For a verified partial installation with no registered service, rerun with -Resume: $installRoot"
}
if ($Resume -and -not $installRootExists) {
  throw "Resume was requested but the partial installation directory does not exist: $installRoot"
}
if ($Resume) {
  foreach ($requiredPath in @(
    (Join-Path $installRoot 'node_modules\pg\package.json'),
    (Join-Path $installRoot 'runtime\node.exe'),
    (Join-Path $installRoot 'src\main.mjs'),
    (Join-Path $installRoot 'scripts\setup-host-tls.mjs'),
    (Join-Path $installRoot 'service\DRClinicHostService.cs')
  )) {
    if (-not (Test-Path -LiteralPath $requiredPath -PathType Leaf)) {
      throw "The existing partial installation is incomplete or unexpected; refusing automatic resume: $requiredPath"
    }
  }
  if ((Test-Path -LiteralPath $tlsDirectory) -or (Test-Path -LiteralPath $identityPath) -or (Test-Path -LiteralPath $trustBundlePath)) {
    throw 'TLS material already exists in an incomplete installation. It will not be overwritten; inspect the existing identity before continuing.'
  }
}
foreach ($folder in @('src', 'node_modules', 'scripts', 'service')) {
  if (-not (Test-Path -LiteralPath (Join-Path $repoHostDirectory $folder) -PathType Container)) {
    throw "Required Host source folder is missing: $folder"
  }
}
if (-not (Test-Path -LiteralPath $serviceSource -PathType Leaf)) {
  throw "Windows service wrapper source is missing: $serviceSource"
}
if (-not (Test-Path -LiteralPath $serviceInstallerSource -PathType Leaf)) {
  throw "Windows service installer helper source is missing: $serviceInstallerSource"
}


$dbPasswordSecure = Read-Host "PostgreSQL password for the restricted $pgUser role (will be DPAPI-protected for the service)" -AsSecureString
$dbPassword = Convert-SecureStringToPlainText $dbPasswordSecure
if ([string]::IsNullOrWhiteSpace($dbPassword) -or $dbPassword.Length -lt 16) {
  $dbPassword = $null
  throw 'The Runtime-role database password must contain at least 16 characters.'
}

try {
  New-Item -ItemType Directory -Path $installRoot -Force | Out-Null
  foreach ($folder in @('src', 'node_modules', 'scripts', 'service')) {
    $sourceFolder = Join-Path $repoHostDirectory $folder
    $destinationFolder = Join-Path $installRoot $folder
    New-Item -ItemType Directory -Path $destinationFolder -Force | Out-Null
    Get-ChildItem -LiteralPath $sourceFolder -Force |
      Copy-Item -Destination $destinationFolder -Recurse -Force
  }

  New-Item -ItemType Directory -Path $runtimeDirectory -Force | Out-Null
  $nodeRuntimeInstaller = Join-Path $repoHostDirectory 'scripts\install-host-node-runtime.ps1'
  if (-not (Test-Path -LiteralPath $nodeRuntimeInstaller -PathType Leaf)) {
    throw 'The pinned Windows-safe Node.js service runtime installer is missing.'
  }
  if (-not [string]::IsNullOrWhiteSpace($NodeArchivePath)) {
    & $nodeRuntimeInstaller -DestinationDirectory $runtimeDirectory -ArchivePath ([IO.Path]::GetFullPath($NodeArchivePath))
  }
  else {
    $bundledArchive = Join-Path $repoHostDirectory 'vendor\node-v24.22.3-win-x64.zip'
    if (Test-Path -LiteralPath $bundledArchive -PathType Leaf) {
      & $nodeRuntimeInstaller -DestinationDirectory $runtimeDirectory -ArchivePath $bundledArchive
    }
    else {
      & $nodeRuntimeInstaller -DestinationDirectory $runtimeDirectory
    }
  }
  Assert-NativeSuccess 'Installing the private checksum-verified Node.js service runtime'
  $runtimeNode = Join-Path $runtimeDirectory 'node.exe'
  $runtimeVersion = (& $runtimeNode --version).Trim()
  if ($LASTEXITCODE -ne 0 -or $runtimeVersion -ne 'v24.22.3') {
    throw "The private Windows service runtime must be Node.js v24.22.3; found $runtimeVersion."
  }
  Push-Location $installRoot
  try {
    $runtimeProbe = & $runtimeNode -e "const c=require('node:crypto'); c.randomBytes(64); require('pg'); process.stdout.write('HOST_RUNTIME_OK');"
    if ($LASTEXITCODE -ne 0 -or ($runtimeProbe -join '') -ne 'HOST_RUNTIME_OK') {
      throw 'The private Node runtime failed its CSPRNG or PostgreSQL driver preflight.'
    }
  }
  finally { Pop-Location }

  New-Item -ItemType Directory -Path $programDataRoot -Force | Out-Null
  New-Item -ItemType Directory -Path $serviceDataDirectory -Force | Out-Null
  New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null

  $frameworkCandidates = @(
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'),
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319')
  )
  $frameworkDirectory = $frameworkCandidates | Where-Object { Test-Path -LiteralPath (Join-Path $_ 'csc.exe') } | Select-Object -First 1
  if (-not $frameworkDirectory) {
    throw 'The .NET Framework C# compiler was not found. Install the .NET Framework 4.x developer/compiler tools before installing the service.'
  }
  $compiler = Join-Path $frameworkDirectory 'csc.exe'
  $compilerArguments = @(
    '/nologo',
    '/target:exe',
    "/out:$serviceExecutable",
    "/reference:$(Join-Path $frameworkDirectory 'System.dll')",
    "/reference:$(Join-Path $frameworkDirectory 'System.ServiceProcess.dll')",
    "/reference:$(Join-Path $frameworkDirectory 'System.Security.dll')",
    $serviceSource,
    $serviceInstallerSource
  )
  & $compiler @compilerArguments
  Assert-NativeSuccess 'Compiling the Windows service supervisor'

  # Create the virtual service account first so its service SID can receive
  # explicit read/execute and data-directory permissions.
  $binaryPath = '"' + $serviceExecutable + '" "' + $configPath + '"'
  New-HostServiceRegistration $serviceName 'DR Clinic Host POC' $binaryPath $serviceAccount
  & $sc sidtype $serviceName unrestricted | Out-Null
  Assert-NativeSuccess 'Enabling the service SID'

  Grant-PathAccess $installRoot "$($serviceAccount):(OI)(CI)(RX)" -Recursive
  Grant-PathAccess $programDataParent "$($serviceAccount):(RX)"
  Grant-PathAccess $programDataRoot "$($serviceAccount):(RX)"
  Grant-PathAccess $serviceDataDirectory "$($serviceAccount):(OI)(CI)(RX)"
  $logAclArguments = @(
    $logDirectory,
    '/inheritance:r',
    '/grant',
    "$($serviceAccount):(OI)(CI)(M)",
    '*S-1-5-18:(OI)(CI)(F)',
    '*S-1-5-32-544:(OI)(CI)(F)',
    '/C'
  )
  & $icacls @logAclArguments | Out-Null
  Assert-NativeSuccess 'Restricting the service log directory ACL'

  if (-not (Test-Path -LiteralPath $identityPath)) {
    $oldIdentity = $env:DR_HOST_TLS_IDENTITY_FILE
    $oldTrust = $env:DR_HOST_TRUST_BUNDLE_FILE
    $oldServerName = $env:DR_HOST_TLS_SERVER_NAME
    $oldNames = $env:DR_HOST_TLS_DNS_NAMES
    $locationPushed = $false
    try {
      $env:DR_HOST_TLS_IDENTITY_FILE = $identityPath
      $env:DR_HOST_TRUST_BUNDLE_FILE = $trustBundlePath
      $env:DR_HOST_TLS_SERVER_NAME = '127.0.0.1'
      $env:DR_HOST_TLS_DNS_NAMES = 'localhost,127.0.0.1,::1'
      Push-Location $installRoot
      $locationPushed = $true
      & $runtimeNode (Join-Path $installRoot 'scripts\setup-host-tls.mjs')
      Assert-NativeSuccess 'Provisioning the Host HTTPS identity'
    }
    finally {
      if ($locationPushed) { Pop-Location }
      foreach ($entry in @(
        @{ Name = 'DR_HOST_TLS_IDENTITY_FILE'; Value = $oldIdentity },
        @{ Name = 'DR_HOST_TRUST_BUNDLE_FILE'; Value = $oldTrust },
        @{ Name = 'DR_HOST_TLS_SERVER_NAME'; Value = $oldServerName },
        @{ Name = 'DR_HOST_TLS_DNS_NAMES'; Value = $oldNames }
      )) {
        if ($null -eq $entry.Value) { Remove-Item "Env:$($entry.Name)" -ErrorAction SilentlyContinue }
        else { Set-Item "Env:$($entry.Name)" $entry.Value }
      }
    }
  }
  if (-not (Test-Path -LiteralPath $identityPath -PathType Leaf) -or
    -not (Test-Path -LiteralPath $trustBundlePath -PathType Leaf)) {
    throw 'The Host TLS identity or public trust bundle is missing.'
  }
  Grant-PathAccess $tlsDirectory "$($serviceAccount):(OI)(CI)(RX)" -Recursive

  $configuration = [ordered]@{
    nodeExePath = $runtimeNode
    hostDirectory = $installRoot
    hostTlsIdentityFile = $identityPath
    logDirectory = $logDirectory
    pgHost = $pgHost
    pgPort = $pgPort
    pgDatabase = $DatabaseName
    pgUser = $pgUser
    pgPassword = $dbPassword
    hostPort = $hostPort
  }
  $lines = @('version=1')
  foreach ($key in $configuration.Keys) {
    $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$configuration[$key]))
    $lines += "$key=$encoded"
  }
  $plainConfiguration = [Text.Encoding]::UTF8.GetBytes(($lines -join [Environment]::NewLine))
  Add-Type -AssemblyName System.Security
  $protectedConfiguration = [Security.Cryptography.ProtectedData]::Protect(
    $plainConfiguration,
    $entropy,
    [Security.Cryptography.DataProtectionScope]::LocalMachine
  )
  [IO.File]::WriteAllBytes($configPath, $protectedConfiguration)

  $configAclArguments = @(
    $serviceDataDirectory,
    '/inheritance:r',
    '/grant',
    "$($serviceAccount):(OI)(CI)(RX)",
    '*S-1-5-18:(OI)(CI)(F)',
    '*S-1-5-32-544:(OI)(CI)(F)',
    '/C'
  )
  & $icacls @configAclArguments | Out-Null
  Assert-NativeSuccess 'Restricting the protected service configuration ACL'

  & $sc config $serviceName start= delayed-auto | Out-Null
  Assert-NativeSuccess 'Configuring delayed automatic service startup'
  & $sc failure $serviceName reset= 86400 actions= 'restart/5000/restart/15000/restart/60000' | Out-Null
  Assert-NativeSuccess 'Configuring SCM restart recovery'
  & $sc failureflag $serviceName 1 | Out-Null
  Assert-NativeSuccess 'Enabling recovery actions for non-zero service exits'

  & $sc start $serviceName | Out-Null
  Assert-NativeSuccess 'Starting the Host service'
  $deadline = [DateTime]::UtcNow.AddSeconds(45)
  do {
    Start-Sleep -Milliseconds 500
    $service = Get-Service -Name $serviceName
    if ($service.Status -eq 'Running') { break }
    if ($service.Status -eq 'Stopped') {
      throw 'The Host service stopped during startup. Inspect the protected service log directory and Windows Service Control Manager events.'
    }
  } while ([DateTime]::UtcNow -lt $deadline)
  if ($service.Status -ne 'Running') { throw 'The Host service did not reach Running state within 45 seconds.' }

  Write-Host ''
  Write-Host 'HOST_SERVICE_INSTALLED_AND_RUNNING'
  Write-Host "Service: $serviceName ($serviceAccount)"
  Write-Host "Service Node runtime: $((& $runtimeNode --version).Trim())"
  Write-Host "Database: $pgUser@$pgHost/$DatabaseName"
  Write-Host "Host URL: https://127.0.0.1:$hostPort"
  Write-Host "Protected Host identity: $identityPath"
  Write-Host "Public trust bundle (transfer out of band): $trustBundlePath"
  Write-Host "Service logs: $logDirectory"
  Write-Host 'The service uses a DPAPI LocalMachine-protected configuration and does not load the developer .env file.'
  Write-Host 'LAN binding remains disabled.'
}
finally {
  $dbPassword = $null
  $plainConfiguration = $null
  $protectedConfiguration = $null
  $lines = $null
  $configuration = $null
  $dbPasswordSecure = $null
  [GC]::Collect()
}
) {
    throw 'AllowedClientSubnet must be a canonical private IPv4 CIDR, for example 192.168.10.0/24.'
  }
  $addressText = $Matches[1]
  $prefix = [int]$Matches[2]
  $parsed = $null
  if (-not [System.Net.IPAddress]::TryParse($addressText, [ref]$parsed) -or
      $parsed.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork -or
      -not (Test-PrivateIpv4 $addressText) -or $prefix -lt 16 -or $prefix -gt 32) {
    throw 'AllowedClientSubnet must stay within one RFC1918 /16 or a narrower subnet (prefix /16 through /32).'
  }
  $octets = $parsed.GetAddressBytes()
  $fullBytes = [int][Math]::Floor($prefix / 8)
  $remainingBits = $prefix % 8
  $zeroStart = $fullBytes
  if ($remainingBits -gt 0) {
    $mask = [int](256 - [Math]::Pow(2, 8 - $remainingBits))
    if (([int]$octets[$fullBytes] -band $mask) -ne [int]$octets[$fullBytes]) {
      throw 'AllowedClientSubnet must use the canonical network address, not a host address.'
    }
    $zeroStart = $fullBytes + 1
  }
  for ($index = $zeroStart; $index -lt 4; $index++) {
    if ($octets[$index] -ne 0) {
      throw 'AllowedClientSubnet must use the canonical network address, not a host address.'
    }
  }
}

function Grant-PathAccess([string]$Path, [string]$Rule, [switch]$Recursive) {
  $arguments = @($Path, '/grant', $Rule, '/C')
  if ($Recursive) { $arguments += '/T' }
  & $icacls @arguments | Out-Null
  Assert-NativeSuccess "ACL update for $Path"
}

function New-HostServiceRegistration([string]$Name, [string]$DisplayName, [string]$BinaryPath, [string]$Account) {
  $assembly = [Reflection.Assembly]::LoadFrom($serviceExecutable)
  $installerType = $assembly.GetType('DrHostScmNative', $true)
  $installerMethod = $installerType.GetMethod('CreateVirtualAccountService')
  if (-not $installerMethod) {
    throw 'The compiled Host service assembly does not contain its SCM registration helper.'
  }
  [void]$installerMethod.Invoke($null, [object[]]@($Name, $DisplayName, $BinaryPath, $Account))
}

function Convert-SecureStringToPlainText([Security.SecureString]$Value) {
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
  try {
    return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
  }
  finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
  }
}

if (-not $env:OS -or $env:OS -ne 'Windows_NT') { throw 'This installer is supported on Windows only.' }
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Run this installer from an elevated Windows PowerShell terminal (Run as administrator).'
}
if ($DatabaseName -eq 'dr_host_integration_poc' -or
    ($DatabaseName -notlike '*_poc' -and $DatabaseName -notlike '*_test')) {
  throw 'The POC Windows service may target only a disposable database ending in _poc or _test (never the integration-test database).'
}
if (Get-Service -Name $serviceName -ErrorAction SilentlyContinue) {
  throw "The $serviceName service already exists. Use the dedicated uninstall/upgrade procedure; this installer never overwrites a service."
}
$installRootExists = Test-Path -LiteralPath $installRoot
if ($installRootExists -and -not $Resume) {
  throw "The installation directory already exists. For a verified partial installation with no registered service, rerun with -Resume: $installRoot"
}
if ($Resume -and -not $installRootExists) {
  throw "Resume was requested but the partial installation directory does not exist: $installRoot"
}
if ($Resume) {
  foreach ($requiredPath in @(
    (Join-Path $installRoot 'node_modules\pg\package.json'),
    (Join-Path $installRoot 'runtime\node.exe'),
    (Join-Path $installRoot 'src\main.mjs'),
    (Join-Path $installRoot 'scripts\setup-host-tls.mjs'),
    (Join-Path $installRoot 'service\DRClinicHostService.cs')
  )) {
    if (-not (Test-Path -LiteralPath $requiredPath -PathType Leaf)) {
      throw "The existing partial installation is incomplete or unexpected; refusing automatic resume: $requiredPath"
    }
  }
  if ((Test-Path -LiteralPath $tlsDirectory) -or (Test-Path -LiteralPath $identityPath) -or (Test-Path -LiteralPath $trustBundlePath)) {
    throw 'TLS material already exists in an incomplete installation. It will not be overwritten; inspect the existing identity before continuing.'
  }
}
foreach ($folder in @('src', 'node_modules', 'scripts', 'service')) {
  if (-not (Test-Path -LiteralPath (Join-Path $repoHostDirectory $folder) -PathType Container)) {
    throw "Required Host source folder is missing: $folder"
  }
}
if (-not (Test-Path -LiteralPath $serviceSource -PathType Leaf)) {
  throw "Windows service wrapper source is missing: $serviceSource"
}
if (-not (Test-Path -LiteralPath $serviceInstallerSource -PathType Leaf)) {
  throw "Windows service installer helper source is missing: $serviceInstallerSource"
}


$dbPasswordSecure = Read-Host "PostgreSQL password for the restricted $pgUser role (will be DPAPI-protected for the service)" -AsSecureString
$dbPassword = Convert-SecureStringToPlainText $dbPasswordSecure
if ([string]::IsNullOrWhiteSpace($dbPassword) -or $dbPassword.Length -lt 16) {
  $dbPassword = $null
  throw 'The Runtime-role database password must contain at least 16 characters.'
}

try {
  New-Item -ItemType Directory -Path $installRoot -Force | Out-Null
  foreach ($folder in @('src', 'node_modules', 'scripts', 'service')) {
    $sourceFolder = Join-Path $repoHostDirectory $folder
    $destinationFolder = Join-Path $installRoot $folder
    New-Item -ItemType Directory -Path $destinationFolder -Force | Out-Null
    Get-ChildItem -LiteralPath $sourceFolder -Force |
      Copy-Item -Destination $destinationFolder -Recurse -Force
  }

  New-Item -ItemType Directory -Path $runtimeDirectory -Force | Out-Null
  $nodeRuntimeInstaller = Join-Path $repoHostDirectory 'scripts\install-host-node-runtime.ps1'
  if (-not (Test-Path -LiteralPath $nodeRuntimeInstaller -PathType Leaf)) {
    throw 'The pinned Windows-safe Node.js service runtime installer is missing.'
  }
  if (-not [string]::IsNullOrWhiteSpace($NodeArchivePath)) {
    & $nodeRuntimeInstaller -DestinationDirectory $runtimeDirectory -ArchivePath ([IO.Path]::GetFullPath($NodeArchivePath))
  }
  else {
    $bundledArchive = Join-Path $repoHostDirectory 'vendor\node-v24.22.3-win-x64.zip'
    if (Test-Path -LiteralPath $bundledArchive -PathType Leaf) {
      & $nodeRuntimeInstaller -DestinationDirectory $runtimeDirectory -ArchivePath $bundledArchive
    }
    else {
      & $nodeRuntimeInstaller -DestinationDirectory $runtimeDirectory
    }
  }
  Assert-NativeSuccess 'Installing the private checksum-verified Node.js service runtime'
  $runtimeNode = Join-Path $runtimeDirectory 'node.exe'
  $runtimeVersion = (& $runtimeNode --version).Trim()
  if ($LASTEXITCODE -ne 0 -or $runtimeVersion -ne 'v24.22.3') {
    throw "The private Windows service runtime must be Node.js v24.22.3; found $runtimeVersion."
  }
  Push-Location $installRoot
  try {
    $runtimeProbe = & $runtimeNode -e "const c=require('node:crypto'); c.randomBytes(64); require('pg'); process.stdout.write('HOST_RUNTIME_OK');"
    if ($LASTEXITCODE -ne 0 -or ($runtimeProbe -join '') -ne 'HOST_RUNTIME_OK') {
      throw 'The private Node runtime failed its CSPRNG or PostgreSQL driver preflight.'
    }
  }
  finally { Pop-Location }

  New-Item -ItemType Directory -Path $programDataRoot -Force | Out-Null
  New-Item -ItemType Directory -Path $serviceDataDirectory -Force | Out-Null
  New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null

  $frameworkCandidates = @(
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'),
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319')
  )
  $frameworkDirectory = $frameworkCandidates | Where-Object { Test-Path -LiteralPath (Join-Path $_ 'csc.exe') } | Select-Object -First 1
  if (-not $frameworkDirectory) {
    throw 'The .NET Framework C# compiler was not found. Install the .NET Framework 4.x developer/compiler tools before installing the service.'
  }
  $compiler = Join-Path $frameworkDirectory 'csc.exe'
  $compilerArguments = @(
    '/nologo',
    '/target:exe',
    "/out:$serviceExecutable",
    "/reference:$(Join-Path $frameworkDirectory 'System.dll')",
    "/reference:$(Join-Path $frameworkDirectory 'System.ServiceProcess.dll')",
    "/reference:$(Join-Path $frameworkDirectory 'System.Security.dll')",
    $serviceSource,
    $serviceInstallerSource
  )
  & $compiler @compilerArguments
  Assert-NativeSuccess 'Compiling the Windows service supervisor'

  # Create the virtual service account first so its service SID can receive
  # explicit read/execute and data-directory permissions.
  $binaryPath = '"' + $serviceExecutable + '" "' + $configPath + '"'
  New-HostServiceRegistration $serviceName 'DR Clinic Host POC' $binaryPath $serviceAccount
  & $sc sidtype $serviceName unrestricted | Out-Null
  Assert-NativeSuccess 'Enabling the service SID'

  Grant-PathAccess $installRoot "$($serviceAccount):(OI)(CI)(RX)" -Recursive
  Grant-PathAccess $programDataParent "$($serviceAccount):(RX)"
  Grant-PathAccess $programDataRoot "$($serviceAccount):(RX)"
  Grant-PathAccess $serviceDataDirectory "$($serviceAccount):(OI)(CI)(RX)"
  $logAclArguments = @(
    $logDirectory,
    '/inheritance:r',
    '/grant',
    "$($serviceAccount):(OI)(CI)(M)",
    '*S-1-5-18:(OI)(CI)(F)',
    '*S-1-5-32-544:(OI)(CI)(F)',
    '/C'
  )
  & $icacls @logAclArguments | Out-Null
  Assert-NativeSuccess 'Restricting the service log directory ACL'

  if (-not (Test-Path -LiteralPath $identityPath)) {
    $oldIdentity = $env:DR_HOST_TLS_IDENTITY_FILE
    $oldTrust = $env:DR_HOST_TRUST_BUNDLE_FILE
    $oldServerName = $env:DR_HOST_TLS_SERVER_NAME
    $oldNames = $env:DR_HOST_TLS_DNS_NAMES
    $locationPushed = $false
    try {
      $env:DR_HOST_TLS_IDENTITY_FILE = $identityPath
      $env:DR_HOST_TRUST_BUNDLE_FILE = $trustBundlePath
      $env:DR_HOST_TLS_SERVER_NAME = '127.0.0.1'
      $env:DR_HOST_TLS_DNS_NAMES = 'localhost,127.0.0.1,::1'
      Push-Location $installRoot
      $locationPushed = $true
      & $runtimeNode (Join-Path $installRoot 'scripts\setup-host-tls.mjs')
      Assert-NativeSuccess 'Provisioning the Host HTTPS identity'
    }
    finally {
      if ($locationPushed) { Pop-Location }
      foreach ($entry in @(
        @{ Name = 'DR_HOST_TLS_IDENTITY_FILE'; Value = $oldIdentity },
        @{ Name = 'DR_HOST_TRUST_BUNDLE_FILE'; Value = $oldTrust },
        @{ Name = 'DR_HOST_TLS_SERVER_NAME'; Value = $oldServerName },
        @{ Name = 'DR_HOST_TLS_DNS_NAMES'; Value = $oldNames }
      )) {
        if ($null -eq $entry.Value) { Remove-Item "Env:$($entry.Name)" -ErrorAction SilentlyContinue }
        else { Set-Item "Env:$($entry.Name)" $entry.Value }
      }
    }
  }
  if (-not (Test-Path -LiteralPath $identityPath -PathType Leaf) -or
    -not (Test-Path -LiteralPath $trustBundlePath -PathType Leaf)) {
    throw 'The Host TLS identity or public trust bundle is missing.'
  }
  Grant-PathAccess $tlsDirectory "$($serviceAccount):(OI)(CI)(RX)" -Recursive

  $configuration = [ordered]@{
    nodeExePath = $runtimeNode
    hostDirectory = $installRoot
    hostTlsIdentityFile = $identityPath
    logDirectory = $logDirectory
    pgHost = $pgHost
    pgPort = $pgPort
    pgDatabase = $DatabaseName
    pgUser = $pgUser
    pgPassword = $dbPassword
    hostPort = $hostPort
  }
  $lines = @('version=1')
  foreach ($key in $configuration.Keys) {
    $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$configuration[$key]))
    $lines += "$key=$encoded"
  }
  $plainConfiguration = [Text.Encoding]::UTF8.GetBytes(($lines -join [Environment]::NewLine))
  Add-Type -AssemblyName System.Security
  $protectedConfiguration = [Security.Cryptography.ProtectedData]::Protect(
    $plainConfiguration,
    $entropy,
    [Security.Cryptography.DataProtectionScope]::LocalMachine
  )
  [IO.File]::WriteAllBytes($configPath, $protectedConfiguration)

  $configAclArguments = @(
    $serviceDataDirectory,
    '/inheritance:r',
    '/grant',
    "$($serviceAccount):(OI)(CI)(RX)",
    '*S-1-5-18:(OI)(CI)(F)',
    '*S-1-5-32-544:(OI)(CI)(F)',
    '/C'
  )
  & $icacls @configAclArguments | Out-Null
  Assert-NativeSuccess 'Restricting the protected service configuration ACL'

  & $sc config $serviceName start= delayed-auto | Out-Null
  Assert-NativeSuccess 'Configuring delayed automatic service startup'
  & $sc failure $serviceName reset= 86400 actions= 'restart/5000/restart/15000/restart/60000' | Out-Null
  Assert-NativeSuccess 'Configuring SCM restart recovery'
  & $sc failureflag $serviceName 1 | Out-Null
  Assert-NativeSuccess 'Enabling recovery actions for non-zero service exits'

  & $sc start $serviceName | Out-Null
  Assert-NativeSuccess 'Starting the Host service'
  $deadline = [DateTime]::UtcNow.AddSeconds(45)
  do {
    Start-Sleep -Milliseconds 500
    $service = Get-Service -Name $serviceName
    if ($service.Status -eq 'Running') { break }
    if ($service.Status -eq 'Stopped') {
      throw 'The Host service stopped during startup. Inspect the protected service log directory and Windows Service Control Manager events.'
    }
  } while ([DateTime]::UtcNow -lt $deadline)
  if ($service.Status -ne 'Running') { throw 'The Host service did not reach Running state within 45 seconds.' }

  Write-Host ''
  Write-Host 'HOST_SERVICE_INSTALLED_AND_RUNNING'
  Write-Host "Service: $serviceName ($serviceAccount)"
  Write-Host "Service Node runtime: $((& $runtimeNode --version).Trim())"
  Write-Host "Database: $pgUser@$pgHost/$DatabaseName"
  Write-Host "Host URL: https://127.0.0.1:$hostPort"
  Write-Host "Protected Host identity: $identityPath"
  Write-Host "Public trust bundle (transfer out of band): $trustBundlePath"
  Write-Host "Service logs: $logDirectory"
  Write-Host 'The service uses a DPAPI LocalMachine-protected configuration and does not load the developer .env file.'
  Write-Host 'LAN binding remains disabled.'
}
finally {
  $dbPassword = $null
  $plainConfiguration = $null
  $protectedConfiguration = $null
  $lines = $null
  $configuration = $null
  $dbPasswordSecure = $null
  [GC]::Collect()
}
