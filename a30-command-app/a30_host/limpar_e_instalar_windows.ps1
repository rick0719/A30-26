# ==============================================================================
# A30 Command - Kit Faxina & Instalacao Completa (Windows PC / Notebook)
# ==============================================================================
param([switch]$ResetTotal, [switch]$AutoStart)

$ErrorActionPreference = "Continue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } elseif ($MyInvocation.MyCommand.Path) { Split-Path -Parent $MyInvocation.MyCommand.Path } else { $HOME }
if ((Get-Location).Path -match '\\Windows\\System32$') {
  Set-Location $HOME
}

Write-Host "=======================================================" -ForegroundColor Cyan
Write-Host " A30 Command - Limpeza e Instalacao Completa (Windows)" -ForegroundColor Cyan
Write-Host "=======================================================" -ForegroundColor Cyan

try {
  Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned -Force -ErrorAction SilentlyContinue
} catch {}

function Refresh-EnvPath {
  $m = [Environment]::GetEnvironmentVariable("Path", "Machine")
  $u = [Environment]::GetEnvironmentVariable("Path", "User")
  $pyDirs = @()
  foreach ($root in @("$env:LOCALAPPDATA\Programs\Python", "$env:ProgramFiles\Python")) {
    if ($root -and (Test-Path $root)) {
      Get-ChildItem -Path $root -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object {
        $pyDirs += $_.FullName
        $pyDirs += (Join-Path $_.FullName "Scripts")
      }
    }
  }
  foreach ($ver in @("Python313", "Python312", "Python311", "Python310")) {
    $d1 = Join-Path $env:ProgramFiles $ver
    if (Test-Path $d1) { $pyDirs += $d1; $pyDirs += (Join-Path $d1 "Scripts") }
  }
  $extra = ($pyDirs + @(
    "$env:ProgramFiles\cloudflared",
    "$env:ProgramFiles\nodejs",
    "$env:LOCALAPPDATA\Programs\cloudflared",
    "$env:LOCALAPPDATA\Microsoft\WinGet\Links"
  ) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique) -join ";"
  $env:Path = "$extra;$m;$u"
}

Write-Host " [1/6] Encerrando processos antigos e liberando portas 8000 e 4173..." -ForegroundColor Yellow
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
  $_.ProcessId -ne $PID -and (
    $_.Name -eq 'cloudflared.exe' -or
    $_.CommandLine -like '*servidor_a30*' -or
    $_.CommandLine -like '*a30-command-app*' -or
    $_.CommandLine -like '*server.ts*'
  )
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

Get-NetTCPConnection -LocalPort 8000,4173 -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
  if ($_.OwningProcess -and $_.OwningProcess -ne $PID) {
    Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
  }
}

Write-Host " [2/6] Limpando arquivos temporarios e pastas quebradas..." -ForegroundColor Yellow
@(
  ".a30_stack.pid", ".a30_supervisor.pid", ".a30_webapp.pid", ".a30_app_supervisor.pid",
  ".a30_app_port", ".a30_app_dir", ".a30_deploy_pkg.zip",
  "a30_server.log", "a30_app.log", "a30_tunnel_api.log", "a30_tunnel_app.log", "a30_webapp.log"
) | ForEach-Object {
  $p = Join-Path $HOME $_
  if (Test-Path $p) { Remove-Item $p -Force -ErrorAction SilentlyContinue }
}
$partsDir = Join-Path $HOME ".a30_deploy_parts"
if (Test-Path $partsDir) { Remove-Item $partsDir -Recurse -Force -ErrorAction SilentlyContinue }

if ($ResetTotal) {
  $agDir = Join-Path $HOME "agente_a30"
  if (Test-Path $agDir) { Remove-Item $agDir -Recurse -Force -ErrorAction SilentlyContinue }
}

