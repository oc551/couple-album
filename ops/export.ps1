param(
  [Parameter(Mandatory = $true)][string]$StorageRoot,
  [string]$OutputDir,
  [string]$DbHost,
  [int]$DbPort = 0,
  [string]$DbUser,
  [string]$DbPass,
  [string]$DbName,
  [string]$MysqlBinDir
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

$photos = Join-Path $StorageRoot 'photos'
if (-not (Test-Path -LiteralPath $photos -PathType Container)) { throw "Photos directory not found: $photos" }
if (-not $OutputDir) { $OutputDir = Join-Path $StorageRoot 'export' }
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null

$envMap = Read-DotEnv (Join-Path (Split-Path $PSScriptRoot -Parent) 'server\.env')
$db = Resolve-DbConfig $envMap $DbHost $DbPort $DbUser $DbPass $DbName
$dumpExe = Resolve-MysqlBin $MysqlBinDir 'mysqldump'

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$zip = Join-Path $OutputDir ('couplealbum-' + $stamp + '.zip')
$zipPartial = Join-Path $OutputDir ('.partial-' + $stamp + '-' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.zip')
$staging = Join-Path ([System.IO.Path]::GetTempPath()) ('ca-export-' + [guid]::NewGuid().ToString('N'))
$completed = $false
try {
  New-Item -ItemType Directory -Force -Path $staging | Out-Null
  $sqlPath = Join-Path $staging 'db.sql'
  $env:MYSQL_PWD = $db.Pass
  try {
    $dumpArgs = (Get-MySqlArgs $db 'utf8mb4') + @('--single-transaction', '--quick', '--triggers', '--routines', ('--result-file=' + $sqlPath), $db.Name)
    & $dumpExe @dumpArgs
    if ($LASTEXITCODE -ne 0) { throw "mysqldump failed with exit code $LASTEXITCODE" }
  } finally {
    Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
  }
  if (-not (Test-Path -LiteralPath $sqlPath -PathType Leaf)) { throw "mysqldump did not create $sqlPath" }
  $sqlBytes = (Get-Item -LiteralPath $sqlPath).Length
  if ($sqlBytes -le 0) { throw "db.sql is empty: $sqlPath" }

  $stagePhotos = Join-Path $staging 'photos'
  robocopy $photos $stagePhotos /MIR /R:2 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy failed with exit code $LASTEXITCODE" }
  $photoStats = Get-PhotoTreeStats $stagePhotos

  if (Test-Path -LiteralPath $zipPartial) { Remove-Item -LiteralPath $zipPartial -Force }
  try {
    Compress-Archive -Path (Join-Path $staging '*') -DestinationPath $zipPartial -CompressionLevel Optimal -Force
  } catch {
    throw ("Compress-Archive failed: " + $_.Exception.Message)
  }
  if (-not (Test-Path -LiteralPath $zipPartial -PathType Leaf)) { throw "zip output not created: $zipPartial" }

  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $entries = 0
  [int64]$totalBytes = 0
  $hasSql = $false
  $photoEntries = 0
  $archive = [System.IO.Compression.ZipFile]::OpenRead($zipPartial)
  try {
    foreach ($e in $archive.Entries) {
      $name = ($e.FullName -replace '\\', '/')
      if ($name.EndsWith('/')) { continue }
      $entries++
      $totalBytes += $e.Length
      if ($name -eq 'db.sql') { $hasSql = $true }
      elseif ($name -like 'photos/*') { $photoEntries++ }
    }
  } finally {
    $archive.Dispose()
  }
  if (-not $hasSql) { throw 'zip is missing db.sql' }
  if ($photoEntries -ne $photoStats['Files']) {
    throw ("zip photos entries " + $photoEntries + " != expected " + $photoStats['Files'])
  }
  if ($totalBytes -ne ($sqlBytes + $photoStats['Bytes'])) {
    throw ("zip uncompressed bytes " + $totalBytes + " != expected " + ($sqlBytes + $photoStats['Bytes']))
  }
  if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
  Move-Item -LiteralPath $zipPartial -Destination $zip
  $completed = $true
  $zipBytes = (Get-Item -LiteralPath $zip).Length
  Write-Output ("EXPORT_OK path=" + $zip + " bytes=" + $zipBytes + " files=" + $photoStats['Files'] + " entries=" + $entries)
} finally {
  if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue }
  if (-not $completed -and (Test-Path -LiteralPath $zipPartial)) { Remove-Item -LiteralPath $zipPartial -Force -ErrorAction SilentlyContinue }
}
