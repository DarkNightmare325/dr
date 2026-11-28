$ErrorActionPreference = 'Stop'

$serviceName = 'DRClinicHostPoc'
$serviceAccount = "NT SERVICE\$serviceName"
$installRoot = Join-Path $env:ProgramFiles 'DR Clinic\Host POC'
$serviceDirectory = Join-Path $installRoot 'service'
$serviceExecutable = Join-Path $serviceDirectory 'DRClinicHostService.exe'
$configPath = Join-Path $env:ProgramData 'DR Clinic\Host\Service\service-config.dpapi'
$bootstrapLog = Join-Path $env:ProgramData 'DR Clinic\Host\Logs\service-bootstrap.log'
$hostLog = Join-Path $env:ProgramData 'DR Clinic\Host\Logs\host-service.log'
$hostDirectory = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$firewallPolicyScript = Join-Path $PSScriptRoot 'host-firewall-policy.ps1'
$wrapperSource = Join-Path $hostDirectory 'service\DRClinicHostService.cs'
$installerSource = Join-Path $hostDirectory 'service\HostServiceInstaller.cs'
$nodeRuntimeInstaller = Join-Path $hostDirectory 'scripts\install-host-node-runtime.ps1'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Run this repair from an elevated Windows PowerShell terminal.'
}

$service = Get-Service -Name $serviceName -ErrorAction Stop
if (-not (Test-Path -LiteralPath $configPath -PathType Leaf)) {
  throw "The protected service configuration is missing: $configPath"
}
if (-not (Test-Path -LiteralPath $firewallPolicyScript -PathType Leaf)) {
  throw 'The Host LAN firewall policy verifier is missing; repair will not start the service without it.'
}
. $firewallPolicyScript
$networkSettings = Read-HostServiceNetworkSettings $configPath
if ($networkSettings.LanEnabled -eq '1') {
  Assert-HostLanFirewallPolicy -NodePath $networkSettings.NodePath -HostPort $networkSettings.HostPort -AllowedClientSubnet $networkSettings.AllowedClientSubnet
}
elseif ($networkSettings.LanEnabled -ne '0' -or $networkSettings.BindAddress -ne '127.0.0.1' -or
        $networkSettings.ServerName -ne '127.0.0.1' -or $networkSettings.AllowedClientSubnet -ne 'none') {
  throw 'Protected Host service configuration has inconsistent loopback/LAN settings. Repair will not start the service.'
}
if (-not (Test-Path -LiteralPath (Join-Path $env:ProgramData 'DR Clinic\Host\Tls\host-tls-identity.json') -PathType Leaf)) {
  throw 'The existing protected Host TLS identity is missing. Repair will not create or replace certificates.'
}
if (-not (Test-Path -LiteralPath $wrapperSource -PathType Leaf) -or
    -not (Test-Path -LiteralPath $installerSource -PathType Leaf) -or
    -not (Test-Path -LiteralPath $nodeRuntimeInstaller -PathType Leaf)) {
  throw 'The current Windows service source files or pinned Node runtime installer are incomplete.'
}

$installed = Get-CimInstance Win32_Service -Filter "Name='$serviceName'"
$expectedImagePath = '"' + $serviceExecutable + '" "' + $configPath + '"'
if (-not $installed -or $installed.PathName -ne $expectedImagePath -or
    $installed.StartName -ne $serviceAccount) {
  throw 'The registered service executable, protected config path or virtual account differs from the expected POC installation. Refusing repair.'
}

if ($service.Status -ne 'Stopped') {
  & (Join-Path $env:WINDIR 'System32\sc.exe') stop $serviceName | Out-Null
  $deadline = [DateTime]::UtcNow.AddSeconds(30)
  do {
    Start-Sleep -Milliseconds 300
    $service = Get-Service -Name $serviceName
  } while ($service.Status -ne 'Stopped' -and [DateTime]::UtcNow -lt $deadline)
  if ($service.Status -ne 'Stopped') {
    throw 'The Host service did not stop; repair did not replace its executable.'
  }
}

# The service uses its checksum-pinned private Node 24 LTS runtime.
# The CSPRNG issue was the supervisor's incomplete Windows child environment;
# the wrapper now supplies SystemRoot/WINDIR and preflights that exact environment.
& $nodeRuntimeInstaller -DestinationDirectory (Join-Path $installRoot 'runtime')

$frameworkCandidates = @(
  (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'),
  (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319')
)
$frameworkDirectory = $frameworkCandidates | Where-Object { Test-Path -LiteralPath (Join-Path $_ 'csc.exe') } | Select-Object -First 1
if (-not $frameworkDirectory) {
  throw 'The .NET Framework C# compiler was not found.'
}

$tempDirectory = Join-Path $env:TEMP ('DR-Host-Service-Repair-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempDirectory -Force | Out-Null
$tempExecutable = Join-Path $tempDirectory 'DRClinicHostService.exe'
try {
  $compiler = Join-Path $frameworkDirectory 'csc.exe'
  $arguments = @(
    '/nologo',
    '/target:exe',
    "/out:$tempExecutable",
    "/reference:$(Join-Path $frameworkDirectory 'System.dll')",
    "/reference:$(Join-Path $frameworkDirectory 'System.ServiceProcess.dll')",
    "/reference:$(Join-Path $frameworkDirectory 'System.Security.dll')",
    $wrapperSource,
    $installerSource
  )
  & $compiler @arguments
  if ($LASTEXITCODE -ne 0) {
    throw "Compiling the updated service wrapper failed with exit code $LASTEXITCODE."
  }

  Copy-Item -LiteralPath $tempExecutable -Destination $serviceExecutable -Force
  Write-Host 'Updated only the Windows service wrapper executable. DPAPI config, PostgreSQL data and TLS identity were preserved.'

  & (Join-Path $env:WINDIR 'System32\sc.exe') start $serviceName | Out-Null
  $deadline = [DateTime]::UtcNow.AddSeconds(45)
  do {
    Start-Sleep -Milliseconds 500
    $service = Get-Service -Name $serviceName
  } while ($service.Status -ne 'Running' -and $service.Status -ne 'Stopped' -and [DateTime]::UtcNow -lt $deadline)

  if ($service.Status -ne 'Running') {
    Write-Host 'HOST_SERVICE_START_FAILED'
    if (Test-Path -LiteralPath $bootstrapLog) {
      Write-Host '--- SERVICE BOOTSTRAP LOG ---'
      Get-Content -LiteralPath $bootstrapLog -Tail 30
    }
    if (Test-Path -LiteralPath $hostLog) {
      Write-Host '--- HOST SERVICE LOG ---'
      Get-Content -LiteralPath $hostLog -Tail 30
    }
    throw 'The service remains stopped. The diagnostic above identifies the startup stage; no data or TLS files were removed.'
  }

  Write-Host 'HOST_SERVICE_RUNNING'
  Write-Host "Service account: $serviceAccount"
  Write-Host "Service Node runtime: $((& (Join-Path (Join-Path $installRoot 'runtime') 'node.exe') --version).Trim())"
  Write-Host 'Host listener: see the configured bind address and port in host-service.log (the endpoint may be loopback or the explicitly enabled clinic LAN name).'
  if (Test-Path -LiteralPath $hostLog) {
    Get-Content -LiteralPath $hostLog -Tail 20
  }
}
finally {
  Remove-Item -LiteralPath $tempDirectory -Recurse -Force -ErrorAction SilentlyContinue
}
