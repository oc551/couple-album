param(
  [string]$BackupRoot = (Join-Path $env:USERPROFILE 'CoupleAlbumBackup'),
  [string]$StorageRoot,
  [string]$DbHost,
  [int]$DbPort = 0,
  [string]$DbUser,
  [string]$DbPass,
  [string]$DbName,
  [string]$MysqlBinDir,
  [int]$KeepDaily = 7,
  [int]$KeepWeekly = 4
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

$envMap = Read-DotEnv (Join-Path (Split-Path $PSScriptRoot -Parent) 'server\.env')
if (-not $StorageRoot) { $StorageRoot = [string](Get-EnvValue $envMap 'STORAGE_ROOT' '') }
if (-not $StorageRoot) { throw 'StorageRoot is empty; set STORAGE_ROOT in server/.env or pass -StorageRoot' }
$photos = Join-Path $StorageRoot 'photos'
if (-not (Test-Path -LiteralPath $photos -PathType Container)) { throw "Photos directory not found: $photos" }

$db = Resolve-DbConfig $envMap $DbHost $DbPort $DbUser $DbPass $DbName
$dumpExe = Resolve-MysqlBin $MysqlBinDir 'mysqldump'
$mysqlExe = $null
try { $mysqlExe = Resolve-MysqlBin $MysqlBinDir 'mysql' } catch { $mysqlExe = $null }

$now = Get-Date
$stamp = $now.ToString('yyyyMMdd')

if (-not (Test-Path -LiteralPath $BackupRoot)) { New-Item -ItemType Directory -Force -Path $BackupRoot | Out-Null }
$daily = Join-Path $BackupRoot ('daily-' + $stamp)

function Write-BackupManifest {
  param([string]$Dir, $Data)
  $json = $Data | ConvertTo-Json -Compress -Depth 6
  [System.IO.File]::WriteAllText((Join-Path $Dir 'manifest.json'), $json, (New-Object System.Text.UTF8Encoding($false)))
}

function Get-TableRowStats {
  param([string]$Exe, $DbConfig)
  $mysqlArgs = Get-MySqlArgs $DbConfig 'utf8mb4'
  $tablesRaw = & $Exe @mysqlArgs -N -B -e ("SELECT table_name FROM information_schema.tables WHERE table_schema='" + $DbConfig.Name + "' ORDER BY table_name")
  if ($LASTEXITCODE -ne 0) { throw "table list query failed with exit code $LASTEXITCODE" }
  $names = @($tablesRaw | ForEach-Object { ([string]$_).Trim() } | Where-Object { $_ })
  $map = [ordered]@{}
  [int64]$total = 0
  foreach ($t in $names) {
    $esc = $t.Replace('`', '``')
    $nRaw = & $Exe @mysqlArgs -N -B -e ("SELECT COUNT(*) FROM ``" + $esc + "``") $DbConfig.Name
    if ($LASTEXITCODE -ne 0) { throw "row count query failed for table $t with exit code $LASTEXITCODE" }
    $nText = ([string](@($nRaw) | Select-Object -First 1)).Trim()
    if ($nText -notmatch '^\d+$') { throw "unexpected row count for table $t`: $nText" }
    $map[$t] = [int64]$nText
    $total += [int64]$nText
  }
  return @{ TableRows = $map; TotalRows = $total }
}

$dailyStats = $null
$reused = $false
if (Test-Path -LiteralPath $daily) {
  if (-not (Test-Path -LiteralPath $daily -PathType Container)) { throw "$daily exists and is not a directory" }
  $existing = Test-BackupDir $daily
  if ($existing['Valid']) {
    $dailyStats = $existing
    $reused = $true
  }
}

if (-not $dailyStats) {
  $tmp = Join-Path $BackupRoot ('.tmp-daily-' + $stamp + '-' + [guid]::NewGuid().ToString('N'))
  try {
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    $sqlPath = Join-Path $tmp 'db.sql'
    $env:MYSQL_PWD = $db.Pass
    try {
      $dumpArgs = (Get-MySqlArgs $db 'utf8mb4') + @('--single-transaction', '--quick', '--triggers', '--routines', ('--result-file=' + $sqlPath), $db.Name)
      & $dumpExe @dumpArgs
      if ($LASTEXITCODE -ne 0) { throw "mysqldump failed with exit code $LASTEXITCODE" }
    } finally {
      Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
    }
    if (-not (Test-Path -LiteralPath $sqlPath -PathType Leaf)) { throw "mysqldump did not create $sqlPath" }
    $dbBytes = (Get-Item -LiteralPath $sqlPath).Length
    if ($dbBytes -le 0) { throw "db.sql is empty: $sqlPath" }
    if (-not (Test-DumpCompleted $sqlPath)) { throw 'db.sql is missing mysqldump completion marker (truncated dump)' }
    $dbSha = Get-FileSha256 $sqlPath

    $tmpPhotos = Join-Path $tmp 'photos'
    New-Item -ItemType Directory -Force -Path $tmpPhotos | Out-Null
    robocopy $photos $tmpPhotos /MIR /R:2 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "robocopy failed with exit code $LASTEXITCODE" }
    $photoStats = Get-PhotoTreeStats $tmpPhotos

    $stats = $null
    if ($mysqlExe) {
      $env:MYSQL_PWD = $db.Pass
      try {
        $stats = Get-TableRowStats $mysqlExe $db
      } finally {
        Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
      }
    } else {
      Write-Output 'BACKUP_WARN mysql client not found; skipping table row statistics'
    }

    $manifest = [ordered]@{
      version = 2
      createdAt = (Get-Date).ToString('o')
      database = $db.Name
      dbBytes = $dbBytes
      dbSha256 = $dbSha
      dumpCompleted = $true
      photoFiles = $photoStats['Files']
      photoBytes = $photoStats['Bytes']
    }
    if ($stats) {
      $manifest['tableRows'] = $stats['TableRows']
      $manifest['totalRows'] = $stats['TotalRows']
    }
    Write-BackupManifest $tmp $manifest
    $verify = Test-BackupDir $tmp
    if (-not $verify['Valid']) { throw ("backup verification failed: " + $verify['Reason']) }

    if (Test-Path -LiteralPath $daily) {
      $cur = Test-BackupDir $daily
      if ($cur['Valid']) {
        $dailyStats = $cur
        $reused = $true
      } else {
        Remove-Item -LiteralPath $daily -Recurse -Force
        [System.IO.Directory]::Move($tmp, $daily)
        $dailyStats = $verify
      }
    } else {
      [System.IO.Directory]::Move($tmp, $daily)
      $dailyStats = $verify
    }
  } finally {
    if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
  }
}