$AppDir = Join-Path $ScriptDir "a30-command-app"
if (-not (Test-Path (Join-Path $AppDir "package.json"))) {
  $AppDir = Join-Path $HOME "a30-command-app"
}
$NmDir = Join-Path $AppDir "node_modules"
if (Test-Path $NmDir) {
  $tsxBin = Join-Path $NmDir ".bin\tsx.cmd"
  $expDir = Join-Path $NmDir "express"
  if (-not (Test-Path $tsxBin) -or -not (Test-Path $expDir)) {
    Write-Host "   [FIX] Removendo node_modules incompleto em $AppDir..." -ForegroundColor DarkYellow
    Remove-Item $NmDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}

Write-Host " [3/6] Verificando Python, Node.js, Git e cloudflared via winget..." -ForegroundColor Yellow
Refresh-EnvPath

function Resolve-RealPythonExe {
  $candidates = @()
  foreach ($base in @("$env:LOCALAPPDATA\Programs\Python", "$env:ProgramFiles\Python", "$env:ProgramFiles")) {
    if ($base -and (Test-Path $base)) {
      Get-ChildItem -Path $base -Directory -Filter "Python3*" -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object {
        $cand = Join-Path $_.FullName "python.exe"
        if (Test-Path $cand) { $candidates += $cand }
      }
    }
  }
  foreach ($cmdName in @("python", "py")) {
    $cmdInfo = Get-Command $cmdName -ErrorAction SilentlyContinue
    if ($cmdInfo -and $cmdInfo.Source -and ($cmdInfo.Source -notlike '*\WindowsApps\*')) {
      $candidates += $cmdInfo.Source
    }
  }
  Push-Location $env:TEMP
  try {
    foreach ($c in ($candidates | Select-Object -Unique)) {
      $isPyLauncher = ([System.IO.Path]::GetFileName($c) -ieq "py.exe")
      $exeOut = if ($isPyLauncher) {
        & $c -3 -c "import sys; print('A30_PY=' + sys.executable)" 2>$null
      } else {
        & $c -c "import sys; print('A30_PY=' + sys.executable)" 2>$null
      }
      if ($LASTEXITCODE -eq 0 -and $exeOut) {
        $matchLine = ($exeOut | Where-Object { $_ -match '^A30_PY=(.+)$' } | Select-Object -Last 1)
        if ($matchLine -and ($matchLine -match '^A30_PY=(.+)$')) {
          $resolved = $Matches[1].Trim()
          if ($resolved -and (Test-Path $resolved) -and ($resolved -notlike '*\WindowsApps\*')) {
            return $resolved
          }
        }
      }
    }
  } finally {
    Pop-Location
  }
  return $null
}

function Ensure-WinTool($cmdName, $wingetId, $label) {
  if ($cmdName -eq "python") {
    $realPy = Resolve-RealPythonExe
    if ($realPy) {
      Write-Host "   [OK]   $label ja instalado ($realPy)." -ForegroundColor Green
      return
    }
  } elseif (Get-Command $cmdName -ErrorAction SilentlyContinue) {
    Write-Host "   [OK]   $label ja instalado." -ForegroundColor Green
    return
  }
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host "   [INST] Instalando $label via winget..." -ForegroundColor Cyan
    winget install --id $wingetId --exact --accept-source-agreements --accept-package-agreements --silent
    Refresh-EnvPath
  } else {
    Write-Host "   [AVISO] $label nao encontrado e winget indisponivel." -ForegroundColor Red
  }
}

Ensure-WinTool "python" "Python.Python.3.12" "Python 3.12"
Ensure-WinTool "node" "OpenJS.NodeJS.LTS" "Node.js LTS"
Ensure-WinTool "cloudflared" "Cloudflare.cloudflared" "Cloudflare Tunnel (cloudflared)"
Ensure-WinTool "git" "Git.Git" "Git"
Refresh-EnvPath

$PyExe = Resolve-RealPythonExe
if (-not $PyExe) {
  Write-Host " [ERRO] Python 3 real nao encontrado apos instalacao (evite o atalho da Microsoft Store). Reabra o terminal e tente novamente." -ForegroundColor Red
  exit 1
}

function Format-PyErr($rawOut) {
  $lines = @()
  foreach ($item in @($rawOut)) {
    if ($item -is [System.Management.Automation.ErrorRecord]) {
      if ($item.Exception -and $item.Exception.Message) { $lines += $item.Exception.Message }
    } elseif ($null -ne $item) {
      $lines += "$item"
    }
  }
  $txt = (($lines | Where-Object { $_ -and $_.Trim() -ne "" }) -join " | ").Trim()
  if ($txt.Length -gt 420) {
    $txt = "..." + $txt.Substring($txt.Length - 420)
  }
  return $txt
}

function Invoke-PyCapture($exe, $pyArgs) {
  $prevPyPath = $env:PYTHONPATH
  $prevPyStart = $env:PYTHONSTARTUP
  $env:PYTHONPATH = $null
  $env:PYTHONSTARTUP = $null
  Push-Location $env:TEMP
  try {
    $out = & $exe @pyArgs 2>&1
    return @{ Code = [int]$LASTEXITCODE; Out = $out }
  } finally {
    Pop-Location
    $env:PYTHONPATH = $prevPyPath
    $env:PYTHONSTARTUP = $prevPyStart
  }
}

