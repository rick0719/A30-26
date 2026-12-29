export type OsKitId = 'termux' | 'windows' | 'linux' | 'macos';

export const OS_CLEANUP_TERMUX_SH = `#!/usr/bin/env bash
# ==============================================================================
# A30 Command - Kit Faxina & Instalacao Completa (Android / Termux)
# ==============================================================================
set -u

SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || pwd)"
TERMUX_BIN="/data/data/com.termux/files/usr/bin"
[ -d "$TERMUX_BIN" ] && export PATH="$TERMUX_BIN:\${PATH}"

RESET_TOTAL=0
for arg in "$@"; do
  case "$arg" in
    --reset-total) RESET_TOTAL=1 ;;
  esac
done

echo "======================================================="
echo " A30 Command - Limpeza e Instalacao Completa (Termux)"
echo "======================================================="

# 1. Encerrar processos travados e liberar portas 8000 e 4173
echo " [1/6] Encerrando processos antigos e liberando portas..."
for pat in "cloudflared" "servidor_a30" "start_a30\\.sh" "subir_tudo_a30\\.sh" "iniciar_a30\\.py" "tsx.*server\\.ts" "node.*server\\.ts" "a30-command-app" "uvicorn" "vite"; do
  pkill -TERM -f "$pat" 2>/dev/null || true
done
sleep 1
for pat in "cloudflared" "servidor_a30" "start_a30\\.sh" "subir_tudo_a30\\.sh" "iniciar_a30\\.py" "tsx.*server\\.ts" "node.*server\\.ts" "a30-command-app" "uvicorn" "vite"; do
  pkill -KILL -f "$pat" 2>/dev/null || true
done
if command -v fuser >/dev/null 2>&1; then
  fuser -k 8000/tcp >/dev/null 2>&1 || true
  fuser -k 4173/tcp >/dev/null 2>&1 || true
fi

# 2. Limpar residuos malformados preservando ~/.a30_env e ~/agente_a30
echo " [2/6] Limpando caches, travas e arquivos quebrados (preservando ~/.a30_env)..."
rm -f "$HOME/.a30_stack.pid" "$HOME/.a30_supervisor.pid" "$HOME/.a30_webapp.pid" \\
      "$HOME/.a30_app_supervisor.pid" "$HOME/.a30_app_port" "$HOME/.a30_app_dir" \\
      "$HOME/.a30_deploy_pkg.zip" "$HOME/a30_server.log" "$HOME/a30_app.log" \\
      "$HOME/a30_tunnel_api.log" "$HOME/a30_tunnel_app.log" "$HOME/a30_webapp.log" 2>/dev/null || true
rm -rf "$HOME/.a30_deploy_parts" 2>/dev/null || true

if [ "$RESET_TOTAL" = "1" ]; then
  echo " [WARN] --reset-total ativo: limpando tambem ~/agente_a30 e cache pip..."
  rm -rf "$HOME/agente_a30" "$HOME/.cache/pip" 2>/dev/null || true
fi

APP_DIR="$HOME/a30-command-app"
if [ -f "$SCRIPT_DIR/a30-command-app/package.json" ]; then
  APP_DIR="$SCRIPT_DIR/a30-command-app"
fi
if [ -d "$APP_DIR/node_modules" ]; then
  if [ ! -x "$APP_DIR/node_modules/.bin/tsx" ] || [ ! -d "$APP_DIR/node_modules/express" ]; then
    echo " [FIX]  node_modules incompleto detectado em $APP_DIR; removendo para reinstalar limpo..."
    rm -rf "$APP_DIR/node_modules" 2>/dev/null || true
  fi
fi

chmod +x "$SCRIPT_DIR/start_a30.sh" "$SCRIPT_DIR/subir_tudo_a30.sh" "$SCRIPT_DIR/iniciar_a30.py" "$SCRIPT_DIR/limpar_e_instalar_termux.sh" "$HOME/start_a30.sh" "$HOME/subir_tudo_a30.sh" "$HOME/iniciar_a30.py" "$HOME/limpar_e_instalar_termux.sh" 2>/dev/null || true
if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock </dev/null >/dev/null 2>&1 || true
fi

# 3. Instalar pacotes base do Termux (inclui libexpat + libicu para Python 3.14 e Node.js)
echo " [3/6] Verificando e atualizando pacotes base do Termux (python, libexpat, libicu, node, cloudflared)..."
export DEBIAN_FRONTEND=noninteractive
PKG_OPTS=(-y -o Dpkg::Options::="--force-confdef" -o Dpkg::Options::="--force-confold")
pkg update -y >/dev/null 2>&1 || apt-get update -y >/dev/null 2>&1 || true

instalar_pkg_termux() {
  local p="$1"
  pkg install "\${PKG_OPTS[@]}" "$p" >/dev/null 2>&1 || apt-get install "\${PKG_OPTS[@]}" "$p" >/dev/null 2>&1 || true
}

for p in libexpat libicu openssl libffi zlib sqlite libsqlite c-ares libuv libc++ python python-pip cloudflared curl unzip git; do
  instalar_pkg_termux "$p"
done

if ! python3 -c "import pyexpat" >/dev/null 2>&1; then
  echo " [FIX]  Incompatibilidade libexpat/pyexpat detectada; sincronizando pacotes do Termux..."
  pkg upgrade "\${PKG_OPTS[@]}" >/dev/null 2>&1 || apt-get upgrade "\${PKG_OPTS[@]}" >/dev/null 2>&1 || true
  instalar_pkg_termux libexpat
  instalar_pkg_termux python
fi

# Validar execucao REAL do Node.js (evita erro libicui18n.so.79 not found)
if ! node -v >/dev/null 2>&1 || ! npm --version >/dev/null 2>&1; then
  echo " [FIX]  Instalando/sincronizando Node.js + libicu no Termux..."
  instalar_pkg_termux libicu
  instalar_pkg_termux c-ares
  instalar_pkg_termux libuv
  instalar_pkg_termux libc++
  instalar_pkg_termux nodejs-lts
  if ! node -v >/dev/null 2>&1 || ! npm --version >/dev/null 2>&1; then
    pkg upgrade "\${PKG_OPTS[@]}" >/dev/null 2>&1 || apt-get upgrade "\${PKG_OPTS[@]}" >/dev/null 2>&1 || true
    instalar_pkg_termux libicu
    instalar_pkg_termux nodejs-lts
  fi
  if ! node -v >/dev/null 2>&1 || ! npm --version >/dev/null 2>&1; then
    instalar_pkg_termux nodejs
  fi
fi

# Pacotes nativos opcionais (ajudam Pillow/cryptography no Python 3.14 do Termux)
for opt in python-pillow libjpeg-turbo; do
  instalar_pkg_termux "$opt"
done

python3 -m ensurepip --upgrade >/dev/null 2>&1 || true

# 4. Instalar e validar dependencias Python modulo por modulo
echo " [4/6] Instalando e validando dependencias Python (fastapi, uvicorn, websockets...)..."
instalar_py() {
  local mod="$1"
  local pkg="$2"
  local opcional="\${3:-0}"
  if python3 -c "import $mod" >/dev/null 2>&1; then
    echo "   [OK]   $pkg"
    return 0
  fi
  echo "   [INST] $pkg..."
  python3 -m pip install --no-cache-dir --quiet "$pkg" >/dev/null 2>&1 \\
    || python3 -m pip install --break-system-packages --no-cache-dir --quiet "$pkg" >/dev/null 2>&1 \\
    || python3 -m pip install --no-cache-dir "$pkg" >/dev/null 2>&1 \\
    || python3 -m pip install --break-system-packages --no-cache-dir "$pkg" >/dev/null 2>&1 || true

  if python3 -c "import $mod" >/dev/null 2>&1; then
    echo "   [OK]   $pkg validado!"
    return 0
  fi

  # Fallback extra para websockets se pip falhar por pyexpat/wheel no Termux
  if [ "$pkg" = "websockets" ]; then
    instalar_pkg_termux python-websockets
    if ! python3 -c "import websockets" >/dev/null 2>&1; then
      python3 - <<'__PY_WS_WHEEL__' >/dev/null 2>&1 || true
import io, json, site, urllib.request, zipfile
data = json.loads(urllib.request.urlopen("https://pypi.org/pypi/websockets/json", timeout=20).read().decode("utf-8"))
whl_url = None
for item in data.get("urls", []):
    fn = item.get("filename", "")
    if fn.endswith("-py3-none-any.whl"):
        whl_url = item.get("url")
        break
if not whl_url:
    for item in data.get("urls", []):
        fn = item.get("filename", "")
        if fn.endswith(".whl") and "none-any" in fn:
            whl_url = item.get("url")
            break
if whl_url:
    raw = urllib.request.urlopen(whl_url, timeout=30).read()
    sp = site.getsitepackages()[0]
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        for member in zf.infolist():
            if member.filename.startswith("websockets/"):
                zf.extract(member, sp)
__PY_WS_WHEEL__
    fi
    if python3 -c "import websockets" >/dev/null 2>&1; then
      echo "   [OK]   websockets instalado via fallback!"
      return 0
    fi
  fi

  if [ "$opcional" = "1" ]; then
    echo "   [AVISO] Pacote opcional/fallback $pkg indisponivel (o servidor continuara normalmente)."
    return 0
  fi
  echo "   [ERRO] Falha ao importar $mod apos instalar $pkg!"
  return 1
}

FALHA_PY=0
instalar_py fastapi fastapi 0 || FALHA_PY=1
instalar_py uvicorn uvicorn 0 || FALHA_PY=1
instalar_py websockets websockets 1
instalar_py pydantic pydantic 0 || FALHA_PY=1
instalar_py requests requests 0 || FALHA_PY=1
instalar_py bs4 beautifulsoup4 0 || FALHA_PY=1
instalar_py selenium selenium 0 || FALHA_PY=1
instalar_py PIL pillow 1

# 5. Preparar App Web local (~/a30-command-app)
echo " [5/6] Preparando App Web local em $APP_DIR..."
APP_OK=0
if [ -f "$APP_DIR/package.json" ] && node -v >/dev/null 2>&1 && npm --version >/dev/null 2>&1; then
  if [ ! -d "$APP_DIR/node_modules" ] || [ ! -x "$APP_DIR/node_modules/.bin/tsx" ] || [ ! -d "$APP_DIR/node_modules/express" ]; then
    echo "   [INST] Executando npm install em $APP_DIR (pode levar 1-2 min)..."
    npm --prefix "$APP_DIR" install --legacy-peer-deps --no-audit --no-fund || true
  fi
  if [ ! -f "$APP_DIR/dist/index.html" ]; then
    echo "   [BUILD] Compilando dist/ do painel..."
    NODE_OPTIONS="--max-old-space-size=512" npm --prefix "$APP_DIR" run build || true
  fi
  if [ -x "$APP_DIR/node_modules/.bin/tsx" ] && [ -d "$APP_DIR/node_modules/express" ]; then
    APP_OK=1
    echo "   [OK]   a30-command-app pronto (Node $(node -v 2>/dev/null || true))!"
  else
    echo "   [AVISO] Dependencias Node incompletas em $APP_DIR; apenas API (:8000) ficara disponivel."
  fi
else
  echo "   [AVISO] Node.js/npm nao executou corretamente (tente: pkg upgrade && pkg install libicu nodejs-lts)."
  echo "           Apenas API (:8000) ficara disponivel ate corrigir o Node.js."
fi

# 6. Validacao final
echo " [6/6] Validacao final..."
if [ "$FALHA_PY" -eq 0 ] && command -v cloudflared >/dev/null 2>&1; then
  echo "======================================================="
  if [ "$APP_OK" -eq 1 ]; then
    echo " [SUCESSO] Kit Termux limpo e validado!"
  else
    echo " [OK] Kit Termux validado (API :8000 pronta; confira aviso do Node acima para Painel :4173)."
  fi
  echo "======================================================="
  exit 0
else
  echo "======================================================="
  echo " [ATENCAO] Verifique os avisos acima antes de subir."
  echo "======================================================="
  exit 1
fi
`;

