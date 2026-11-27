[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$serviceScript = Join-Path $PSScriptRoot 'uninstall-host-service.ps1'
if (-not (Test-Path -LiteralPath $serviceScript -PathType Leaf)) {
  throw 'The Host service uninstall script is missing.'
}
& $serviceScript
Write-Host ''
Write-Host 'HOST_PREVIEW_SERVICE_REMOVED'
Write-Host 'برای حذف رابط گرافیکی، برنامهٔ DR Clinic Host Preview را از Windows Settings > Apps حذف کنید.'
Write-Host 'دیتابیس PostgreSQL، فایل‌های DPAPI، trust bundle، کلید دستگاه، لاگ‌ها و بکاپ‌ها عمداً حفظ شده‌اند.'
Write-Host 'هیچ فایل SQLite یا نصب قبلی نرم‌افزار مطب حذف یا تغییر داده نشده است.'