$reusedText = if ($reused) { ' reused=true' } else { '' }
Write-Output ("BACKUP_OK " + $daily + " dbBytes=" + $dailyStats['DbBytes'] + " photoFiles=" + $dailyStats['PhotoFiles'] + $reusedText)

$isWeeklyDay = $now.DayOfWeek -eq 'Sunday'
if ($isWeeklyDay) {
  $weekly = Join-Path $BackupRoot ('weekly-' + $stamp)
  $weeklyExisting = $null
  if (Test-Path -LiteralPath $weekly -PathType Container) { $weeklyExisting = Test-BackupDir $weekly }
  if ($weeklyExisting -and $weeklyExisting['Valid']) {
    Write-Output ("WEEKLY_OK " + $weekly + " reused=true")
  } else {
    $wTmp = Join-Path $BackupRoot ('.tmp-weekly-' + $stamp + '-' + [guid]::NewGuid().ToString('N'))
    try {
      robocopy $daily $wTmp /MIR /R:2 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
      if ($LASTEXITCODE -ge 8) { throw "robocopy weekly failed with exit code $LASTEXITCODE" }
      $wVerify = Test-BackupDir $wTmp
      if (-not $wVerify['Valid']) { throw ("weekly copy verification failed: " + $wVerify['Reason']) }
      if (Test-Path -LiteralPath $weekly -PathType Container) {
        $curW = Test-BackupDir $weekly
        if (-not $curW['Valid']) { Remove-Item -LiteralPath $weekly -Recurse -Force }
      }
      if (Test-Path -LiteralPath $weekly) {
        Write-Output ("WEEKLY_OK " + $weekly + " reused=true")
      } else {
        [System.IO.Directory]::Move($wTmp, $weekly)
        Write-Output ("WEEKLY_OK " + $weekly)
      }
    } finally {
      if (Test-Path -LiteralPath $wTmp) { Remove-Item -LiteralPath $wTmp -Recurse -Force -ErrorAction SilentlyContinue }
    }
  }
}

function Remove-OldBackups {
  param([string]$Root, [string]$Pattern, [int]$Keep)
  $dirs = @(Get-ChildItem -LiteralPath $Root -Directory -Filter $Pattern -ErrorAction SilentlyContinue)
  $valid = @()
  foreach ($d in $dirs) {
    $st = Test-BackupDir $d.FullName
    if ($st['Valid']) {
      $valid += $d
    } else {
      Remove-Item -LiteralPath $d.FullName -Recurse -Force
      Write-Output ("PRUNED_INCOMPLETE " + $d.FullName + " reason=" + $st['Reason'])
    }
  }
  $sorted = @($valid | Sort-Object Name -Descending)
  if ($sorted.Count -le $Keep) { return }
  $sorted | Select-Object -Skip $Keep | ForEach-Object {
    Remove-Item -LiteralPath $_.FullName -Recurse -Force
    Write-Output ("PRUNED " + $_.FullName)
  }
}

Remove-OldBackups $BackupRoot 'daily-*' $KeepDaily
Remove-OldBackups $BackupRoot 'weekly-*' $KeepWeekly