export const OS_CLEANUP_WINDOWS_PS1 = `# ==============================================================================
# A30 Command - Kit Faxina & Instalacao Completa (Windows PC / Notebook)
# ==============================================================================
param([switch]$ResetTotal, [switch]$AutoStart)

$ErrorActionPreference = "Continue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } elseif ($MyInvocation.MyCommand.Path) { Split-Path -Parent $MyInvocation.MyCommand.Path } else { $HOME }
if ((Get-Location).Path -match '\\\\Windows\\\\System32$') {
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
  foreach ($root in @("$env:LOCALAPPDATA\\Programs\\Python", "$env:ProgramFiles\\Python")) {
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
    "$env:ProgramFiles\\cloudflared",
    "$env:ProgramFiles\\nodejs",
    "$env:LOCALAPPDATA\\Programs\\cloudflared",
    "$env:LOCALAPPDATA\\Microsoft\\WinGet\\Links"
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
  $tsxBin = Join-Path $NmDir ".bin\\tsx.cmd"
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
  foreach ($base in @("$env:LOCALAPPDATA\\Programs\\Python", "$env:ProgramFiles\\Python", "$env:ProgramFiles")) {
    if ($base -and (Test-Path $base)) {
      Get-ChildItem -Path $base -Directory -Filter "Python3*" -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object {
        $cand = Join-Path $_.FullName "python.exe"
        if (Test-Path $cand) { $candidates += $cand }
      }
    }
  }
  foreach ($cmdName in @("python", "py")) {
    $cmdInfo = Get-Command $cmdName -ErrorAction SilentlyContinue
    if ($cmdInfo -and $cmdInfo.Source -and ($cmdInfo.Source -notlike '*\\WindowsApps\\*')) {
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
          if ($resolved -and (Test-Path $resolved) -and ($resolved -notlike '*\\WindowsApps\\*')) {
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
    if ($s -match 'PYVER=(\\d+\\.\\d+\\.\\d+)') { $pyVer = $Matches[1] }
    if ($s -match 'LIBDIR=([^\\r\\n]+)') { $libDir = $Matches[1].Trim() }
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
      if ($body -and ($body -match 'PIPE\\s*=') -and ($body -match 'STDOUT\\s*=') -and ($body -match 'class Popen')) {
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
foreach ($checkDir in @("$env:SystemRoot\\System32", $HOME)) {
  foreach ($shadowName in @("uvicorn.py", "fastapi.py", "websockets.py", "pydantic.py", "requests.py", "bs4.py", "selenium.py", "shutil.py", "copy.py", "click.py", "h11.py", "sitecustomize.py", "usercustomize.py")) {
    $shadowPath = Join-Path $checkDir $shadowName
    if (Test-Path $shadowPath) {
      Write-Host "   [AVISO] Arquivo Python potencialmente conflitante encontrado em: $shadowPath" -ForegroundColor DarkYellow
    }
  }
}

$VenvDir = Join-Path $HOME "a30_venv"
$VenvPy = Join-Path $VenvDir "Scripts\\python.exe"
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
  $hasTsx = Test-Path (Join-Path $AppDir "node_modules\\.bin\\tsx.cmd")
  $hasExp = Test-Path (Join-Path $AppDir "node_modules\\express")
  if (-not $hasTsx -or -not $hasExp) {
    Write-Host "   [INST] Executando npm install..." -ForegroundColor Cyan
    & npm.cmd install --legacy-peer-deps --no-audit --no-fund
  }
  if (-not (Test-Path (Join-Path $AppDir "dist\\index.html"))) {
    Write-Host "   [BUILD] Compilando dist/ do painel..." -ForegroundColor Cyan
    & npm.cmd run build
  }
  Pop-Location
  if ((Test-Path (Join-Path $AppDir "node_modules\\.bin\\tsx.cmd")) -and (Test-Path (Join-Path $AppDir "node_modules\\express"))) {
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
`;

