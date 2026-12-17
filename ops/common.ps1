function Read-DotEnv {
  param([string]$Path)
  $map = @{}
  if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return $map }
  $raw = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
  if ($raw.Length -gt 0 -and $raw[0] -eq [char]0xFEFF) { $raw = $raw.Substring(1) }
  foreach ($rawLine in ($raw -split "`r?`n")) {
    $line = $rawLine.Trim()
    if ($line.Length -eq 0 -or $line.StartsWith('#')) { continue }
    if ($line.StartsWith('export ')) { $line = $line.Substring(7).TrimStart() }
    $i = $line.IndexOf('=')
    if ($i -lt 1) { continue }
    $key = $line.Substring(0, $i).Trim()
    if (-not $key) { continue }
    $value = $line.Substring($i + 1).TrimStart()
    if ($value.StartsWith('"')) {
      $sb = New-Object System.Text.StringBuilder
      $j = 1
      while ($j -lt $value.Length) {
        $c = $value[$j]
        if ([string]$c -eq '\' -and ($j + 1) -lt $value.Length) {
          $n = [string]$value[$j + 1]
          if ($n -eq 'n') { [void]$sb.Append("`n"); $j += 2; continue }
          if ($n -eq 'r') { [void]$sb.Append("`r"); $j += 2; continue }
          if ($n -eq '"') { [void]$sb.Append('"'); $j += 2; continue }
          if ($n -eq '\') { [void]$sb.Append('\'); $j += 2; continue }
          [void]$sb.Append($c); $j++
          [void]$sb.Append($n); $j++
          continue
        }
        if ([string]$c -eq '"') { break }
        [void]$sb.Append($c); $j++
      }
      $value = $sb.ToString()
    } elseif ($value.StartsWith("'")) {
      $end = $value.IndexOf("'", 1)
      if ($end -lt 0) { $value = $value.Substring(1) } else { $value = $value.Substring(1, $end - 1) }
    } else {
      $hash = $value.IndexOf('#')
      if ($hash -ge 0) { $value = $value.Substring(0, $hash) }
      $value = $value.TrimEnd()
    }
    $map[$key] = $value
  }
  return $map
}

function Get-EnvValue {
  param($Map, [string]$Key, $Default)
  if ($Map -and $Map.ContainsKey($Key) -and $Map[$Key]) { return $Map[$Key] }
  return $Default
}

function Resolve-DbConfig {
  param($Map, [string]$DbHost, [int]$DbPort, [string]$DbUser, [string]$DbPass, [string]$DbName)
  $hostName = if ($DbHost) { $DbHost.Trim() } else { [string](Get-EnvValue $Map 'DB_HOST' '127.0.0.1') }
  $port = 0
  if ($DbPort -gt 0) {
    $port = $DbPort
  } else {
    $portText = [string](Get-EnvValue $Map 'DB_PORT' '3306')
    if (-not [int]::TryParse($portText, [ref]$port)) { throw "Invalid DB_PORT value: $portText" }
  }
  if ($port -lt 1 -or $port -gt 65535) { throw "DB port out of range: $port" }
  $user = if ($DbUser) { $DbUser } else { [string](Get-EnvValue $Map 'DB_USER' 'couple') }
  $pass = if ($DbPass) { $DbPass } else { [string](Get-EnvValue $Map 'DB_PASS' '') }
  $name = if ($DbName) { $DbName } else { [string](Get-EnvValue $Map 'DB_NAME' 'couplealbum') }
  if ($name -notmatch '^[A-Za-z0-9_]+$') { throw "DbName must match [A-Za-z0-9_]: $name" }
  return @{ Host = $hostName; Port = $port; User = $user; Pass = $pass; Name = $name }
}

function Resolve-MysqlBin {
  param([string]$BinDir, [string]$Name)
  if ($BinDir) {
    $p = Join-Path $BinDir ($Name + '.exe')
    if (-not (Test-Path -LiteralPath $p)) { throw "MySQL client not found: $p" }
    return $p
  }
  $cmd = Get-Command $Name -ErrorAction SilentlyContinue
  if (-not $cmd) { throw "MySQL client $Name not found; install it or pass -MysqlBinDir" }
  return $cmd.Source
}

function Get-MySqlArgs {
  param($Db, [string]$Charset)
  return @(
    ('--host=' + $Db.Host),
    ('--port=' + $Db.Port),
    ('--user=' + $Db.User),
    ('--default-character-set=' + $Charset)
  )
}

function Resolve-HealthUrl {
  param($Map, [string]$Url)
  if ($Url -and $Url.Trim()) {
    $u = $Url.Trim()
    if ($u -notmatch '^https?://') { throw "Health URL must start with http:// or https://: $u" }
    return $u
  }
  $origin = ''
  if ($Map) { $origin = [string](Get-EnvValue $Map 'PUBLIC_ORIGIN' '') }
  $origin = $origin.Trim()
  if ($origin) {
    if ($origin -notmatch '^https?://') { throw "PUBLIC_ORIGIN must start with http:// or https://: $origin" }
    return ($origin.TrimEnd('/') + '/health')
  }
  $redirectPort = ''
  if ($Map) { $redirectPort = [string](Get-EnvValue $Map 'HTTP_REDIRECT_PORT' '') }
  if ($redirectPort -match '^\d+$' -and $redirectPort -ne '80') { return ('http://127.0.0.1:' + $redirectPort + '/health') }
  return 'http://127.0.0.1/health'
}

