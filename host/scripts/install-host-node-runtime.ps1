[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateNotNullOrEmpty()]
  [string]$DestinationDirectory,
  [string]$ArchivePath
)

$ErrorActionPreference = 'Stop'

$version = '24.22.3'
$archiveName = "node-v$version-win-x64.zip"
$downloadUrl = "https://nodejs.org/dist/v$version/$archiveName"
$expectedSha256 = 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f'
$destination = [IO.Path]::GetFullPath($DestinationDirectory)
$tempRoot = Join-Path $env:TEMP ('DR-Clinic-Node-' + [guid]::NewGuid().ToString('N'))
$downloadedArchivePath = Join-Path $tempRoot $archiveName
$extractPath = Join-Path $tempRoot 'extract'
$nodePathInArchive = Join-Path (Join-Path $extractPath "node-v$version-win-x64") 'node.exe'
$installedNodePath = Join-Path $destination 'node.exe'

if (-not [Environment]::Is64BitOperatingSystem) {
  throw 'The Windows Host POC service runtime package is currently pinned to Windows x64.'
}

# Skip the 100 MB download on repeat repair runs when the already-installed
# private runtime is exactly the pinned version and its CSPRNG self-test passes.
if (Test-Path -LiteralPath $installedNodePath -PathType Leaf) {
  $existingVersion = (& $installedNodePath --version).Trim()
  if ($LASTEXITCODE -eq 0 -and $existingVersion -eq "v$version") {
    $existingProbe = & $installedNodePath -e "const c=require('node:crypto'); c.randomBytes(64); process.stdout.write('CSPRNG_OK');"
    if ($LASTEXITCODE -eq 0 -and ($existingProbe -join '') -eq 'CSPRNG_OK') {
      Write-Host "HOST_NODE_RUNTIME_ALREADY_READY: $existingVersion"
      Write-Host 'Installed Node CSPRNG preflight: PASS'
      return
    }
  }
}

New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null
try {
  $resolvedArchivePath = $null
  if (-not [string]::IsNullOrWhiteSpace($ArchivePath)) {
    $resolvedArchivePath = [IO.Path]::GetFullPath($ArchivePath)
    if (-not (Test-Path -LiteralPath $resolvedArchivePath -PathType Leaf)) {
      throw "The supplied Node.js runtime archive does not exist: $resolvedArchivePath"
    }
  }
  else {
    $bundledArchive = Join-Path (Split-Path -Parent $PSScriptRoot) ("vendor\$archiveName")
    if (Test-Path -LiteralPath $bundledArchive -PathType Leaf) {
      $resolvedArchivePath = $bundledArchive
      Write-Host 'Using the bundled, pinned Node.js service runtime archive.'
    }
    else {
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      Invoke-WebRequest -Uri $downloadUrl -OutFile $downloadedArchivePath -UseBasicParsing
      $resolvedArchivePath = $downloadedArchivePath
    }
  }

  $actualSha256 = (Get-FileHash -LiteralPath $resolvedArchivePath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actualSha256 -ne $expectedSha256) {
    throw "The official Node.js $version archive checksum did not match the pinned release digest."
  }

  Expand-Archive -LiteralPath $resolvedArchivePath -DestinationPath $extractPath -Force
  if (-not (Test-Path -LiteralPath $nodePathInArchive -PathType Leaf)) {
    throw "The verified Node.js $version archive did not contain the expected x64 node.exe."
  }

  $probe = & $nodePathInArchive -e "const c=require('node:crypto'); c.randomBytes(64); process.stdout.write(JSON.stringify({version:process.version,openssl:process.versions.openssl,random:'ok'}));"
  if ($LASTEXITCODE -ne 0) {
    throw "The pinned Node.js $version runtime failed its cryptographic random-byte preflight."
  }
  $probeInfo = $probe | ConvertFrom-Json
  if ($probeInfo.version -ne "v$version" -or $probeInfo.random -ne 'ok') {
    throw "The pinned Node.js runtime returned an unexpected cryptographic preflight result."
  }

  New-Item -ItemType Directory -Path $destination -Force | Out-Null
  if (Test-Path -LiteralPath $installedNodePath -PathType Leaf) {
    $previousVersion = (& $installedNodePath --version).Trim()
    if ($LASTEXITCODE -ne 0) {
      throw 'The existing service Node runtime could not be inspected; refusing to replace it.'
    }
    if ($previousVersion -ne "v$version") {
      $backupPath = Join-Path $destination ("node-" + $previousVersion.TrimStart('v') + ".exe")
      if (-not (Test-Path -LiteralPath $backupPath -PathType Leaf)) {
        Copy-Item -LiteralPath $installedNodePath -Destination $backupPath
      }
    }
  }

  $stagedNodePath = Join-Path $destination ('node-' + $version + '.staged.exe')
  Copy-Item -LiteralPath $nodePathInArchive -Destination $stagedNodePath -Force
  $stagedHash = (Get-FileHash -LiteralPath $stagedNodePath -Algorithm SHA256).Hash
  $archiveNodeHash = (Get-FileHash -LiteralPath $nodePathInArchive -Algorithm SHA256).Hash
  if ($stagedHash -ne $archiveNodeHash) {
    Remove-Item -LiteralPath $stagedNodePath -Force -ErrorAction SilentlyContinue
    throw 'The staged Node.js executable differs from the checksum-verified archive contents.'
  }

  Move-Item -LiteralPath $stagedNodePath -Destination $installedNodePath -Force
  $installedVersion = (& $installedNodePath --version).Trim()
  if ($LASTEXITCODE -ne 0 -or $installedVersion -ne "v$version") {
    throw 'The service Node runtime did not report the expected pinned version after installation.'
  }

  $installedProbe = & $installedNodePath -e "const c=require('node:crypto'); c.randomBytes(64); process.stdout.write('CSPRNG_OK');"
  if ($LASTEXITCODE -ne 0 -or ($installedProbe -join '') -ne 'CSPRNG_OK') {
    throw 'The installed service Node runtime failed its post-install CSPRNG self-test.'
  }

  Write-Host "HOST_NODE_RUNTIME_READY: $installedVersion"
  Write-Host "OpenSSL: $($probeInfo.openssl)"
  Write-Host 'Windows CSPRNG preflight: PASS'
  Write-Host "Verified archive SHA-256: $actualSha256"
}
finally {
  Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
}