export const OS_CLEANUP_WINDOWS_BAT = `@echo off
chcp 65001 >nul 2>&1
title A30 Command - Faxina e Instalacao Completa (Windows)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0limpar_e_instalar_windows.ps1" %*
if %errorlevel%==0 (
  echo.
  echo Iniciando A30 Command automaticamente...
  call "%~dp0subir_tudo_a30.bat"
) else (
  echo.
  echo [AVISO] A instalacao terminou com alertas. Pressione qualquer tecla...
  pause
)
`;

export const OS_CLEANUP_LINUX_SH = `#!/usr/bin/env bash
# ==============================================================================
# A30 Command - Kit Faxina & Instalacao Completa (Linux)
# ==============================================================================
set -u

SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || pwd)"
export PATH="$HOME/.local/bin:\${PATH}"

RESET_TOTAL=0
for arg in "$@"; do
  case "$arg" in
    --reset-total) RESET_TOTAL=1 ;;
  esac
done

echo "======================================================="
echo " A30 Command - Limpeza e Instalacao Completa (Linux)"
echo "======================================================="

# 1. Encerrar processos antigos e liberar portas
echo " [1/6] Encerrando processos antigos e liberando portas 8000 e 4173..."
for pat in "cloudflared" "servidor_a30" "start_a30\\.sh" "subir_tudo_a30\\.sh" "iniciar_a30\\.py" "tsx.*server\\.ts" "node.*server\\.ts" "a30-command-app" "uvicorn" "vite"; do
  pkill -TERM -f "$pat" 2>/dev/null || true
done
sleep 1
for pat in "cloudflared" "servidor_a30" "start_a30\\.sh" "subir_tudo_a30\\.sh" "iniciar_a30\\.py" "tsx.*server\\.ts" "node.*server\\.ts" "a30-command-app" "uvicorn" "vite"; do
  pkill -KILL -f "$pat" 2>/dev/null || true
done
command -v fuser >/dev/null 2>&1 && { fuser -k 8000/tcp >/dev/null 2>&1 || true; fuser -k 4173/tcp >/dev/null 2>&1 || true; }

# 2. Limpar residuos malformados (preservando ~/.a30_env e ~/agente_a30)
echo " [2/6] Limpando travas, logs e residuos..."
rm -f "$HOME/.a30_stack.pid" "$HOME/.a30_supervisor.pid" "$HOME/.a30_webapp.pid" \\
      "$HOME/.a30_app_supervisor.pid" "$HOME/.a30_app_port" "$HOME/.a30_app_dir" \\
      "$HOME/.a30_deploy_pkg.zip" "$HOME/a30_server.log" "$HOME/a30_app.log" \\
      "$HOME/a30_tunnel_api.log" "$HOME/a30_tunnel_app.log" "$HOME/a30_webapp.log" 2>/dev/null || true
rm -rf "$HOME/.a30_deploy_parts" 2>/dev/null || true

if [ "$RESET_TOTAL" = "1" ]; then
  rm -rf "$HOME/agente_a30" "$HOME/a30_venv" "$HOME/.cache/pip" 2>/dev/null || true
fi

APP_DIR="$HOME/a30-command-app"
if [ -f "$SCRIPT_DIR/a30-command-app/package.json" ]; then
  APP_DIR="$SCRIPT_DIR/a30-command-app"
fi
if [ -d "$APP_DIR/node_modules" ]; then
  if [ ! -x "$APP_DIR/node_modules/.bin/tsx" ] || [ ! -d "$APP_DIR/node_modules/express" ]; then
    echo " [FIX]  node_modules quebrado em $APP_DIR; removendo..."
    rm -rf "$APP_DIR/node_modules" 2>/dev/null || true
  fi
fi

chmod +x "$SCRIPT_DIR/start_a30.sh" "$SCRIPT_DIR/subir_tudo_a30.sh" "$SCRIPT_DIR/iniciar_a30.py" "$SCRIPT_DIR/limpar_e_instalar_linux.sh" "$HOME/start_a30.sh" "$HOME/subir_tudo_a30.sh" "$HOME/iniciar_a30.py" "$HOME/limpar_e_instalar_linux.sh" 2>/dev/null || true

# 3. Instalar dependencias do sistema Linux
echo " [3/6] Instalando Python 3, Node.js, curl, unzip, git e cloudflared..."
SUDO=""
if [ "$(id -u 2>/dev/null || echo 1000)" != "0" ] && command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
fi

if command -v apt-get >/dev/null 2>&1; then
  $SUDO apt-get update -y >/dev/null 2>&1 || true
  $SUDO apt-get install -y python3 python3-pip python3-venv curl unzip git nodejs npm >/dev/null 2>&1 || true
elif command -v dnf >/dev/null 2>&1; then
  $SUDO dnf install -y python3 python3-pip curl unzip git nodejs npm >/dev/null 2>&1 || true
elif command -v pacman >/dev/null 2>&1; then
  $SUDO pacman -Sy --noconfirm python python-pip curl unzip git nodejs npm >/dev/null 2>&1 || true
elif command -v zypper >/dev/null 2>&1; then
  $SUDO zypper --non-interactive install python3 python3-pip curl unzip git nodejs npm >/dev/null 2>&1 || true
fi

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "   [INST] Baixando binario oficial cloudflared para Linux..."
  ARCH="$(uname -m)"
  CF_ARCH="amd64"
  case "$ARCH" in
    aarch64|arm64) CF_ARCH="arm64" ;;
    armv7l|armhf) CF_ARCH="arm" ;;
  esac
  mkdir -p "$HOME/.local/bin"
  curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-\${CF_ARCH}" -o "$HOME/.local/bin/cloudflared" \\
    && chmod +x "$HOME/.local/bin/cloudflared" || true
  if [ -n "$SUDO" ] && [ -x "$HOME/.local/bin/cloudflared" ]; then
    $SUDO cp "$HOME/.local/bin/cloudflared" /usr/local/bin/cloudflared 2>/dev/null || true
  fi
fi

# 4. Ambiente Python isolado ~/a30_venv (evita erro PEP 668 no Ubuntu/Debian modernos)
echo " [4/6] Preparando ambiente Python ~/a30_venv e validando pacotes..."
VENV_DIR="$HOME/a30_venv"
if [ -d "$VENV_DIR" ] && [ ! -x "$VENV_DIR/bin/python3" ]; then
  rm -rf "$VENV_DIR" 2>/dev/null || true
fi
if [ ! -x "$VENV_DIR/bin/python3" ]; then
  python3 -m venv "$VENV_DIR" 2>/dev/null || true
fi
PY_BIN="$VENV_DIR/bin/python3"
[ ! -x "$PY_BIN" ] && PY_BIN="$(command -v python3)"

instalar_py() {
  local mod="$1"
  local pkg="$2"
  local opcional="\${3:-0}"
  if "$PY_BIN" -c "import $mod" >/dev/null 2>&1; then
    echo "   [OK]   $pkg"
    return 0
  fi
  echo "   [INST] $pkg..."
  "$PY_BIN" -m pip install --no-cache-dir --quiet "$pkg" >/dev/null 2>&1 \\
    || "$PY_BIN" -m pip install --break-system-packages --no-cache-dir --quiet "$pkg" >/dev/null 2>&1 \\
    || "$PY_BIN" -m pip install --no-cache-dir "$pkg" || true
  if "$PY_BIN" -c "import $mod" >/dev/null 2>&1; then
    echo "   [OK]   $pkg validado!"
    return 0
  fi
  [ "$opcional" = "1" ] && return 0
  echo "   [ERRO] Falha ao importar $mod!"
  return 1
}

FALHA_PY=0
instalar_py fastapi fastapi 0 || FALHA_PY=1
instalar_py uvicorn uvicorn 0 || FALHA_PY=1
instalar_py websockets websockets 0 || FALHA_PY=1
instalar_py pydantic pydantic 0 || FALHA_PY=1
instalar_py requests requests 0 || FALHA_PY=1
instalar_py bs4 beautifulsoup4 0 || FALHA_PY=1
instalar_py selenium selenium 0 || FALHA_PY=1
instalar_py PIL pillow 1

# 5. Preparar App Web local
echo " [5/6] Preparando App Web local em $APP_DIR..."
if [ -f "$APP_DIR/package.json" ] && node -v >/dev/null 2>&1 && npm --version >/dev/null 2>&1; then
  if [ ! -d "$APP_DIR/node_modules" ] || [ ! -x "$APP_DIR/node_modules/.bin/tsx" ] || [ ! -d "$APP_DIR/node_modules/express" ]; then
    npm --prefix "$APP_DIR" install --legacy-peer-deps --no-audit --no-fund || true
  fi
  if [ ! -f "$APP_DIR/dist/index.html" ]; then
    NODE_OPTIONS="--max-old-space-size=512" npm --prefix "$APP_DIR" run build || true
  fi
  if [ -x "$APP_DIR/node_modules/.bin/tsx" ] && [ -d "$APP_DIR/node_modules/express" ]; then
    echo "   [OK]   a30-command-app pronto!"
  else
    echo "   [AVISO] Dependencias Node incompletas em $APP_DIR; apenas API (:8000) ficara disponivel."
  fi
else
  echo "   [AVISO] Node.js ou package.json indisponivel; apenas API (:8000) ficara disponivel."
fi

# 6. Validacao final
echo " [6/6] Validacao final..."
LAUNCHER_PY="$HOME/iniciar_a30.py"
[ -f "$SCRIPT_DIR/iniciar_a30.py" ] && LAUNCHER_PY="$SCRIPT_DIR/iniciar_a30.py"
if [ "$FALHA_PY" -eq 0 ] && command -v cloudflared >/dev/null 2>&1; then
  echo "======================================================="
  echo " [SUCESSO] Kit Linux pronto! Execute:"
  echo "   python3 \\"$LAUNCHER_PY\\""
  echo "======================================================="
  exit 0
fi
echo "======================================================="
echo " [ATENCAO] Verifique os avisos acima antes de subir."
echo "======================================================="
exit 1
`;