function Quote-WinArgument {
  param([string]$Value)
  if ($null -eq $Value) { return '""' }
  $s = [string]$Value
  if ($s.Length -gt 0 -and $s.IndexOfAny([char[]]@(' ', "`t", "`n", "`r", '"')) -lt 0 -and -not $s.EndsWith('\')) {
    return $s
  }
  $s = [regex]::Replace($s, '(\\*)"', '$1$1\"')
  $s = [regex]::Replace($s, '(\\+)$', '$1$1')
  return '"' + $s + '"'
}

function ConvertTo-NormalizedPathKey {
  param([string]$Path)
  if (-not $Path) { return '' }
  try { $full = [System.IO.Path]::GetFullPath($Path) } catch { $full = $Path }
  return $full.TrimEnd('\', '/').ToLowerInvariant()
}

function Get-FileSha256 {
  param([string]$Path)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $fs = [System.IO.File]::OpenRead($Path)
  try {
    return (($sha.ComputeHash($fs) | ForEach-Object { $_.ToString('x2') }) -join '')
  } finally {
    $fs.Dispose()
    $sha.Dispose()
  }
}

function Get-PhotoTreeStats {
  param([string]$Dir)
  $files = 0
  [int64]$bytes = 0
  if ($Dir -and (Test-Path -LiteralPath $Dir -PathType Container)) {
    foreach ($f in @(Get-ChildItem -LiteralPath $Dir -Recurse -File -Force -ErrorAction Stop)) {
      $files++
      $bytes += $f.Length
    }
  }
  return @{ Files = $files; Bytes = $bytes }
}

function Read-BackupManifest {
  param([string]$Dir)
  $path = Join-Path $Dir 'manifest.json'
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return $null }
  try {
    $raw = [System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)
    if ($raw.Length -gt 0 -and $raw[0] -eq [char]0xFEFF) { $raw = $raw.Substring(1) }
    if (-not $raw.Trim()) { return $null }
    return ($raw | ConvertFrom-Json)
  } catch {
    return $null
  }
}

function Test-BackupDir {
  param([string]$Dir)
  $res = @{ Valid = $false; Reason = ''; Manifest = $null; DbBytes = 0; PhotoFiles = 0; PhotoBytes = 0 }
  if (-not $Dir -or -not (Test-Path -LiteralPath $Dir -PathType Container)) { $res['Reason'] = 'backup directory missing'; return $res }
  $m = Read-BackupManifest $Dir
  if ($null -eq $m -or $m -isnot [System.Management.Automation.PSCustomObject]) { $res['Reason'] = 'manifest.json missing or invalid'; return $res }
  $names = @($m.PSObject.Properties | ForEach-Object { $_.Name })
  if ($names -notcontains 'dbBytes' -or $names -notcontains 'photoFiles') { $res['Reason'] = 'manifest.json missing dbBytes/photoFiles'; return $res }
  $sql = Join-Path $Dir 'db.sql'
  if (-not (Test-Path -LiteralPath $sql -PathType Leaf)) { $res['Reason'] = 'db.sql missing'; return $res }
  $sqlLen = (Get-Item -LiteralPath $sql).Length
  $wantBytes = [int64]0
  if (-not [int64]::TryParse([string]$m.dbBytes, [ref]$wantBytes) -or $wantBytes -lt 0) { $res['Reason'] = 'manifest dbBytes invalid'; return $res }
  if ($wantBytes -ne $sqlLen) { $res['Reason'] = "db.sql size $sqlLen != manifest dbBytes $wantBytes"; return $res }
  if ($names -contains 'dbSha256' -and [string]$m.dbSha256) {
    $actualSha = Get-FileSha256 $sql
    if ($actualSha -ne ([string]$m.dbSha256).ToLowerInvariant()) { $res['Reason'] = 'db.sql sha256 mismatch'; return $res }
  }
  $photosDir = Join-Path $Dir 'photos'
  if (-not (Test-Path -LiteralPath $photosDir -PathType Container)) { $res['Reason'] = 'photos directory missing'; return $res }
  $stats = Get-PhotoTreeStats $photosDir
  $wantFiles = 0
  if (-not [int]::TryParse([string]$m.photoFiles, [ref]$wantFiles) -or $wantFiles -lt 0) { $res['Reason'] = 'manifest photoFiles invalid'; return $res }
  if ($wantFiles -ne $stats['Files']) { $res['Reason'] = "photos count $($stats['Files']) != manifest photoFiles $wantFiles"; return $res }
  if ($names -contains 'photoBytes' -and [string]$m.photoBytes -ne '') {
    $wantPhotoBytes = [int64]0
    if (-not [int64]::TryParse([string]$m.photoBytes, [ref]$wantPhotoBytes) -or $wantPhotoBytes -lt 0) { $res['Reason'] = 'manifest photoBytes invalid'; return $res }
    if ($wantPhotoBytes -ne $stats['Bytes']) { $res['Reason'] = "photos bytes $($stats['Bytes']) != manifest photoBytes $wantPhotoBytes"; return $res }
  }
  $res['Valid'] = $true
  $res['Manifest'] = $m
  $res['DbBytes'] = $sqlLen
  $res['PhotoFiles'] = $stats['Files']
  $res['PhotoBytes'] = $stats['Bytes']
  return $res
}

function Test-DumpCompleted {
  param([string]$Path)
  $fs = New-Object System.IO.FileStream($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
  try {
    $len = $fs.Length
    if ($len -le 0) { return $false }
    $n = [int][Math]::Min([int64]4096, $len)
    [void]$fs.Seek(-$n, [System.IO.SeekOrigin]::End)
    $buf = New-Object byte[] $n
    $read = $fs.Read($buf, 0, $n)
    $text = [System.Text.Encoding]::ASCII.GetString($buf, 0, $read)
    return ($text -match '-- Dump completed')
  } finally {
    $fs.Dispose()
  }
}
