[CmdletBinding()]
param(
  [ValidatePattern('^[a-z][a-z0-9_]{2,47}$')]
  [string]$DatabaseName = 'dr_host_poc'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Assert-Admin {
  $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'این نصب‌کننده باید در PowerShell با دسترسی Administrator اجرا شود.'
  }
}

function Convert-SecureStringToPlainText([Security.SecureString]$Value) {
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

function Invoke-HostSetupWithJsonInput([string]$ScriptRelativePath, [hashtable]$Payload, [string]$Operation) {
  $payloadJson = ConvertTo-Json -InputObject $Payload -Compress -Depth 5
  $process = $null
  $started = $false
  try {
    $startInfo = New-Object System.Diagnostics.ProcessStartInfo
    $startInfo.FileName = $nodeCommand.Source
    $startInfo.WorkingDirectory = $hostDirectory
    $startInfo.Arguments = "--import ./src/load-env.mjs $ScriptRelativePath --stdin-json"
    $startInfo.UseShellExecute = $false
    $startInfo.RedirectStandardInput = $true
    $startInfo.CreateNoWindow = $false

    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $startInfo
    if (-not $process.Start()) { throw "${Operation}: شروع پردازش Node شکست خورد." }
    $started = $true
    $process.StandardInput.WriteLine($payloadJson)
    $process.StandardInput.Close()
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) {
      throw "$Operation با کد خروج $($process.ExitCode) شکست خورد."
    }
  }
  finally {
    if ($null -ne $process) {
      if ($started -and -not $process.HasExited) {
        $process.Kill()
        $process.WaitForExit()
      }
      $process.Dispose()
    }
    $payloadJson = $null
  }
}

function Assert-ExitCode([string]$Operation) {
  if ($LASTEXITCODE -ne 0) { throw "$Operation با کد خروج $LASTEXITCODE شکست خورد." }
}

function Get-ProtectedServiceConfiguration([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    throw "پیکربندی محافظت‌شده سرویس پیدا نشد: $Path"
  }
  Add-Type -AssemblyName System.Security
  $cipher = [IO.File]::ReadAllBytes($Path)
  $entropy = [Text.Encoding]::UTF8.GetBytes('DR.Clinic.HostServiceConfig.v1')
  $plainBytes = [Security.Cryptography.ProtectedData]::Unprotect(
    $cipher, $entropy, [Security.Cryptography.DataProtectionScope]::LocalMachine
  )
  $text = [Text.Encoding]::UTF8.GetString($plainBytes)
  $values = @{}
  $lines = $text -split '\r?\n' | Where-Object { $_ -ne '' }
  if ($lines.Count -lt 2 -or $lines[0] -ne 'version=1') {
    throw 'ساختار پیکربندی DPAPI سرویس معتبر نیست.'
  }
  foreach ($line in $lines | Select-Object -Skip 1) {
    $separator = $line.IndexOf('=')
    if ($separator -lt 1) { throw 'خطی از پیکربندی سرویس معتبر نیست.' }
    $key = $line.Substring(0, $separator)
    $encoded = $line.Substring($separator + 1)
    if ($values.ContainsKey($key)) { throw 'کلید تکراری در پیکربندی سرویس پیدا شد.' }
    $values[$key] = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($encoded))
  }
  return $values
}

Assert-Admin
if (-not [Environment]::Is64BitOperatingSystem) {
  throw 'نسخهٔ آزمایشی فعلاً فقط روی Windows x64 پشتیبانی می‌شود.'
}
if ($DatabaseName -eq 'dr_host_integration_poc' -or -not $DatabaseName.EndsWith('_poc')) {
  throw 'نصاب فقط دیتابیس POC پایدار با پسوند _poc را می‌پذیرد؛ دیتابیس تست یکپارچه و دیتابیس تولیدی مجاز نیست.'
}