export const OS_CLEANUP_MACOS_SH = `#!/usr/bin/env bash
# ==============================================================================
# A30 Command - Kit Faxina & Instalacao Completa (macOS)
# ==============================================================================
set -u

SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || pwd)"
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:\${PATH}"

RESET_TOTAL=0
for arg in "$@"; do
  case "$arg" in
    --reset-total) RESET_TOTAL=1 ;;
  esac
done

echo "======================================================="
echo " A30 Command - Limpeza e Instalacao Completa (macOS)"
echo "======================================================="

# 1. Encerrar processos antigos
echo " [1/6] Encerrando processos antigos e liberando portas 8000 e 4173..."
for pat in "cloudflared" "servidor_a30" "start_a30\\.sh" "subir_tudo_a30\\.sh" "iniciar_a30\\.py" "tsx.*server\\.ts" "node.*server\\.ts" "a30-command-app" "uvicorn" "vite"; do
  pkill -TERM -f "$pat" 2>/dev/null || true
done
sleep 1
for pat in "cloudflared" "servidor_a30" "start_a30\\.sh" "subir_tudo_a30\\.sh" "iniciar_a30\\.py" "tsx.*server\\.ts" "node.*server\\.ts" "a30-command-app" "uvicorn" "vite"; do
  pkill -KILL -f "$pat" 2>/dev/null || true
done
if command -v lsof >/dev/null 2>&1; then
  for prt in 8000 4173; do
    for p in $(lsof -ti :"$prt" 2>/dev/null || true); do
      kill -9 "$p" 2>/dev/null || true
    done
  done
fi

# 2. Limpar residuos
echo " [2/6] Limpando travas, logs e residuos..."
rm -f "$HOME/.a30_stack.pid" "$HOME/.a30_supervisor.pid" "$HOME/.a30_webapp.pid" \\
      "$HOME/.a30_app_supervisor.pid" "$HOME/.a30_app_port" "$HOME/.a30_app_dir" \\
      "$HOME/.a30_deploy_pkg.zip" "$HOME/a30_server.log" "$HOME/a30_app.log" \\
      "$HOME/a30_tunnel_api.log" "$HOME/a30_tunnel_app.log" "$HOME/a30_webapp.log" 2>/dev/null || true
rm -rf "$HOME/.a30_deploy_parts" 2>/dev/null || true

if [ "$RESET_TOTAL" = "1" ]; then
  rm -rf "$HOME/agente_a30" "$HOME/a30_venv" "$HOME/.cache/pip" 2>/dev/null || true
fi

APP_DIR="$HOME/a30-command-app"
if [ -f "$SCRIPT_DIR/a30-command-app/package.json" ]; then
  APP_DIR="$SCRIPT_DIR/a30-command-app"
fi
if [ -d "$APP_DIR/node_modules" ]; then
  if [ ! -x "$APP_DIR/node_modules/.bin/tsx" ] || [ ! -d "$APP_DIR/node_modules/express" ]; then
    rm -rf "$APP_DIR/node_modules" 2>/dev/null || true
  fi
fi

chmod +x "$SCRIPT_DIR/start_a30.sh" "$SCRIPT_DIR/subir_tudo_a30.sh" "$SCRIPT_DIR/iniciar_a30.py" "$SCRIPT_DIR/limpar_e_instalar_macos.sh" "$HOME/start_a30.sh" "$HOME/subir_tudo_a30.sh" "$HOME/iniciar_a30.py" "$HOME/limpar_e_instalar_macos.sh" 2>/dev/null || true

# 3. Instalar via Homebrew
echo " [3/6] Verificando ferramentas macOS (brew: python, node, cloudflared)..."
if command -v brew >/dev/null 2>&1; then
  for pkg in python node cloudflared; do
    if ! command -v "$pkg" >/dev/null 2>&1; then
      echo "   [INST] brew install $pkg..."
      brew install "$pkg" || true
    else
      echo "   [OK]   $pkg"
    fi
  done
else
  echo "   [AVISO] Homebrew nao encontrado. Instale em https://brew.sh caso falte python/node/cloudflared."
fi

# 4. Ambiente Python ~/a30_venv
echo " [4/6] Preparando ambiente Python ~/a30_venv e validando modulos..."
VENV_DIR="$HOME/a30_venv"
if [ -d "$VENV_DIR" ] && [ ! -x "$VENV_DIR/bin/python3" ]; then
  rm -rf "$VENV_DIR" 2>/dev/null || true
fi
if [ ! -x "$VENV_DIR/bin/python3" ]; then
  python3 -m venv "$VENV_DIR" 2>/dev/null || true
fi
PY_BIN="$VENV_DIR/bin/python3"
[ ! -x "$PY_BIN" ] && PY_BIN="$(command -v python3)"

instalar_py() {
  local mod="$1"
  local pkg="$2"
  local opcional="\${3:-0}"
  if "$PY_BIN" -c "import $mod" >/dev/null 2>&1; then
    echo "   [OK]   $pkg"
    return 0
  fi
  echo "   [INST] $pkg..."
  "$PY_BIN" -m pip install --no-cache-dir --quiet "$pkg" >/dev/null 2>&1 \\
    || "$PY_BIN" -m pip install --break-system-packages --no-cache-dir --quiet "$pkg" >/dev/null 2>&1 \\
    || "$PY_BIN" -m pip install --no-cache-dir "$pkg" || true
  if "$PY_BIN" -c "import $mod" >/dev/null 2>&1; then
    echo "   [OK]   $pkg validado!"
    return 0
  fi
  [ "$opcional" = "1" ] && return 0
  echo "   [ERRO] Falha ao importar $mod!"
  return 1
}

FALHA_PY=0
instalar_py fastapi fastapi 0 || FALHA_PY=1
instalar_py uvicorn uvicorn 0 || FALHA_PY=1
instalar_py websockets websockets 0 || FALHA_PY=1
instalar_py pydantic pydantic 0 || FALHA_PY=1
instalar_py requests requests 0 || FALHA_PY=1
instalar_py bs4 beautifulsoup4 0 || FALHA_PY=1
instalar_py selenium selenium 0 || FALHA_PY=1
instalar_py PIL pillow 1

# 5. Preparar App Web local
echo " [5/6] Preparando App Web local em $APP_DIR..."
if [ -f "$APP_DIR/package.json" ] && node -v >/dev/null 2>&1 && npm --version >/dev/null 2>&1; then
  if [ ! -d "$APP_DIR/node_modules" ] || [ ! -x "$APP_DIR/node_modules/.bin/tsx" ] || [ ! -d "$APP_DIR/node_modules/express" ]; then
    npm --prefix "$APP_DIR" install --legacy-peer-deps --no-audit --no-fund || true
  fi
  if [ ! -f "$APP_DIR/dist/index.html" ]; then
    NODE_OPTIONS="--max-old-space-size=512" npm --prefix "$APP_DIR" run build || true
  fi
  if [ -x "$APP_DIR/node_modules/.bin/tsx" ] && [ -d "$APP_DIR/node_modules/express" ]; then
    echo "   [OK]   a30-command-app pronto!"
  else
    echo "   [AVISO] Dependencias Node incompletas em $APP_DIR; apenas API (:8000) ficara disponivel."
  fi
else
  echo "   [AVISO] Node.js ou package.json indisponivel; apenas API (:8000) ficara disponivel."
fi

# 6. Validacao final
echo " [6/6] Validacao final..."
LAUNCHER_PY="$HOME/iniciar_a30.py"
[ -f "$SCRIPT_DIR/iniciar_a30.py" ] && LAUNCHER_PY="$SCRIPT_DIR/iniciar_a30.py"
if [ "$FALHA_PY" -eq 0 ] && command -v cloudflared >/dev/null 2>&1; then
  echo "======================================================="
  echo " [SUCESSO] Kit macOS pronto! Execute:"
  echo "   python3 \\"$LAUNCHER_PY\\""
  echo "======================================================="
  exit 0
fi
echo "======================================================="
echo " [ATENCAO] Verifique os avisos acima antes de subir."
echo "======================================================="
exit 1
`;