function Repair-WindowsPyStdlib($targetPy) {
  $pyProbe = "import sys, os; print('PYVER=' + '.'.join(map(str, sys.version_info[:3]))); print('LIBDIR=' + os.path.dirname(os.__file__)); import subprocess; ok = all(hasattr(subprocess, k) for k in ('PIPE','STDOUT','Popen','run')); sys.exit(0 if ok else 42)"
  $chk = Invoke-PyCapture $targetPy @("-c", $pyProbe)
  if ($chk.Code -eq 0) { return $true }
  $pyVer = $null
  $libDir = $null
  foreach ($ln in @($chk.Out)) {
    $s = if ($ln -is [System.Management.Automation.ErrorRecord] -and $ln.Exception) { $ln.Exception.Message } else { "$ln" }
    if ($s -match 'PYVER=(\d+\.\d+\.\d+)') { $pyVer = $Matches[1] }
    if ($s -match 'LIBDIR=([^\r\n]+)') { $libDir = $Matches[1].Trim() }
  }
  if (-not $libDir) {
    $libDir = Join-Path (Split-Path -Parent $targetPy) "Lib"
  }
  $subPath = Join-Path $libDir "subprocess.py"
  Write-Host "   [FIX] Modulo padrao subprocess.py corrompido em $subPath -- restaurando versao oficial..." -ForegroundColor Yellow
  if (-not $pyVer) { $pyVer = "3.13.0" }
  $parts = $pyVer.Split('.')
  $minorTag = "$($parts[0]).$($parts[1])"
  $urls = @(
    "https://raw.githubusercontent.com/python/cpython/v$pyVer/Lib/subprocess.py",
    "https://raw.githubusercontent.com/python/cpython/$minorTag/Lib/subprocess.py"
  )
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $restored = $false
  foreach ($u in $urls) {
    try {
      $resp = Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 20
      $body = [string]$resp.Content
      if ($body -and ($body -match 'PIPE\s*=') -and ($body -match 'STDOUT\s*=') -and ($body -match 'class Popen')) {
        if (Test-Path $subPath) {
          Copy-Item $subPath "$subPath.broken.bak" -Force -ErrorAction SilentlyContinue
        }
        [System.IO.File]::WriteAllText($subPath, $body, (New-Object System.Text.UTF8Encoding($false)))
        $pycacheDir = Join-Path $libDir "__pycache__"
        if (Test-Path $pycacheDir) {
          Get-ChildItem -Path $pycacheDir -Filter "subprocess.*.pyc" -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
        }
        $rechk = Invoke-PyCapture $targetPy @("-c", "import subprocess; assert hasattr(subprocess,'PIPE') and hasattr(subprocess,'STDOUT') and hasattr(subprocess,'Popen')")
        if ($rechk.Code -eq 0) {
          Write-Host "   [OK]   subprocess.py oficial ($pyVer) restaurado com sucesso!" -ForegroundColor Green
          $restored = $true
          break
        }
      }
    } catch {}
  }
  if (-not $restored) {
    Write-Host "   [ERRO] Nao foi possivel restaurar subprocess.py automaticamente. Reinstale o Python ou remova o arquivo corrompido." -ForegroundColor Red
  }
  return $restored
}

# Verificar se ha scripts .py com nomes reservados em System32 ou HOME causando conflito de import
foreach ($checkDir in @("$env:SystemRoot\System32", $HOME)) {
  foreach ($shadowName in @("uvicorn.py", "fastapi.py", "websockets.py", "pydantic.py", "requests.py", "bs4.py", "selenium.py", "shutil.py", "copy.py", "click.py", "h11.py", "sitecustomize.py", "usercustomize.py")) {
    $shadowPath = Join-Path $checkDir $shadowName
    if (Test-Path $shadowPath) {
      Write-Host "   [AVISO] Arquivo Python potencialmente conflitante encontrado em: $shadowPath" -ForegroundColor DarkYellow
    }
  }
}