$rootDirectory = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$hostDirectory = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$nodeCommand = Get-Command node.exe -ErrorAction Stop
$nodeVersion = (& $nodeCommand.Source --version).Trim()
if ($LASTEXITCODE -ne 0 -or $nodeVersion -ne 'v26.13.1') {
  throw "برای ساخت و راه‌اندازی این نمونه Node.js v26.13.1 لازم است؛ نسخهٔ فعلی $nodeVersion است."
}
if (-not (Test-Path -LiteralPath (Join-Path $hostDirectory 'node_modules\pg\package.json'))) {
  throw 'وابستگی PostgreSQL در host\node_modules نصب نیست. ابتدا npm install را در پوشهٔ host اجرا کنید.'
}
if (-not (Test-Path -LiteralPath (Join-Path $rootDirectory 'node_modules\.bin\electron-builder.cmd'))) {
  throw 'وابستگی Electron Builder در ریشهٔ پروژه نصب نیست. ابتدا npm install را در ریشهٔ پروژه اجرا کنید.'
}

$confirmation = Read-Host "برای تأیید دیتابیس هدف، نام دقیق $DatabaseName را وارد کنید"
if ($confirmation.Trim() -cne $DatabaseName) {
  throw 'نام دیتابیس تأیید نشد؛ هیچ تغییری انجام نشد.'
}

$migratorPasswordSecure = Read-Host 'رمز نقش dr_host_migrator برای migration افزایشی' -AsSecureString
$migratorPassword = Convert-SecureStringToPlainText $migratorPasswordSecure
if ([string]::IsNullOrWhiteSpace($migratorPassword) -or $migratorPassword.Length -lt 16) {
  $migratorPassword = $null
  throw 'رمز نقش Migrator کوتاه یا خالی است.'
}

