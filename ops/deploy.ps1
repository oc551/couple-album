param(
  [string]$TaskName = 'CoupleAlbumServer',
  [string]$HealthUrl,
  [int]$TimeoutSec = 5
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$repo = Split-Path $PSScriptRoot -Parent
$envMap = Read-DotEnv (Join-Path $repo 'server\.env')
$HealthUrl = Resolve-HealthUrl $envMap $HealthUrl

& git.exe -C $repo pull --ff-only
if ($LASTEXITCODE -ne 0) { throw "git pull --ff-only failed with exit code $LASTEXITCODE" }

& npm.cmd --prefix (Join-Path $repo 'server') ci
if ($LASTEXITCODE -ne 0) { throw "npm ci failed with exit code $LASTEXITCODE" }

& schtasks.exe /End /TN $TaskName | Out-Null
Start-Sleep -Seconds 2
& schtasks.exe /Run /TN $TaskName | Out-Null
if ($LASTEXITCODE -ne 0) { throw "schtasks /Run failed with exit code $LASTEXITCODE" }

Start-Sleep -Seconds 3
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'healthcheck.ps1') -Url $HealthUrl -TimeoutSec $TimeoutSec
if ($LASTEXITCODE -ne 0) { throw "healthcheck failed after deploy: $HealthUrl" }
Write-Output 'DEPLOY_OK'
