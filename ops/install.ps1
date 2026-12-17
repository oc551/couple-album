param(
  [Parameter(Mandatory = $true)][string]$StorageRoot,
  [string]$ServiceUser = 'albumsvc',
  [string]$BackupRoot = (Join-Path $env:USERPROFILE 'CoupleAlbumBackup'),
  [string]$TaskName = 'CoupleAlbumServer',
  [string]$MysqlBinDir,
  [string]$HealthUrl,
  [switch]$VerifyBackup
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$repo = Split-Path $PSScriptRoot -Parent

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { throw 'Run this script in an elevated PowerShell (Administrator).' }

$envPath = Join-Path $repo 'server\.env'
$examplePath = Join-Path $repo 'server\.env.example'
if (-not (Test-Path -LiteralPath $envPath)) {
  Copy-Item -LiteralPath $examplePath -Destination $envPath
  throw ('Created server\.env from .env.example. Fill DB_PASS / WX_SECRET / FILE_SIG_SECRET, then rerun.')
}
$envMap = Read-DotEnv $envPath
$resolvedHealthUrl = Resolve-HealthUrl $envMap $HealthUrl

if ($ServiceUser -notmatch '^[A-Za-z0-9._-]+$') { throw "Invalid ServiceUser name: $ServiceUser" }

if (-not (Test-Path -LiteralPath $StorageRoot)) { New-Item -ItemType Directory -Force -Path $StorageRoot | Out-Null }
if (-not (Test-Path -LiteralPath $BackupRoot)) { New-Item -ItemType Directory -Force -Path $BackupRoot | Out-Null }

$node = (Get-Command node -ErrorAction SilentlyContinue)
if (-not $node) { throw 'Node.js 22+ is required in PATH.' }
& npm.cmd --prefix (Join-Path $repo 'server') ci
if ($LASTEXITCODE -ne 0) { throw "npm ci failed with exit code $LASTEXITCODE" }

$mysqld = if ($MysqlBinDir) { Join-Path $MysqlBinDir 'mysqld.exe' } else { 'mysqld.exe' }
if (-not (Get-Command $mysqld -ErrorAction SilentlyContinue) -and -not (Test-Path -LiteralPath $mysqld)) {
  throw 'MySQL 8.4 server not found. Install mysql-installer-community silently first, then rerun.'
}

$userExists = $false
& cmd.exe /c ("net user " + $ServiceUser + " >NUL 2>&1")
if ($LASTEXITCODE -eq 0) { $userExists = $true }
if (-not $userExists) {
  $chars = (48..57) + (65..90) + (97..122)
  $pwd = -join ($chars | Get-Random -Count 24 | ForEach-Object { [char]$_ })
  & cmd.exe /c ("net user " + $ServiceUser + " " + $pwd + " /add /comment:`"couple album service`" /passwordchg:no")
  if ($LASTEXITCODE -ne 0) { throw "Failed to create service user $ServiceUser" }
  Write-Output ('SERVICE_USER_CREATED ' + $ServiceUser + ' password=' + $pwd)
}

& icacls.exe $StorageRoot /grant ($ServiceUser + ':(OI)(CI)M') /T /C | Out-Null
if ($LASTEXITCODE -ne 0) { throw "icacls storage failed with exit code $LASTEXITCODE" }
& icacls.exe $repo /grant ($ServiceUser + ':(OI)(CI)RX') /T /C | Out-Null
if ($LASTEXITCODE -ne 0) { throw "icacls repo failed with exit code $LASTEXITCODE" }

$action = 'cmd /c cd /d "' + (Join-Path $repo 'server') + '" && node --env-file-if-exists=.env src/index.js'
& schtasks.exe /Create /F /TN $TaskName /SC ONSTART /RU $ServiceUser /NP /TR $action | Out-Null
if ($LASTEXITCODE -ne 0) { throw "schtasks ONSTART failed with exit code $LASTEXITCODE" }
& schtasks.exe /Create /F /TN ($TaskName + 'Logon') /SC ONLOGON /RU $ServiceUser /NP /TR $action | Out-Null
if ($LASTEXITCODE -ne 0) { throw "schtasks ONLOGON failed with exit code $LASTEXITCODE" }

$backupParts = @(
  'powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass',
  '-File', (Join-Path $PSScriptRoot 'backup.ps1'),
  '-BackupRoot', $BackupRoot,
  '-StorageRoot', $StorageRoot
)
if ($MysqlBinDir) { $backupParts += @('-MysqlBinDir', $MysqlBinDir) }
$backupCmd = ($backupParts | ForEach-Object { Quote-WinArgument $_ }) -join ' '
& schtasks.exe /Create /F /TN 'CoupleAlbumBackup' /SC DAILY /ST 03:30 /RU SYSTEM /RL HIGHEST /TR $backupCmd | Out-Null
if ($LASTEXITCODE -ne 0) { throw "schtasks backup failed with exit code $LASTEXITCODE" }

$healthParts = @(
  'powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass',
  '-File', (Join-Path $PSScriptRoot 'healthcheck.ps1'),
  '-Url', $resolvedHealthUrl,
  '-Popup'
)
$healthCmd = ($healthParts | ForEach-Object { Quote-WinArgument $_ }) -join ' '
& schtasks.exe /Create /F /TN 'CoupleAlbumHealth' /SC MINUTE /MO 5 /RU SYSTEM /RL HIGHEST /TR $healthCmd | Out-Null
if ($LASTEXITCODE -ne 0) { throw "schtasks health failed with exit code $LASTEXITCODE" }

if ($VerifyBackup) {
  $verifyArgs = @('-BackupRoot', $BackupRoot, '-StorageRoot', $StorageRoot)
  if ($MysqlBinDir) { $verifyArgs += @('-MysqlBinDir', $MysqlBinDir) }
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'backup.ps1') @verifyArgs
  if ($LASTEXITCODE -ne 0) { throw "backup verification run failed with exit code $LASTEXITCODE" }
  $dailyDir = Join-Path $BackupRoot ('daily-' + (Get-Date -Format 'yyyyMMdd'))
  $st = Test-BackupDir $dailyDir
  if (-not $st['Valid']) { throw ("backup manifest check failed for " + $dailyDir + ": " + $st['Reason']) }
  Write-Output ("BACKUP_VERIFY_OK " + $dailyDir + " dbBytes=" + $st['DbBytes'] + " photoFiles=" + $st['PhotoFiles'])
}

Write-Output 'INSTALL_OK tasks=' + $TaskName + ',' + $TaskName + 'Logon,CoupleAlbumBackup,CoupleAlbumHealth'
Write-Output ('HEALTH_URL ' + $resolvedHealthUrl)
Write-Output 'NEXT: start the service task, point DNS_TOKEN/DDNS separately, then run deploy.ps1 after each release.'