$VenvDir = Join-Path $HOME "a30_venv"
$VenvPy = Join-Path $VenvDir "Scripts\python.exe"
if ($ResetTotal -and (Test-Path $VenvDir)) {
  Remove-Item $VenvDir -Recurse -Force -ErrorAction SilentlyContinue
}
$BasePyExe = $PyExe
[void](Repair-WindowsPyStdlib $BasePyExe)
if (Test-Path $VenvDir) {
  $chkVenv = if (Test-Path $VenvPy) {
    Invoke-PyCapture $VenvPy @("-c", "import sys, subprocess; assert hasattr(subprocess,'PIPE'); print(sys.executable)")
  } else {
    @{ Code = 1; Out = $null }
  }
  if ($chkVenv.Code -eq 0) {
    $venvMods = Invoke-PyCapture $VenvPy @("-c", "import fastapi, uvicorn, pydantic, requests, bs4, selenium")
    if ($venvMods.Code -eq 0) {
      $PyExe = $VenvPy
    } else {
      $baseMods = Invoke-PyCapture $BasePyExe @("-c", "import fastapi, uvicorn, pydantic, requests, bs4, selenium")
      if ($baseMods.Code -eq 0) {
        Write-Host "   [FIX] Removendo venv incompleto em $VenvDir (Python base ja possui as dependencias)..." -ForegroundColor Yellow
        Remove-Item $VenvDir -Recurse -Force -ErrorAction SilentlyContinue
        if (Test-Path $VenvDir) { cmd /c rmdir /s /q "$VenvDir" 2>$null }
      } else {
        $PyExe = $VenvPy
      }
    }
  } else {
    Write-Host "   [FIX] Removendo venv quebrado/obsoleto em $VenvDir..." -ForegroundColor Yellow
    Remove-Item $VenvDir -Recurse -Force -ErrorAction SilentlyContinue
    if (Test-Path $VenvDir) { cmd /c rmdir /s /q "$VenvDir" 2>$null }
  }
}

Write-Host " [4/6] Instalando e validando modulos Python..." -ForegroundColor Yellow

$pyDeps = @(
  @{ mod = "fastapi"; pkg = "fastapi"; opt = $false },
  @{ mod = "uvicorn"; pkg = "uvicorn"; opt = $false },
  @{ mod = "websockets"; pkg = "websockets"; opt = $false },
  @{ mod = "pydantic"; pkg = "pydantic"; opt = $false },
  @{ mod = "requests"; pkg = "requests"; opt = $false },
  @{ mod = "bs4"; pkg = "beautifulsoup4"; opt = $false },
  @{ mod = "selenium"; pkg = "selenium"; opt = $false },
  @{ mod = "PIL"; pkg = "pillow"; opt = $true }
)

function Install-PyDepsSuite($targetPy, [bool]$allowUserFlag) {
  $pipChk = Invoke-PyCapture $targetPy @("-m", "pip", "--version")
  if ($pipChk.Code -ne 0) {
    Write-Host "   [FIX] Habilitando pip com ensurepip..." -ForegroundColor Cyan
    [void](Invoke-PyCapture $targetPy @("-m", "ensurepip", "--upgrade"))
  }
  $script:FailedPkgs = @()
  foreach ($d in $pyDeps) {
    $chk = Invoke-PyCapture $targetPy @("-c", "import $($d.mod)")
    if ($chk.Code -eq 0) {
      Write-Host "   [OK]   $($d.pkg)" -ForegroundColor Green
      continue
    }
    Write-Host "   [INST] $($d.pkg)..." -ForegroundColor Cyan
    $p1 = Invoke-PyCapture $targetPy @("-m", "pip", "install", "--no-cache-dir", "--upgrade", "--quiet", $d.pkg)
    $chk = Invoke-PyCapture $targetPy @("-c", "import $($d.mod)")
    if ($chk.Code -ne 0) {
      $p1 = Invoke-PyCapture $targetPy @("-m", "pip", "install", "--no-cache-dir", "--force-reinstall", "--ignore-installed", $d.pkg)
      $chk = Invoke-PyCapture $targetPy @("-c", "import $($d.mod)")
    }
    if ($chk.Code -ne 0 -and $allowUserFlag) {
      $p1 = Invoke-PyCapture $targetPy @("-m", "pip", "install", "--no-cache-dir", "--user", "--force-reinstall", $d.pkg)
      $chk = Invoke-PyCapture $targetPy @("-c", "import $($d.mod)")
    }
    if ($chk.Code -eq 0) {
      Write-Host "   [OK]   $($d.pkg) validado!" -ForegroundColor Green
    } elseif (-not $d.opt) {
      $impErr = Format-PyErr $chk.Out
      $pipErr = Format-PyErr $p1.Out
      Write-Host "   [ERRO] Falha ao validar $($d.pkg): $impErr" -ForegroundColor Red
      if ($pipErr -and $p1.Code -ne 0) {
        Write-Host "   [PIP]  $pipErr" -ForegroundColor DarkYellow
      }
      $script:FailedPkgs += $d.pkg
    } else {
      Write-Host "   [AVISO] Pacote opcional $($d.pkg) indisponivel." -ForegroundColor DarkYellow
    }
  }
}

