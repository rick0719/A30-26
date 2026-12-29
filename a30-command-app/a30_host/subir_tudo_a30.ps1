# A30 Command - Inicializador PowerShell (Windows PC / Notebook)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$EnvFile = Join-Path $HOME ".a30_env"
if (Test-Path $EnvFile) {
  Get-Content $EnvFile | ForEach-Object {
    if ($_ -match '^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)\s*$') {
      $val = $Matches[2].Trim().Trim('"').Trim("'")
      [Environment]::SetEnvironmentVariable($Matches[1], $val, "Process")
    }
  }
}

$ScriptPath = Join-Path $PSScriptRoot "iniciar_a30.py"
if (-not (Test-Path $ScriptPath)) {
  $AltPath = Join-Path $HOME "iniciar_a30.py"
  if (Test-Path $AltPath) { $ScriptPath = $AltPath }
}

if (-not (Test-Path $ScriptPath)) {
  Write-Host "[ERRO] iniciar_a30.py nao encontrado em $HOME" -ForegroundColor Red
  exit 1
}

$PyCands = @()
foreach ($base in @("$env:LOCALAPPDATA\Programs\Python", "$env:ProgramFiles\Python", "$env:ProgramFiles")) {
  if ($base -and (Test-Path $base)) {
    Get-ChildItem -Path $base -Directory -Filter "Python3*" -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object {
      $c = Join-Path $_.FullName "python.exe"
      if (Test-Path $c) { $PyCands += $c }
    }
  }
}
foreach ($cmdName in @("python", "py")) {
  $ci = Get-Command $cmdName -ErrorAction SilentlyContinue
  if ($ci -and $ci.Source -and ($ci.Source -notlike '*\WindowsApps\*')) { $PyCands += $ci.Source }
}

$ChosenPy = $null
foreach ($c in ($PyCands | Select-Object -Unique)) {
  $isPy = ([System.IO.Path]::GetFileName($c) -ieq "py.exe")
  if ($isPy) {
    & $c -3 -c "import fastapi, uvicorn" *> $null
  } else {
    & $c -c "import fastapi, uvicorn" *> $null
  }
  if ($LASTEXITCODE -eq 0) { $ChosenPy = $c; break }
}
if (-not $ChosenPy) {
  foreach ($c in ($PyCands | Select-Object -Unique)) {
    $isPy = ([System.IO.Path]::GetFileName($c) -ieq "py.exe")
    if ($isPy) {
      & $c -3 -c "import sys" *> $null
    } else {
      & $c -c "import sys" *> $null
    }
    if ($LASTEXITCODE -eq 0) { $ChosenPy = $c; break }
  }
}

if ($ChosenPy) {
  if ([System.IO.Path]::GetFileName($ChosenPy) -ieq "py.exe") {
    & $ChosenPy -3 $ScriptPath @args
  } else {
    & $ChosenPy $ScriptPath @args
  }
} else {
  Write-Host "[ERRO] Instale Python 3: winget install Python.Python.3.12" -ForegroundColor Red
  exit 1
}