$environmentNames = @(
  'PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD',
  'PGSSLMODE', 'DR_PG_DISPOSABLE_CONFIRM', 'DR_HOST_POC_INSTALLER_CONFIRMED', 'DR_HOST_POC_TRUST_BUNDLE_FILE'
)
$previousEnvironment = @{}
foreach ($name in $environmentNames) {
  $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

$serviceName = 'DRClinicHostPoc'
$serviceConfigurationPath = Join-Path $env:ProgramData 'DR Clinic\Host\Service\service-config.dpapi'
$programDataTrust = Join-Path $env:ProgramData 'DR Clinic\Host\Tls\host-trust.json'
$deviceDirectory = Join-Path $env:LOCALAPPDATA 'DR Clinic\Device'
$deviceIdentityPath = Join-Path $deviceDirectory 'device-identity.json'
$userTrust = Join-Path $deviceDirectory 'host-trust.json'
$runtimeDirectory = Join-Path $env:ProgramFiles 'DR Clinic\Host POC\runtime'
$runtimeNode = Join-Path $runtimeDirectory 'node.exe'

try {
  Write-Host ''
  Write-Host '[0/6] بررسی کد، اسکریپت‌های ویندوز و تست‌های Host'
  Push-Location $hostDirectory
  try {
    & npm run check
    Assert-ExitCode 'بررسی کد Host'
    & npm run check:windows-service
    Assert-ExitCode 'بررسی اسکریپت‌ها و Wrapper سرویس ویندوز'
    & npm test
    Assert-ExitCode 'تست‌های Host'
  }
  finally {
    Pop-Location
  }

  Write-Host ''
  Write-Host '[1/6] ساخت نصاب مستقل و جدا از نرم‌افزار SQLite'
  Push-Location $rootDirectory
  try {
    & npm run dist:host-preview:win
    Assert-ExitCode 'ساخت بستهٔ Host Preview'
  }
  finally {
    Pop-Location
  }
  $releaseDirectory = Join-Path $rootDirectory 'release-host-preview'
  $setup = Get-ChildItem -LiteralPath $releaseDirectory -Filter 'DR-Clinic-Host-Preview-Setup-*.exe' -File |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $setup) { throw 'فایل NSIS نصاب Host Preview ساخته نشد.' }

  Write-Host ''
  Write-Host '[2/6] بررسی مقصد و اعمال migrationهای افزایشی'
  $env:PGHOST = '127.0.0.1'
  $env:PGPORT = '5432'
  $env:PGDATABASE = $DatabaseName
  $env:PGUSER = 'dr_host_migrator'
  $env:PGPASSWORD = $migratorPassword
  $env:PGSSLMODE = 'disable'
  $env:DR_PG_DISPOSABLE_CONFIRM = 'YES'
  $env:DR_HOST_POC_INSTALLER_CONFIRMED = 'YES'

  Push-Location $hostDirectory
  try {
    & npm run migrate
    Assert-ExitCode 'Migration افزایشی PostgreSQL'
    $stateOutput = & $nodeCommand.Source --import ./src/load-env.mjs ./scripts/inspect-host-preview-db.mjs
    Assert-ExitCode 'بررسی وضعیت دیتابیس Host Preview'
    $state = (($stateOutput | Out-String).Trim()) | ConvertFrom-Json
  }
  finally {
    Pop-Location
  }

  Write-Host ''
  Write-Host '[3/6] راه‌اندازی مدیر و هویت امن دستگاه'
  if ($state.bootstrapRequired) {
    Write-Host 'دیتابیس POC هنوز مدیر ندارد؛ مدیر اولیه و کلید امن این دستگاه در همین فرایند ساخته می‌شوند.'
    $managerUsername = Read-Host 'نام کاربری مدیر اولیه'
    $managerDisplayName = Read-Host 'نام نمایشی مدیر اولیه'
    $suggestedDeviceName = [Environment]::MachineName
    if ([string]::IsNullOrWhiteSpace($suggestedDeviceName)) { $suggestedDeviceName = 'Clinic Host PC' }
    if ($suggestedDeviceName.Length -gt 100) { $suggestedDeviceName = $suggestedDeviceName.Substring(0, 100) }
    $deviceNameInput = Read-Host "نام این دستگاه [$suggestedDeviceName]"
    $deviceName = if ([string]::IsNullOrWhiteSpace($deviceNameInput)) { $suggestedDeviceName } else { $deviceNameInput.Trim() }
    $reuseExistingDeviceKey = $false
    if (Test-Path -LiteralPath $deviceIdentityPath -PathType Leaf) {
      $reuseAnswer = Read-Host 'کلید DPAPI قبلی پیدا شد؛ برای استفاده از همان کلید دقیقاً REUSE را وارد کنید'
      if ($reuseAnswer -cne 'REUSE') { throw 'کلید دستگاه قبلی حفظ شد؛ راه‌اندازی بدون تأیید REUSE لغو شد.' }
      $reuseExistingDeviceKey = $true
    }
    $managerPasswordSecure = $null
    $managerPasswordConfirmationSecure = $null
    $managerPassword = $null
    $managerPasswordConfirmation = $null
    try {
      $managerPasswordSecure = Read-Host 'رمز مدیر اولیه (حداقل ۱۲ نویسه)' -AsSecureString
      $managerPasswordConfirmationSecure = Read-Host 'تکرار رمز مدیر اولیه' -AsSecureString
      $managerPassword = Convert-SecureStringToPlainText $managerPasswordSecure
      $managerPasswordConfirmation = Convert-SecureStringToPlainText $managerPasswordConfirmationSecure
      if ([string]::IsNullOrWhiteSpace($managerUsername) -or [string]::IsNullOrWhiteSpace($managerDisplayName)) {
        throw 'نام کاربری و نام نمایشی مدیر الزامی است.'
      }
      if ($managerPassword.Length -lt 12 -or $managerPassword.Length -gt 1024) {
        throw 'رمز مدیر اولیه باید بین ۱۲ تا ۱۰۲۴ نویسه باشد.'
      }
      if ($managerPassword -cne $managerPasswordConfirmation) {
        throw 'رمز و تکرار آن یکسان نیستند.'
      }
      $payload = @{
        username = $managerUsername
        displayName = $managerDisplayName
        deviceName = $deviceName
        reuseExistingDeviceKey = $reuseExistingDeviceKey
        password = $managerPassword
        passwordConfirmation = $managerPasswordConfirmation
      }
      Invoke-HostSetupWithJsonInput 'src/bootstrap-first-manager.mjs' $payload 'ساخت مدیر اولیه و ثبت اولین دستگاه'
    }
    finally {
      if ($null -ne $managerPasswordSecure) { $managerPasswordSecure.Dispose() }
      if ($null -ne $managerPasswordConfirmationSecure) { $managerPasswordConfirmationSecure.Dispose() }
      $managerPassword = $null
      $managerPasswordConfirmation = $null
      $managerPasswordSecure = $null
      $managerPasswordConfirmationSecure = $null
      $payload = $null
      [GC]::Collect()
    }
  }
  elseif ($state.managerReady -and ($state.clinicIdentityMissing -or -not (Test-Path -LiteralPath $deviceIdentityPath -PathType Leaf))) {
    Write-Host 'مدیر فعال وجود دارد؛ رمز همان مدیر برای ترمیم هویت مفقود کلینیک و/یا بازیابی همین دستگاه تأیید می‌شود.'
    $managerUsername = Read-Host 'نام کاربری مدیر فعال'
    $suggestedDeviceName = [Environment]::MachineName
    if ([string]::IsNullOrWhiteSpace($suggestedDeviceName)) { $suggestedDeviceName = 'Clinic Host PC' }
    if ($suggestedDeviceName.Length -gt 100) { $suggestedDeviceName = $suggestedDeviceName.Substring(0, 100) }
    $deviceNameInput = Read-Host "نام این دستگاه [$suggestedDeviceName]"
    $deviceName = if ([string]::IsNullOrWhiteSpace($deviceNameInput)) { $suggestedDeviceName } else { $deviceNameInput.Trim() }
    $managerPasswordSecure = $null
    $managerPassword = $null
    try {
      $managerPasswordSecure = Read-Host 'رمز ورود فعلی همین مدیر در نرم‌افزار (نه رمز PostgreSQL)' -AsSecureString
      $managerPassword = Convert-SecureStringToPlainText $managerPasswordSecure
      if ([string]::IsNullOrWhiteSpace($managerUsername)) { throw 'نام کاربری مدیر الزامی است.' }
      if ($managerPassword.Length -lt 12 -or $managerPassword.Length -gt 1024) {
        throw 'رمز مدیر باید بین ۱۲ تا ۱۰۲۴ نویسه باشد.'
      }
      $payload = @{
        username = $managerUsername
        deviceName = $deviceName
        password = $managerPassword
      }
      Invoke-HostSetupWithJsonInput 'scripts/recover-manager-device.mjs' $payload 'تأیید مدیر و ثبت امن دستگاه'
    }
    finally {
      if ($null -ne $managerPasswordSecure) { $managerPasswordSecure.Dispose() }
      $managerPassword = $null
      $managerPasswordSecure = $null
      $payload = $null
      [GC]::Collect()
    }
  }
  elseif ($state.managerReady -and (Test-Path -LiteralPath $deviceIdentityPath -PathType Leaf)) {
    Write-Host 'مدیر و کلید محافظت‌شدهٔ همین دستگاه موجود هستند؛ از همان‌ها استفاده می‌شود.'
  }
  else {
    throw 'Host database state is not eligible for automatic first-run setup or Manager device recovery.'
  }

  Write-Host 'اعتبارسنجی دوبارهٔ هویت کلینیک، مدیر فعال و migrationهای اعمال‌شده'
  Push-Location $hostDirectory
  try {
    $verifiedStateOutput = & $nodeCommand.Source --import ./src/load-env.mjs ./scripts/inspect-host-preview-db.mjs
    Assert-ExitCode 'اعتبارسنجی نهایی وضعیت دیتابیس Host Preview'
    $verifiedState = (($verifiedStateOutput | Out-String).Trim()) | ConvertFrom-Json
    if (-not $verifiedState.managerReady -or -not $verifiedState.clinicIdentityPresent) {
      throw 'Clinic identity and active Manager were not both verified after bootstrap/recovery.'
    }
  }
  finally {
    Pop-Location
  }

  if (-not (Test-Path -LiteralPath $deviceIdentityPath -PathType Leaf)) {
    throw 'راه‌اندازی نتوانست کلید DPAPI همین دستگاه را ایجاد یا بازیابی کند؛ نصب رابط ادامه پیدا نمی‌کند.'
  }

  Write-Host ''
  Write-Host '[4/6] نصب یا اعتبارسنجی سرویس Host'
  $service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
  if (-not $service) {
    & (Join-Path $PSScriptRoot 'install-host-service.ps1') -DatabaseName $DatabaseName
    if (-not (Get-Service -Name $serviceName -ErrorAction SilentlyContinue)) {
      throw 'سرویس Host پس از اجرای نصب‌کننده ثبت نشده است.'
    }
  }
  else {
    $configuration = Get-ProtectedServiceConfiguration $serviceConfigurationPath
    foreach ($check in @(
      @{ Key = 'pgDatabase'; Value = $DatabaseName },
      @{ Key = 'pgHost'; Value = '127.0.0.1' },
      @{ Key = 'pgPort'; Value = '5432' },
      @{ Key = 'pgUser'; Value = 'dr_host_runtime' },
      @{ Key = 'hostPort'; Value = '48321' }
    )) {
      if ($configuration[$check.Key] -cne $check.Value) {
        throw "سرویس موجود با مقصد آزمایشی انتخاب‌شده یکسان نیست ($($check.Key)). هیچ پیکربندی موجودی بازنویسی نشد."
      }
    }
    if ($service.Status -ne 'Running') {
      throw 'سرویس Host از قبل ثبت شده اما Running نیست. ابتدا repair-host-service.ps1 را اجرا و علت توقف را بررسی کنید.'
    }
    Write-Host 'سرویس موجود، مقصد دیتابیس و پورت loopback تأیید شدند؛ پیکربندی بازنویسی نشد.'
  }

  Write-Host ''
  Write-Host '[5/6] انتقال trust عمومی و بررسی HTTPS پین‌شده'
  if (-not (Test-Path -LiteralPath $programDataTrust -PathType Leaf)) {
    throw "Public Host trust bundle پیدا نشد: $programDataTrust"
  }
  New-Item -ItemType Directory -Path $deviceDirectory -Force | Out-Null
  if (Test-Path -LiteralPath $userTrust -PathType Leaf) {
    $sourceHash = (Get-FileHash -LiteralPath $programDataTrust -Algorithm SHA256).Hash
    $existingHash = (Get-FileHash -LiteralPath $userTrust -Algorithm SHA256).Hash
    if ($sourceHash -ne $existingHash) {
      throw 'Trust bundle فعلی با گواهی سرویس متفاوت است؛ برای جلوگیری از جایگزینی بی‌صدا، نصب متوقف شد.'
    }
  }
  else {
    Copy-Item -LiteralPath $programDataTrust -Destination $userTrust
  }
  if (-not (Test-Path -LiteralPath $deviceIdentityPath -PathType Leaf)) {
    throw 'کلید دستگاه DPAPI بعد از راه‌اندازی اولیه یا بازیابی مدیر پیدا نشد.'
  }
  if (-not (Test-Path -LiteralPath $runtimeNode -PathType Leaf)) {
    throw "Node runtime سرویس پیدا نشد: $runtimeNode"
  }

  $env:DR_HOST_POC_TRUST_BUNDLE_FILE = $userTrust
  & $runtimeNode (Join-Path $hostDirectory 'scripts\host-preview-healthcheck.mjs')
  Assert-ExitCode 'بررسی HTTPS پین‌شده Host'

  Write-Host ''
  Write-Host '[6/6] نصب رابط دسکتاپ آزمایشی'
  $installerProcess = Start-Process -FilePath $setup.FullName -Wait -PassThru
  if ($installerProcess.ExitCode -ne 0) {
    throw "نصاب NSIS با کد $($installerProcess.ExitCode) متوقف شد."
  }

  $desktopShortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'DR Clinic Host Preview.lnk'
  if (Test-Path -LiteralPath $desktopShortcut) {
    Start-Process -FilePath $desktopShortcut
  }

  Write-Host ''
  Write-Host 'HOST_PREVIEW_INSTALLED'
  Write-Host "Database: $DatabaseName (persistent POC; no schema reset was performed)"
  Write-Host 'Host URL: https://127.0.0.1:48321 (loopback only)'
  Write-Host 'HOST_PREVIEW_DEVICE_IDENTITY_READY'
  Write-Host 'Device private key: Windows DPAPI CurrentUser'
  Write-Host 'Host TLS private key and service config: Windows DPAPI LocalMachine'
  Write-Host 'The existing SQLite application and database were not changed.'
  Write-Host 'This preview supports Manager login, patient directory search/create, appointment scheduling and Manager-controlled weekly workday/date-exception policy.'
}
finally {
  $migratorPassword = $null
  $migratorPasswordSecure = $null
  foreach ($name in $environmentNames) {
    $value = $previousEnvironment[$name]
    if ($null -eq $value) {
      Remove-Item "Env:$name" -ErrorAction SilentlyContinue
    }
    else {
      Set-Item "Env:$name" $value
    }
  }
  [GC]::Collect()
}
