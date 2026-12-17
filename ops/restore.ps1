param(
  [Parameter(Mandatory = $true)][string]$BackupDir,
  [Parameter(Mandatory = $true)][string]$TargetRoot,
  [string]$DbHost,
  [int]$DbPort = 0,
  [string]$DbUser,
  [string]$DbPass,
  [string]$DbName,
  [string]$MysqlBinDir,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

if (-not (Test-Path -LiteralPath $BackupDir -PathType Container)) { throw "BackupDir not found: $BackupDir" }
$manifestStatus = Test-BackupDir $BackupDir
if (-not $manifestStatus['Valid']) {
  throw ("Invalid backup in " + $BackupDir + ": " + $manifestStatus['Reason'])
}
$manifest = $manifestStatus['Manifest']
$manifestPropNames = @($manifest.PSObject.Properties | ForEach-Object { $_.Name })
$sqlPath = Join-Path $BackupDir 'db.sql'
$backupPhotos = Join-Path $BackupDir 'photos'

$envMap = Read-DotEnv (Join-Path (Split-Path $PSScriptRoot -Parent) 'server\.env')
$prodDbName = [string](Get-EnvValue $envMap 'DB_NAME' '')
if (-not $DbName) {
  if ($prodDbName) { $DbName = $prodDbName }
  else { throw 'DbName is empty; pass -DbName or set DB_NAME in server/.env' }
}
if ($DbName -notmatch '^[A-Za-z0-9_]+$') { throw "DbName must match [A-Za-z0-9_]: $DbName" }
$db = Resolve-DbConfig $envMap $DbHost $DbPort $DbUser $DbPass $DbName
$mysqlExe = Resolve-MysqlBin $MysqlBinDir 'mysql'
$clientArgs = Get-MySqlArgs $db 'utf8mb4'
$targetPhotos = Join-Path $TargetRoot 'photos'

$prodDbForCheck = if ($prodDbName) { $prodDbName } else { 'couplealbum' }
$prodStorage = [string](Get-EnvValue $envMap 'STORAGE_ROOT' '')
$risks = @()
if ($db.Name -ieq $prodDbForCheck) {
  $risks += ('target database "' + $db.Name + '" matches production DB_NAME in server/.env')
}
if ($prodStorage -and ((ConvertTo-NormalizedPathKey $TargetRoot) -eq (ConvertTo-NormalizedPathKey $prodStorage))) {
  $risks += ('TargetRoot "' + $TargetRoot + '" matches production STORAGE_ROOT in server/.env')
}
$targetExistingStats = Get-PhotoTreeStats $targetPhotos
if ($targetExistingStats['Files'] -gt 0) {
  $risks += ('target photos directory "' + $targetPhotos + '" already contains ' + $targetExistingStats['Files'] + ' file(s); mirror copy will remove extra files')
}

$schemaExists = $false
$env:MYSQL_PWD = $db.Pass
try {
  $schemaRaw = & $mysqlExe @clientArgs -N -B -e ("SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='" + $db.Name + "'")
  if ($LASTEXITCODE -ne 0) { throw "failed to query information_schema with exit code $LASTEXITCODE" }
  $schemaExists = @($schemaRaw | Where-Object { ([string]$_).Trim() }).Count -gt 0
} finally {
  Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
}
if ($schemaExists) {
  $risks += ('target database "' + $db.Name + '" already exists; it will be dropped and recreated from the backup')
}

Write-Output ("RESTORE_TARGET db=" + $db.Name + " host=" + $db.Host + ":" + $db.Port + " photos=" + $targetPhotos)
Write-Output ("RESTORE_OVERWRITE database=" + $db.Name + " (drop and recreate from " + $sqlPath + "); photos=" + $targetPhotos + " (mirror; extra files removed)")
foreach ($r in $risks) { Write-Output ('RESTORE_RISK ' + $r) }
if ($risks.Count -gt 0 -and -not $Force) {
  $msg = 'Refusing to restore without -Force: ' + ($risks -join '; ')
  Write-Output ('RESTORE_ABORT ' + $msg)
  throw $msg
}

$tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ('ca-restore-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tempDir | Out-Null
try {
  $env:MYSQL_PWD = $db.Pass
  try {
    & $mysqlExe @clientArgs -e ("DROP DATABASE IF EXISTS ``" + $db.Name + "``")
    if ($LASTEXITCODE -ne 0) { throw "drop database failed with exit code $LASTEXITCODE" }
    & $mysqlExe @clientArgs -e ("CREATE DATABASE ``" + $db.Name + "`` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci")
    if ($LASTEXITCODE -ne 0) { throw "create database failed with exit code $LASTEXITCODE" }

    $outLog = Join-Path $tempDir 'import.out'
    $errLog = Join-Path $tempDir 'import.err'
    $importArgs = (@($clientArgs) + @($db.Name) | ForEach-Object { Quote-WinArgument $_ }) -join ' '
    $proc = Start-Process -FilePath $mysqlExe -ArgumentList $importArgs -RedirectStandardInput $sqlPath -RedirectStandardOutput $outLog -RedirectStandardError $errLog -NoNewWindow -Wait -PassThru
    if ($proc.ExitCode -ne 0) {
      $err = ''
      if (Test-Path -LiteralPath $errLog) {
        $err = (Get-Content -LiteralPath $errLog -Encoding UTF8 -ErrorAction SilentlyContinue | Select-Object -Last 5) -join ' '
      }
      throw ("mysql import failed with exit code " + $proc.ExitCode + ": " + $err)
    }
  } finally {
    Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
  }

  New-Item -ItemType Directory -Force -Path $targetPhotos | Out-Null
  robocopy $backupPhotos $targetPhotos /MIR /R:2 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy failed with exit code $LASTEXITCODE" }

  $targetStats = Get-PhotoTreeStats $targetPhotos
  if ($targetStats['Files'] -ne $manifestStatus['PhotoFiles']) {
    throw ("photos file count mismatch after copy: target " + $targetStats['Files'] + " != manifest " + $manifestStatus['PhotoFiles'])
  }
  if ($manifestPropNames -contains 'photoBytes' -and [string]$manifest.photoBytes -ne '' -and $targetStats['Bytes'] -ne $manifestStatus['PhotoBytes']) {
    throw ("photos byte size mismatch after copy: target " + $targetStats['Bytes'] + " != manifest " + $manifestStatus['PhotoBytes'])
  }

  $manifestRows = $null
  if ($manifestPropNames -contains 'tableRows') { $manifestRows = $manifest.tableRows }
  [int64]$total = 0
  $tableNames = @()
  $env:MYSQL_PWD = $db.Pass
  try {
    $tablesRaw = & $mysqlExe @clientArgs -N -B -e ("SELECT table_name FROM information_schema.tables WHERE table_schema='" + $db.Name + "' ORDER BY table_name")
    if ($LASTEXITCODE -ne 0) { throw "table list query failed with exit code $LASTEXITCODE" }
    $tableNames = @($tablesRaw | ForEach-Object { ([string]$_).Trim() } | Where-Object { $_ })
    if ($tableNames.Count -eq 0) { throw ("no tables found in restored database " + $db.Name) }

    if ($null -ne $manifestRows) {
      $manifestTables = @($manifestRows.PSObject.Properties | ForEach-Object { $_.Name } | Sort-Object)
      $restoredTables = @($tableNames | Sort-Object)
      if (($manifestTables -join '|') -ne ($restoredTables -join '|')) {
        throw ("restored table list mismatch with manifest: restored=[" + ($restoredTables -join ',') + "] manifest=[" + ($manifestTables -join ',') + "]")
      }
    }

    foreach ($t in $tableNames) {
      $esc = $t.Replace('`', '``')
      $nRaw = & $mysqlExe @clientArgs -N -B -e ("SELECT COUNT(*) FROM ``" + $esc + "``") $db.Name
      if ($LASTEXITCODE -ne 0) { throw "row count query failed for table $t with exit code $LASTEXITCODE" }
      $nText = ([string](@($nRaw) | Select-Object -First 1)).Trim()
      if ($nText -notmatch '^\d+$') { throw "unexpected row count output for table $t`: $nText" }
      $n = [int64]$nText
      if ($null -ne $manifestRows) {
        $prop = $manifestRows.PSObject.Properties[$t]
        if ($null -eq $prop) { throw ("table " + $t + " missing from manifest tableRows") }
        $want = [int64]$prop.Value
        if ($n -ne $want) { throw ("row count mismatch for table " + $t + ": restored " + $n + " != manifest " + $want) }
      }
      $total += $n
      Write-Output ("ROW " + $t + " " + $n)
    }

    if ($manifestPropNames -contains 'totalRows' -and [string]$manifest.totalRows -ne '') {
      $wantTotal = [int64]$manifest.totalRows
      if ($total -ne $wantTotal) { throw ("total row count mismatch: restored " + $total + " != manifest " + $wantTotal) }
    }
  } finally {
    Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
  }

  Write-Output ("RESTORE_OK db=" + $db.Name + " tables=" + $tableNames.Count + " rows=" + $total + " files=" + $targetStats['Files'] + " bytes=" + $targetStats['Bytes'])
} finally {
  if (Test-Path -LiteralPath $tempDir) { Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue }
}