$script:FailedPkgs = @()
Install-PyDepsSuite $PyExe ($PyExe -ne $VenvPy)
if ($script:FailedPkgs.Count -gt 0 -and $PyExe -ne $VenvPy) {
  Write-Host ("   [FIX] Ambiente global falhou para (" + ($script:FailedPkgs -join ", ") + "); criando venv isolado em $VenvDir...") -ForegroundColor Yellow
  if (Test-Path $VenvDir) {
    Remove-Item $VenvDir -Recurse -Force -ErrorAction SilentlyContinue
  }
  $venvCreate = Invoke-PyCapture $BasePyExe @("-m", "venv", $VenvDir)
  if ($venvCreate.Code -eq 0 -and (Test-Path $VenvPy)) {
    $PyExe = $VenvPy
    Write-Host "   [OK]   Venv isolado criado: $PyExe" -ForegroundColor Green
    Install-PyDepsSuite $PyExe $false
  } else {
    Write-Host ("   [ERRO] Nao foi possivel criar venv em $VenvDir - " + (Format-PyErr $venvCreate.Out)) -ForegroundColor Red
  }
}
$FailedPkgs = $script:FailedPkgs
$PyFail = ($FailedPkgs.Count -gt 0)

Write-Host " [5/6] Preparando App Web local em $AppDir..." -ForegroundColor Yellow
$nodeOk = $false
try {
  & node -v *> $null
  if ($LASTEXITCODE -eq 0) { $nodeOk = $true }
} catch {}

if ((Test-Path (Join-Path $AppDir "package.json")) -and $nodeOk -and (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
  Push-Location $AppDir
  $hasTsx = Test-Path (Join-Path $AppDir "node_modules\.bin\tsx.cmd")
  $hasExp = Test-Path (Join-Path $AppDir "node_modules\express")
  if (-not $hasTsx -or -not $hasExp) {
    Write-Host "   [INST] Executando npm install..." -ForegroundColor Cyan
    & npm.cmd install --legacy-peer-deps --no-audit --no-fund
  }
  if (-not (Test-Path (Join-Path $AppDir "dist\index.html"))) {
    Write-Host "   [BUILD] Compilando dist/ do painel..." -ForegroundColor Cyan
    & npm.cmd run build
  }
  Pop-Location
  if ((Test-Path (Join-Path $AppDir "node_modules\.bin\tsx.cmd")) -and (Test-Path (Join-Path $AppDir "node_modules\express"))) {
    Write-Host "   [OK]   a30-command-app pronto!" -ForegroundColor Green
  } else {
    Write-Host "   [AVISO] Dependencias Node incompletas; apenas API (:8000) ficara disponivel." -ForegroundColor DarkYellow
  }
} else {
  Write-Host "   [AVISO] Node.js ou package.json ausente; apenas API (:8000) ficara disponivel." -ForegroundColor DarkYellow
}

Write-Host " [6/6] Validacao final..." -ForegroundColor Yellow

$Launcher = Join-Path $ScriptDir "iniciar_a30.py"
if (-not (Test-Path $Launcher)) {
  $Launcher = Join-Path $HOME "iniciar_a30.py"
}

$cfOk = [bool](Get-Command cloudflared -ErrorAction SilentlyContinue)

if (-not $PyFail -and $cfOk) {
  Write-Host "=======================================================" -ForegroundColor Green
  Write-Host " [SUCESSO] Kit Windows pronto! Iniciando ou execute:" -ForegroundColor Green
  Write-Host ("   & '" + $PyExe + "' '" + $Launcher + "'") -ForegroundColor White
  Write-Host "=======================================================" -ForegroundColor Green
  if ($AutoStart) {
    if (Test-Path $Launcher) {
      Write-Host " [BOOT] Iniciando A30 Command automaticamente..." -ForegroundColor Cyan
      & $PyExe $Launcher
      exit $LASTEXITCODE
    } else {
      Write-Host " [ERRO] iniciar_a30.py nao encontrado em $ScriptDir nem em $HOME." -ForegroundColor Red
      exit 1
    }
  }
  exit 0
} else {
  Write-Host "=======================================================" -ForegroundColor Red
  if ($PyFail) {
    Write-Host (" [ERRO] Modulos Python pendentes: " + ($FailedPkgs -join ", ")) -ForegroundColor Red
    Write-Host (" [DICA] Rode: & '" + $PyExe + "' -m pip install --force-reinstall " + ($FailedPkgs -join " ")) -ForegroundColor Yellow
  }
  if (-not $cfOk) {
    Write-Host " [ERRO] cloudflared nao encontrado no PATH. Execute: winget install Cloudflare.cloudflared" -ForegroundColor Red
  }
  Write-Host "=======================================================" -ForegroundColor Red
  exit 1
}
