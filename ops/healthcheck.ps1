param(
  [string]$Url,
  [string]$FlagFile = (Join-Path $env:ProgramData 'CoupleAlbum\health-flag.txt'),
  [int]$TimeoutSec = 5,
  [int]$MaxRedirection = 5,
  [switch]$Popup
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

$envMap = Read-DotEnv (Join-Path (Split-Path $PSScriptRoot -Parent) 'server\.env')
$Url = Resolve-HealthUrl $envMap $Url

function Set-HealthFlag {
  param([string]$Text, [switch]$Append)
  $dir = Split-Path -Parent $FlagFile
  if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $line = '[' + (Get-Date).ToString('s') + '] ' + $Text
  if ($Append) {
    $line | Out-File -LiteralPath $FlagFile -Encoding utf8 -Append
  } else {
    [System.IO.File]::WriteAllText($FlagFile, $line + [Environment]::NewLine, (New-Object System.Text.UTF8Encoding($false)))
  }
}

function Clear-HealthFlag {
  if (Test-Path -LiteralPath $FlagFile) { Remove-Item -LiteralPath $FlagFile -Force }
}

try {
  $iwrArgs = @{ Uri = $Url; TimeoutSec = $TimeoutSec; UseBasicParsing = $true }
  if ($MaxRedirection -gt 0) { $iwrArgs['MaximumRedirection'] = $MaxRedirection }
  $r = Invoke-WebRequest @iwrArgs
  if ($r.StatusCode -ne 200) { throw ('HTTP ' + $r.StatusCode) }
  # 磁盘水位低于 10GB 时服务器仍可浏览/收压缩图，但原图补传已暂停：写成告警但不判失败
  $warn = ''
  try {
    $body = $r.Content | ConvertFrom-Json
    if ($body.lowDisk) { $warn = 'low disk: diskFreeMb=' + $body.diskFreeMb }
  } catch {}
  if ($warn) {
    Set-HealthFlag ('HEALTH_WARN ' + $warn)
    Write-Output ('HEALTH_WARN ' + $Url + ' :: ' + $warn)
    exit 0
  }
  Clear-HealthFlag
  Write-Output ('HEALTH_OK ' + $Url)
  exit 0
} catch {
  $message = 'couple-album healthcheck failed: ' + $Url + ' :: ' + $_.Exception.Message
  try { Set-HealthFlag $message -Append } catch {}
  Write-Output ('HEALTH_FAIL ' + $message)
  if ($Popup) {
    try { & msg.exe * /TIME:60 ('[' + (Get-Date).ToString('s') + '] ' + $message) | Out-Null } catch {}
  }
  exit 1
}