export interface OsKitInfo {
  id: OsKitId;
  label: string;
  zipFilename: string;
  routePath: string;
  extractCmd: string;
  runCmd: string;
  notes: string;
}

export const OS_KIT_CATALOG: OsKitInfo[] = [
  {
    id: 'termux',
    label: 'Android / Termux',
    zipFilename: 'a30-termux.zip',
    routePath: '/api/download/a30-termux.zip',
    extractCmd:
      'Z="$(find ~/storage/downloads ~/storage/shared/Download /sdcard/Download /sdcard/Downloads ~/Downloads -maxdepth 2 -iname \'a30-termux*.zip\' -exec ls -t {} + 2>/dev/null | head -n1)"; [ -z "$Z" ] && Z="$(find ~ /sdcard -maxdepth 3 -iname \'a30-termux*.zip\' -exec ls -t {} + 2>/dev/null | head -n1)"; if [ -n "$Z" ]; then echo "Extraindo: $Z"; unzip -o "$Z" -d ~; else echo "[ERRO] a30-termux.zip nao encontrado"; fi',
    runCmd: 'bash ~/limpar_e_instalar_termux.sh && bash ~/subir_tudo_a30.sh',
    notes: 'Auto-localiza o ZIP mesmo em pastas personalizadas, instala python/node/libicu/cloudflared + app em ~/a30-command-app e sobe os 2 túneis.',
  },
  {
    id: 'windows',
    label: 'Windows (PC / Notebook)',
    zipFilename: 'a30-windows.zip',
    routePath: '/api/download/a30-windows.zip',
    extractCmd:
      '$dirs = @(); try { $dirs += [Environment]::ExpandEnvironmentVariables((Get-ItemProperty \'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders\' -EA 0).\'{374DE290-123F-4565-9164-39C4925E467B}\') } catch {}; $dirs += "$env:USERPROFILE\\Downloads","$env:USERPROFILE\\Desktop"; foreach ($p in (Get-ChildItem "$env:LOCALAPPDATA\\Google\\Chrome\\User Data\\*\\Preferences","$env:LOCALAPPDATA\\Microsoft\\Edge\\User Data\\*\\Preferences","$env:LOCALAPPDATA\\BraveSoftware\\Brave-Browser\\User Data\\*\\Preferences" -EA 0)) { try { $j = Get-Content $p.FullName -Raw | ConvertFrom-Json; if ($j.download.default_directory) { $dirs += $j.download.default_directory } } catch {} }; $z = $dirs | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique | ForEach-Object { Get-ChildItem -LiteralPath $_ -Filter \'a30-windows*.zip\' -File -EA 0 } | Sort-Object LastWriteTime -Descending | Select-Object -First 1; if (-not $z) { $z = Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Root -match \'^[A-Z]:\\\\$\' } | ForEach-Object { Get-ChildItem -Path $_.Root -Filter \'a30-windows*.zip\' -File -Depth 2 -EA 0 } | Sort-Object LastWriteTime -Descending | Select-Object -First 1 }; if ($z) { Write-Host "Extraindo: $($z.FullName)"; Expand-Archive -LiteralPath $z.FullName -DestinationPath $HOME -Force } else { Write-Host "[ERRO] a30-windows.zip nao encontrado em Downloads, Chrome/Edge/Brave ou discos locais." -ForegroundColor Red }',
    runCmd:
      'powershell -ExecutionPolicy Bypass -File "$HOME\\limpar_e_instalar_windows.ps1" -AutoStart',
    notes: 'Auto-descobre o ZIP em Downloads, Chrome/Edge/Brave (ex.: E:\\google) ou unidades locais, instala deps e funciona mesmo se extrair manualmente em outra pasta.',
  },
  {
    id: 'linux',
    label: 'Linux (Ubuntu / Debian / Arch)',
    zipFilename: 'a30-linux.zip',
    routePath: '/api/download/a30-linux.zip',
    extractCmd:
      'DL="$(command -v xdg-user-dir >/dev/null 2>&1 && xdg-user-dir DOWNLOAD || true)"; Z="$(find "${DL:-$HOME/Downloads}" ~/Downloads ~/Desktop -maxdepth 2 -iname \'a30-linux*.zip\' -exec ls -t {} + 2>/dev/null | head -n1)"; [ -z "$Z" ] && Z="$(find ~ -maxdepth 3 -iname \'a30-linux*.zip\' -exec ls -t {} + 2>/dev/null | head -n1)"; if [ -n "$Z" ]; then echo "Extraindo: $Z"; unzip -o "$Z" -d ~; else echo "[ERRO] a30-linux.zip nao encontrado"; fi',
    runCmd: 'bash ~/limpar_e_instalar_linux.sh && python3 ~/iniciar_a30.py',
    notes: 'Auto-localiza o ZIP via xdg-user-dir/Downloads, cria venv ~/a30_venv, instala cloudflared + Node + app e sobe os 2 túneis.',
  },
  {
    id: 'macos',
    label: 'macOS (Apple Silicon / Intel)',
    zipFilename: 'a30-macos.zip',
    routePath: '/api/download/a30-macos.zip',
    extractCmd:
      'Z="$(find ~/Downloads ~/Desktop -maxdepth 2 -iname \'a30-macos*.zip\' -exec ls -t {} + 2>/dev/null | head -n1)"; [ -z "$Z" ] && Z="$(find ~ -maxdepth 3 -iname \'a30-macos*.zip\' -exec ls -t {} + 2>/dev/null | head -n1)"; if [ -n "$Z" ]; then echo "Extraindo: $Z"; unzip -o "$Z" -d ~; else echo "[ERRO] a30-macos.zip nao encontrado"; fi',
    runCmd: 'bash ~/limpar_e_instalar_macos.sh && python3 ~/iniciar_a30.py',
    notes: 'Auto-localiza o ZIP em Downloads/Desktop/~, instala deps via Homebrew + ~/a30_venv e ativa caffeinate anti-sleep nos 2 túneis.',
  },
];
