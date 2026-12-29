#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
A30 Command - Orquestrador Hibrido Universal v29.0 (iniciar_a30.py)
Funciona igualmente no Windows (PC/Notebook), Linux, macOS e Android/Termux!
- Sobe 2 tuneis por padrao (API :8000 + App Web local :4173 quando a30-command-app existir)
- Envia automaticamente os dois links trycloudflare.com para o seu Telegram (~/.a30_env)
- Aplica protecao contra hibernacao/Signal 9 especifica para cada SO
"""
import argparse
import ctypes
import glob
import os
import pathlib
import platform
import re
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request

IS_WINDOWS = os.name == "nt"
IS_MACOS = platform.system().lower() == "darwin"
HOME = pathlib.Path.home()
ENV_FILE = HOME / ".a30_env"
TERMUX_BIN = "/data/data/com.termux/files/usr/bin"
IS_TERMUX = bool(os.environ.get("TERMUX_VERSION") or os.path.isdir("/data/data/com.termux/files/usr"))

STOP_EVENT = threading.Event()
MANAGED_PROCS = []
PROCS_LOCK = threading.Lock()


def _banner() -> str:
    so = "Windows" if IS_WINDOWS else ("macOS" if IS_MACOS else ("Android/Termux" if IS_TERMUX else "Linux"))
    return f"A30 Command Hybrid Launcher v29.0 ({so} | {platform.node() or 'host'})"


def _carregar_env() -> dict:
    loaded = {}
    if ENV_FILE.is_file():
        for ln in ENV_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
            m = re.match(r'^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?)\s*$', ln)
            if m:
                k = m.group(1)
                v = m.group(2).strip().strip('"').strip("'")
                loaded[k] = v
                if not os.environ.get(k):
                    os.environ[k] = v
    return loaded


def _salvar_telegram_env(tok: str, cid: str) -> None:
    lines = []
    if ENV_FILE.is_file():
        for ln in ENV_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
            if re.match(r'^\s*(?:export\s+)?(A30_TELEGRAM_TOKEN|A30_CHAT_ID)=', ln):
                continue
            if ln.strip():
                lines.append(ln)
    if tok:
        lines.append(f'A30_TELEGRAM_TOKEN="{tok}"')
    if cid:
        lines.append(f'A30_CHAT_ID="{cid}"')
    ENV_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")
    if not IS_WINDOWS:
        try:
            os.chmod(ENV_FILE, 0o600)
        except Exception:
            pass


def _garantir_telegram_interativo() -> tuple:
    tok = (os.environ.get("A30_TELEGRAM_TOKEN") or "").strip()
    cid = (os.environ.get("A30_CHAT_ID") or "").strip()
    if (not tok or not cid) and sys.stdin and sys.stdin.isatty():
        print(" [SETUP] Configure uma unica vez o Telegram para receber os 2 tuneis (salvo em ~/.a30_env):")
        if not tok:
            try:
                tok = input("         A30_TELEGRAM_TOKEN (Enter para pular): ").strip()
            except EOFError:
                tok = ""
        if tok and not cid:
            try:
                cid = input("         A30_CHAT_ID: ").strip()
            except EOFError:
                cid = ""
        if tok and cid:
            os.environ["A30_TELEGRAM_TOKEN"] = tok
            os.environ["A30_CHAT_ID"] = cid
            _salvar_telegram_env(tok, cid)
            print(f" [OK]    Credenciais salvas em {ENV_FILE}")
    return tok, cid


def _extra_paths() -> list:
    paths = [p for p in os.environ.get("PATH", "").split(os.pathsep) if p]
    extra = []
    if IS_WINDOWS:
        pf = os.environ.get("ProgramFiles", r"C:\Program Files")
        pf86 = os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")
        lad = os.environ.get("LocalAppData", str(HOME / "AppData" / "Local"))
        extra = [
            os.path.join(pf, "cloudflared"),
            os.path.join(pf86, "cloudflared"),
            os.path.join(lad, "Programs", "cloudflared"),
            os.path.join(lad, "Microsoft", "WinGet", "Links"),
            str(HOME / "scoop" / "shims"),
            os.path.join(pf, "nodejs"),
            os.path.dirname(sys.executable),
        ]
    else:
        extra = [TERMUX_BIN, str(HOME / ".local" / "bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
    merged = []
    for item in extra + paths:
        if item and item not in merged and os.path.isdir(item):
            merged.append(item)
    return merged


def _find_bin(names: list) -> str:
    sp = os.pathsep.join(_extra_paths())
    for n in names:
        hit = shutil.which(n, path=sp)
        if hit:
            return hit
    if IS_WINDOWS:
        lad = os.environ.get("LocalAppData", str(HOME / "AppData" / "Local"))
        for pat in [
            os.path.join(lad, "Microsoft", "WinGet", "Packages", "**", "cloudflared.exe"),
            r"C:\Program Files\**\cloudflared.exe",
            r"C:\Program Files (x86)\**\cloudflared.exe",
        ]:
            if "cloudflared" in names[0]:
                found = glob.glob(pat, recursive=True)
                if found:
                    return found[0]
    return ""


def _py_exec_funciona(py_path: str, probe: str = "import sys, subprocess; assert hasattr(subprocess, 'PIPE')") -> bool:
    if not py_path or not os.path.isfile(py_path):
        return False
    try:
        r = subprocess.run([py_path, "-c", probe], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=6, check=False)
        return r.returncode == 0
    except Exception:
        return False


def _resolver_python_exec() -> str:
    venv_dir = HOME / "a30_venv"
    venv_py = venv_dir / ("Scripts" if IS_WINDOWS else "bin") / ("python.exe" if IS_WINDOWS else "python3")
    if venv_dir.is_dir():
        if venv_py.is_file() and _py_exec_funciona(str(venv_py)):
            core_probe = "import fastapi, uvicorn, pydantic, requests"
            if _py_exec_funciona(str(venv_py), core_probe) or not _py_exec_funciona(sys.executable, core_probe):
                return str(venv_py)
            print(f" [FIX]   Python atual ({sys.executable}) ja possui as dependencias; ignorando venv incompleto em {venv_dir}.")
            return sys.executable
        print(f" [FIX]   Venv quebrado/obsoleto detectado em {venv_dir}; removendo e usando {sys.executable}...")
        shutil.rmtree(venv_dir, ignore_errors=True)
    return sys.executable


def _verificar_dependencias_python() -> None:
    py_exec = _resolver_python_exec()
    required = [
        ("fastapi", "fastapi"),
        ("uvicorn", "uvicorn"),
        ("websockets", "websockets"),
        ("pydantic", "pydantic"),
        ("requests", "requests"),
        ("bs4", "beautifulsoup4"),
        ("selenium", "selenium"),
    ]
    missing = []
    for mod, pkg in required:
        r = subprocess.run([py_exec, "-c", f"import {mod}"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
        if r.returncode != 0:
            missing.append((mod, pkg))
    if not missing:
        return
    print(f" [SETUP] Instalando dependencias Python em {py_exec}...")
    for mod, pkg in missing:
        rc = subprocess.run([py_exec, "-m", "pip", "install", "--no-cache-dir", "--quiet", pkg], check=False).returncode
        if rc != 0:
            rc = subprocess.run([py_exec, "-m", "pip", "install", "--break-system-packages", "--no-cache-dir", "--quiet", pkg], check=False).returncode
        if mod == "websockets" and rc != 0 and IS_TERMUX and shutil.which("pkg"):
            subprocess.run(["pkg", "install", "-y", "python-websockets"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)


def _aplicar_protecao_so() -> None:
    if IS_WINDOWS:
        try:
            ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)  # type: ignore[attr-defined]
            print(" [OK]    Windows Anti-Hibernacao ativado (SetThreadExecutionState)")
        except Exception:
            pass
    elif IS_MACOS and shutil.which("caffeinate"):
        try:
            p = subprocess.Popen(["caffeinate", "-ims", "-w", str(os.getpid())], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            with PROCS_LOCK:
                MANAGED_PROCS.append(p)
            print(" [OK]    macOS Anti-Sleep (caffeinate) ativo")
        except Exception:
            pass
    elif IS_TERMUX:
        if shutil.which("termux-wake-lock"):
            subprocess.run(["termux-wake-lock"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
            (HOME / ".a30_wake_lock_active").write_text(str(int(time.time())), encoding="utf-8")
            print(" [OK]    termux-wake-lock ativo")
        if shutil.which("su"):
            try:
                chk = subprocess.run(["su", "-c", "id -u"], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=4, check=False)
                if chk.returncode == 0 and "".join(ch for ch in (chk.stdout or "") if ch.isdigit()) == "0":
                    su_cmd = (
                        "settings put global settings_enable_monitor_phantom_procs false 2>/dev/null || true; "
                        "device_config put activity_manager max_phantom_processes 2147483647 2>/dev/null || true; "
                        "dumpsys deviceidle whitelist +com.termux >/dev/null 2>&1 || true; "
                        "am set-standby-bucket com.termux active 2>/dev/null || true; "
                        "for tp in $(pidof com.termux 2>/dev/null); do echo -900 > /proc/$tp/oom_score_adj 2>/dev/null || true; done"
                    )
                    subprocess.run(["su", "-c", su_cmd], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10, check=False)
                    print(" [OK]    Blindagem Root anti-Signal 9 aplicada")
            except Exception:
                pass


def _encerrar_arvore(proc: subprocess.Popen) -> None:
    if proc is None:
        return
    try:
        if proc.poll() is not None:
            return
    except Exception:
        return
    if IS_WINDOWS:
        subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
    else:
        try:
            os.killpg(proc.pid, signal.SIGTERM)
        except Exception:
            try:
                proc.terminate()
            except Exception:
                pass
        try:
            proc.wait(timeout=3)
        except Exception:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass


def _registrar_proc(proc: subprocess.Popen) -> None:
    with PROCS_LOCK:
        MANAGED_PROCS.append(proc)


def _limpar_processos_antigos(port_api: int = 8000, port_app: int = 4173) -> None:
    my_pid = os.getpid()
    ppid = os.getppid()
    if IS_WINDOWS:
        ps_kill = (
            f"Get-CimInstance Win32_Process | Where-Object {{ "
            f"$_.ProcessId -ne {my_pid} -and $_.ProcessId -ne {ppid} -and ("
            f"$_.Name -eq 'cloudflared.exe' -or "
            f"($_.CommandLine -like '*servidor_a30*') -or "
            f"($_.CommandLine -like '*a30-command-app*') -or "
            f"($_.CommandLine -like '*server.ts*')"
            f") }} | ForEach-Object {{ Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }}; "
            f"Get-NetTCPConnection -LocalPort {port_api},{port_app} -State Listen -ErrorAction SilentlyContinue | "
            f"ForEach-Object {{ if ($_.OwningProcess -ne {my_pid}) {{ Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }} }}"
        )
        subprocess.run(["powershell", "-NoProfile", "-Command", ps_kill], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
    else:
        for pat in ("cloudflared", "servidor_a30", r"start_a30\.sh", r"tsx.*server\.ts", r"node.*server\.ts", "a30-command-app", "uvicorn", "vite", "_a30_app_supervisor"):
            r = subprocess.run(["pgrep", "-f", pat], capture_output=True, text=True, check=False)
            for ln in (r.stdout or "").splitlines():
                if ln.strip().isdigit():
                    pid = int(ln.strip())
                    if pid not in (my_pid, ppid, 1):
                        try:
                            os.kill(pid, signal.SIGTERM)
                        except Exception:
                            pass
        if shutil.which("fuser"):
            subprocess.run(["fuser", "-k", f"{port_api}/tcp"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
            subprocess.run(["fuser", "-k", f"{port_app}/tcp"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
        time.sleep(0.8)


def _spawn_kwargs() -> dict:
    if IS_WINDOWS:
        flags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200) | getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        return {"creationflags": flags}
    return {"start_new_session": True}


def _http_ok(url: str, timeout_sec: float = 2.0) -> bool:
    try:
        req = urllib.request.Request(url, method="GET")
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            return 200 <= resp.status < 400
    except Exception:
        return False


def _aguardar_http(url: str, max_wait: int = 45) -> bool:
    for _ in range(max_wait):
        if STOP_EVENT.is_set():
            return False
        if _http_ok(url):
            return True
        time.sleep(1)
    return False


def _ler_tail_log(log_path: pathlib.Path, linhas: int = 12) -> str:
    if not log_path.is_file():
        return ""
    try:
        parts = log_path.read_text(encoding="utf-8", errors="ignore").splitlines()
        return "\n".join(parts[-linhas:])
    except Exception:
        return ""


def _detectar_versao_app(app_dir: pathlib.Path) -> str:
    tpl = app_dir / "src" / "lib" / "hostScriptTemplate.ts"
    if not tpl.is_file():
        return ""
    try:
        m = re.search(r"HOST_SERVER_VERSION\s*=\s*([^\s;]+)", tpl.read_text(encoding="utf-8", errors="ignore"))
        return m.group(1).strip(chr(39) + chr(34)) if m else ""
    except Exception:
        return ""


def _preparar_vite_hosts(app_dir: pathlib.Path) -> None:
    cfg = app_dir / "vite.config.ts"
    if not cfg.is_file():
        return
    txt = cfg.read_text(encoding="utf-8", errors="ignore")
    if "trycloudflare.com" in txt:
        return
    bak = app_dir / "vite.config.ts.bak"
    if not bak.is_file():
        shutil.copy2(cfg, bak)
    if "allowedHosts:" in txt:
        txt = re.sub(r"allowedHosts\s*:\s*(\[[^\]]*\]|true|false)", "allowedHosts: ['.trycloudflare.com']", txt)
    elif re.search(r"\bserver\s*:\s*\{", txt):
        txt = re.sub(r"(\bserver\s*:\s*\{)", r"\1\n      allowedHosts: ['.trycloudflare.com'],", txt, count=1)
    cfg.write_text(txt, encoding="utf-8")


def _enviar_telegram(tok: str, cid: str, msg: str) -> bool:
    if not tok or not cid:
        return False
    try:
        data = urllib.parse.urlencode({"chat_id": cid, "text": msg}).encode("utf-8")
        req = urllib.request.Request(f"https://api.telegram.org/bot{tok}/sendMessage", data=data, method="POST")
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.status == 200
    except Exception as exc:
        print(f" [AVISO] Falha ao enviar Telegram: {exc}")
        return False


def _supervisionar_servidor(server_script: pathlib.Path, port_api: int) -> None:
    log_srv = HOME / "a30_server.log"
    log_srv.write_text("", encoding="utf-8")
    env = dict(os.environ)
    env["PYTHONUNBUFFERED"] = "1"
    env["A30_SUPERVISED"] = "1"
    env["A30_PORT"] = str(port_api)
    env["PATH"] = os.pathsep.join(_extra_paths())
    tent = 0
    while not STOP_EVENT.is_set():
        py_exec = _resolver_python_exec()
        tent += 1
        with open(log_srv, "ab") as lf:
            p = subprocess.Popen([py_exec, str(server_script)], cwd=str(HOME), env=env, stdin=subprocess.DEVNULL, stdout=lf, stderr=subprocess.STDOUT, **_spawn_kwargs())
            _registrar_proc(p)
            rc = p.wait()
        if STOP_EVENT.is_set():
            break
        if rc == 0:
            print(" [A30] Servidor Python encerrou normalmente (codigo 0).")
            STOP_EVENT.set()
            break
        esp = 2 if rc == 42 else (3 if tent < 5 else 8)
        print(f" [A30] Servidor Python reiniciando em {esp}s (codigo={rc})...")
        if tent == 1 or tent % 4 == 0:
            tail = _ler_tail_log(log_srv, 6)
            if tail:
                print(tail)
        STOP_EVENT.wait(esp)


def _node_funciona(node_bin: str, npm_bin: str, env: dict) -> bool:
    if not node_bin or not npm_bin:
        return False
    r1 = subprocess.run([node_bin, "-v"], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
    r2 = subprocess.run([npm_bin, "--version"], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
    return r1.returncode == 0 and r2.returncode == 0


def _supervisionar_app(app_dir: pathlib.Path, port_app: int, mode: str) -> None:
    log_app = HOME / "a30_app.log"
    log_app.write_text("", encoding="utf-8")
    (HOME / ".a30_app_port").write_text(str(port_app), encoding="utf-8")
    (HOME / ".a30_app_dir").write_text(str(app_dir), encoding="utf-8")
    npm_bin = _find_bin(["npm.cmd", "npm"] if IS_WINDOWS else ["npm"])
    npx_bin = _find_bin(["npx.cmd", "npx"] if IS_WINDOWS else ["npx"])
    node_bin = _find_bin(["node.exe", "node"] if IS_WINDOWS else ["node"])
    if not npm_bin or not node_bin:
        with open(log_app, "ab") as lf:
            lf.write(b" [AVISO] Node.js/npm nao encontrado; 2o tunel (Painel web) ignorado.\n")
        return
    env = dict(os.environ)
    env["PORT"] = str(port_app)
    env["APP_PORT"] = str(port_app)
    env["VITE_PORT"] = str(port_app)
    extra_p = _extra_paths()
    node_dir = os.path.dirname(node_bin)
    if node_dir and node_dir not in extra_p:
        extra_p.insert(0, node_dir)
    env["PATH"] = os.pathsep.join(extra_p)

    if not _node_funciona(node_bin, npm_bin, env):
        if IS_TERMUX and shutil.which("pkg"):
            with open(log_app, "ab") as lf:
                lf.write(b" [FIX] Node.js falhou ao iniciar; tentando reparar libicu + nodejs-lts no Termux...\n")
                subprocess.run(["pkg", "update", "-y"], env=env, stdout=lf, stderr=subprocess.STDOUT, check=False)
                subprocess.run(["pkg", "install", "-y", "libicu", "c-ares", "libuv", "libc++", "openssl", "libsqlite", "zlib", "nodejs-lts"], env=env, stdout=lf, stderr=subprocess.STDOUT, check=False)
                if not _node_funciona(node_bin, npm_bin, env):
                    subprocess.run(["pkg", "upgrade", "-y", "-o", "Dpkg::Options::=--force-confdef", "-o", "Dpkg::Options::=--force-confold"], env=env, stdout=lf, stderr=subprocess.STDOUT, check=False)
                    subprocess.run(["pkg", "install", "-y", "libicu", "nodejs-lts"], env=env, stdout=lf, stderr=subprocess.STDOUT, check=False)
        if not _node_funciona(node_bin, npm_bin, env):
            with open(log_app, "ab") as lf:
                lf.write(b" [ERRO] Node.js nao conseguiu executar (ex.: biblioteca compartilhada libicu ausente). Corrija com: pkg upgrade && pkg install libicu nodejs-lts\n")
            return

    tsx_local = app_dir / "node_modules" / ".bin" / ("tsx.cmd" if IS_WINDOWS else "tsx")
    express_dir = app_dir / "node_modules" / "express"
    if not tsx_local.is_file() or not express_dir.is_dir():
        with open(log_app, "ab") as lf:
            lf.write(b" [SETUP] Executando npm install...\n")
            subprocess.run([npm_bin, "install", "--legacy-peer-deps", "--no-audit", "--no-fund"], cwd=str(app_dir), env=env, stdout=lf, stderr=subprocess.STDOUT, check=False)
    _preparar_vite_hosts(app_dir)
    while not STOP_EVENT.is_set():
        dist_index = app_dir / "dist" / "index.html"
        if mode != "dev" and not dist_index.is_file():
            b_env = dict(env)
            b_env.setdefault("NODE_OPTIONS", "--max-old-space-size=512")
            with open(log_app, "ab") as lf:
                lf.write(b" [BUILD] Compilando dist/ de producao...\n")
                subprocess.run([npm_bin, "run", "build"], cwd=str(app_dir), env=b_env, stdout=lf, stderr=subprocess.STDOUT, check=False)
        run_env = dict(env)
        if mode != "dev" and dist_index.is_file():
            run_env["NODE_ENV"] = "production"
            run_env.setdefault("NODE_OPTIONS", "--max-old-space-size=384")
            if tsx_local.is_file():
                cmd_app = [str(tsx_local), str(app_dir / "server.ts")]
            elif npx_bin:
                cmd_app = [npx_bin, "--yes", "tsx", str(app_dir / "server.ts")]
            else:
                cmd_app = [npm_bin, "start"]
        else:
            run_env.setdefault("NODE_OPTIONS", "--max-old-space-size=512")
            cmd_app = [npm_bin, "run", "dev"]
        with open(log_app, "ab") as lf:
            p = subprocess.Popen(cmd_app, cwd=str(app_dir), env=run_env, stdin=subprocess.DEVNULL, stdout=lf, stderr=subprocess.STDOUT, **_spawn_kwargs())
            _registrar_proc(p)
            (HOME / ".a30_webapp.pid").write_text(str(p.pid), encoding="utf-8")
            p.wait()
        if STOP_EVENT.is_set():
            break
        if not _node_funciona(node_bin, npm_bin, env):
            with open(log_app, "ab") as lf:
                lf.write(b" [ERRO] Node.js falhou ao executar; interrompendo reinicio automatico do painel.\n")
            break
        STOP_EVENT.wait(2)


def _supervisionar_tunel(cf_bin: str, port: int, log_path: pathlib.Path) -> None:
    log_path.write_text("", encoding="utf-8")
    env = dict(os.environ)
    env["PATH"] = os.pathsep.join(_extra_paths())
    while not STOP_EVENT.is_set():
        with open(log_path, "ab") as lf:
            p = subprocess.Popen(
                [cf_bin, "tunnel", "--no-autoupdate", "--protocol", "http2", "--ha-connections", "1", "--url", f"http://127.0.0.1:{port}"],
                cwd=str(HOME), env=env, stdin=subprocess.DEVNULL, stdout=lf, stderr=subprocess.STDOUT, **_spawn_kwargs(),
            )
            _registrar_proc(p)
            p.wait()
        if STOP_EVENT.is_set():
            break
        STOP_EVENT.wait(3)


def _ler_url_tunel(log_path: pathlib.Path) -> str:
    if not log_path.is_file():
        return ""
    txt = log_path.read_text(encoding="utf-8", errors="ignore")
    for m in re.finditer(r"https://[-a-z0-9]+\.trycloudflare\.com", txt):
        u = m.group(0)
        if not re.match(r"^https://(api|www)\.trycloudflare\.com$", u):
            return u
    return ""


def main() -> int:
    parser = argparse.ArgumentParser(description="Orquestrador Hibrido Universal A30 v29.0")
    parser.add_argument("--1-tunel", "--api-only", dest="one_tunnel", action="store_true", help="Subir apenas 1 tunel (API :8000)")
    parser.add_argument("--2-tuneis", "--com-app", dest="two_tunnels", action="store_true", help="Subir 2 tuneis (API + App web local)")
    parser.add_argument("--dev", action="store_true", help="Rodar app web em modo dev")
    parser.add_argument("--prod", action="store_true", help="Rodar app web em modo producao (padrao)")
    parser.add_argument("--servidor", default="", help="Caminho do servidor_a30_v27.py")
    parser.add_argument("--app-dir", default="", help="Pasta do a30-command-app")
    parser.add_argument("--tailscale", action="store_true", help="Preferir Tailscale Serve privado (URL fixa)")
    parser.add_argument("--funnel", action="store_true", help="Usar Tailscale Funnel publico (URL HTTPS fixa)")
    parser.add_argument("--cloudflare", action="store_true", help="Forcar tunel cloudflared")
    args = parser.parse_args()

    print("=======================================================")
    print(" " + _banner())
    print("=======================================================")

    _carregar_env()
    tg_tok, tg_cid = _garantir_telegram_interativo()

    tunnels = 1 if args.one_tunnel else (2 if args.two_tunnels else int(os.environ.get("A30_TUNEIS") or "2"))
    app_mode = "dev" if args.dev else ("prod" if args.prod else (os.environ.get("A30_APP_MODE") or "prod"))
    port_api = int(os.environ.get("A30_PORT") or "8000")
    port_app = int(os.environ.get("A30_APP_PORT") or "4173")

    script_dir = pathlib.Path(__file__).resolve().parent
    srv_candidates = [
        pathlib.Path(args.servidor) if args.servidor else None,
        script_dir / "servidor_a30_v27.py",
        HOME / "servidor_a30_v27.py",
    ]
    server_script = next((p for p in srv_candidates if p and p.is_file()), None)
    if not server_script:
        print(f" [ERRO] servidor_a30_v27.py nao encontrado em {script_dir} nem em {HOME}.")
        return 1

    app_candidates = [
        pathlib.Path(args.app_dir) if args.app_dir else None,
        script_dir / "a30-command-app",
        HOME / "a30-command-app",
        script_dir,
    ]
    app_dir = next((p for p in app_candidates if p and (p / "package.json").is_file() and (p / "server.ts").is_file()), None)

    env_mode = (os.environ.get("A30_TUNNEL_MODE") or "cloudflare").strip().lower()
    if args.tailscale:
        tunnel_pref = "tailscale"
    elif args.funnel:
        tunnel_pref = "funnel"
    elif args.cloudflare:
        tunnel_pref = "cloudflare"
    else:
        tunnel_pref = env_mode if env_mode in ("tailscale", "funnel", "cloudflare") else "cloudflare"

    ts_mod = None
    ts_active = False
    ts_use_funnel = tunnel_pref == "funnel"
    if tunnel_pref in ("tailscale", "funnel"):
        try:
            if str(script_dir) not in sys.path:
                sys.path.insert(0, str(script_dir))
            import phone_link_tailscale as _ts_mod  # type: ignore

            ts_st = _ts_mod.tailscale_status()
            if ts_st.get("installed") and ts_st.get("connected"):
                ts_mod = _ts_mod
                ts_active = True
        except Exception:
            ts_active = False

    cf_bin = _find_bin(["cloudflared.exe", "cloudflared"] if IS_WINDOWS else ["cloudflared"])
    if not ts_active and not cf_bin:
        print(" [ERRO] cloudflared nao encontrado no PATH.")
        if IS_WINDOWS:
            print("        Instale Cloudflare: winget install Cloudflare.cloudflared")
        elif IS_MACOS:
            print("        Instale: brew install cloudflared")
        elif IS_TERMUX:
            print("        Instale no Termux: pkg install cloudflared")
        else:
            print("        Instale cloudflared.")
        return 1
    if ts_active:
        modo_lbl = "Tailscale Funnel (HTTPS publico fixo)" if ts_use_funnel else "Tailscale Serve (privado · URL fixa)"
        print(f" [OK]    Modo de rede selecionado: {modo_lbl}")
    else:
        print(" [OK]    Modo de rede padrao: cloudflared (tunel HTTPS publico)")

    _verificar_dependencias_python()
    _aplicar_protecao_so()
    _limpar_processos_antigos(port_api, port_app)

    def _handle_sig(_s, _f):
        print("\n[A30] Encerrando servidor, app e tuneis...")
        STOP_EVENT.set()
        with PROCS_LOCK:
            for p in list(MANAGED_PROCS):
                _encerrar_arvore(p)

    signal.signal(signal.SIGINT, _handle_sig)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, _handle_sig)

    print(f" [BOOT]  Iniciando API A30 na porta :{port_api}...")
    t_srv = threading.Thread(target=_supervisionar_servidor, args=(server_script, port_api), daemon=True)
    t_srv.start()

    api_ready = _aguardar_http(f"http://127.0.0.1:{port_api}/health", max_wait=45)
    log_tun_api = HOME / "a30_tunnel_api.log"
    if api_ready:
        print(f" [OK]    API local respondendo em http://127.0.0.1:{port_api}/health")
        if not ts_active and cf_bin:
            threading.Thread(target=_supervisionar_tunel, args=(cf_bin, port_api, log_tun_api), daemon=True).start()
    else:
        print(f" [ERRO]  API local na porta :{port_api} NAO respondeu em 45s!")
        tail_srv = _ler_tail_log(HOME / "a30_server.log", 12)
        if tail_srv:
            print(tail_srv)

    tem_app = False
    app_ready = False
    app_ver = ""
    log_tun_app = HOME / "a30_tunnel_app.log"
    if tunnels >= 2 and app_dir:
        tem_app = True
        app_ver = _detectar_versao_app(app_dir)
        print(f" [BOOT]  Iniciando Painel Web local ({app_dir}) na porta :{port_app}...")
        threading.Thread(target=_supervisionar_app, args=(app_dir, port_app, app_mode), daemon=True).start()
        app_ready = _aguardar_http(f"http://127.0.0.1:{port_app}/", max_wait=75)
        if app_ready:
            print(f" [OK]    Painel Web respondendo em http://127.0.0.1:{port_app}/")
            if not ts_active and cf_bin:
                threading.Thread(target=_supervisionar_tunel, args=(cf_bin, port_app, log_tun_app), daemon=True).start()
        else:
            print(f" [AVISO] Painel Web local na porta :{port_app} nao subiu! Ultimas linhas de a30_app.log:")
            tail_app = _ler_tail_log(HOME / "a30_app.log", 12)
            if tail_app:
                print(tail_app)
    elif tunnels >= 2:
        print(f" [AVISO] Pasta a30-command-app nao encontrada em {HOME / 'a30-command-app'}. Subindo apenas API (:{port_api}).")
        print("         Para usar 2 tuneis, extraia o a30-command-app.zip na pasta do usuario ou use Deploy Direto.")

    url_api = ""
    url_app = ""
    if ts_active and ts_mod and (api_ready or app_ready):
        ts_res = ts_mod.start_tailscale_serve(
            port=port_api,
            app_port=port_app if (tem_app and app_ready) else None,
            api_port=port_api if api_ready else None,
            funnel=ts_use_funnel,
        )
        if ts_res.get("ok"):
            if tem_app and app_ready:
                url_app = str(ts_res.get("serve_url") or "")
                url_api = str(ts_res.get("api_serve_url") or "") if api_ready else ""
            elif api_ready:
                url_api = str(ts_res.get("serve_url") or "")
        else:
            print(f" [AVISO] Falha ao ativar Tailscale ({ts_res.get('error')}). Tentando fallback cloudflared...")
            ts_active = False
            if cf_bin:
                if api_ready:
                    threading.Thread(target=_supervisionar_tunel, args=(cf_bin, port_api, log_tun_api), daemon=True).start()
                if tem_app and app_ready:
                    threading.Thread(target=_supervisionar_tunel, args=(cf_bin, port_app, log_tun_app), daemon=True).start()

    if not ts_active:
        for _ in range(40):
            if STOP_EVENT.is_set():
                break
            if api_ready and not url_api:
                url_api = _ler_url_tunel(log_tun_api)
            if tem_app and app_ready:
                if not url_app:
                    url_app = _ler_url_tunel(log_tun_app)
                if (not api_ready or url_api) and url_app:
                    break
            elif not api_ready or url_api:
                break
            time.sleep(1)

    so_lbl = "Windows" if IS_WINDOWS else ("macOS" if IS_MACOS else ("Termux" if IS_TERMUX else "Linux"))
    host_lbl = platform.node() or "A30"
    net_lbl = (
        "Tailscale Funnel (URL fixa publica)"
        if (ts_active and ts_use_funnel)
        else ("Tailscale Privado (URL fixa)" if ts_active else "cloudflared")
    )
    if url_app and url_api:
        msg = (
            f"A30 Online! ({so_lbl} / {host_lbl} · {net_lbl} · Watchdog Ativo)\n"
            f"App Web (:{port_app} - abrir no navegador): {url_app}\n"
            f"API Hospedeiro (:{port_api} - colar em Hospedeiro): {url_api}"
        )
    elif url_api:
        msg = (
            f"A30 Online! ({so_lbl} / {host_lbl} · {net_lbl} · Watchdog Ativo)\n"
            f"API Hospedeiro (:{port_api} - colar em Hospedeiro): {url_api}"
        )
    elif url_app:
        msg = (
            f"A30 Online! ({so_lbl} / {host_lbl} · {net_lbl} · Watchdog Ativo)\n"
            f"App Web (:{port_app} - abrir no navegador): {url_app}"
        )
    else:
        msg = f"A30 Status ({so_lbl} / {host_lbl}): nenhum tunel respondeu ainda (veja a30_server.log)."

    print("=======================================================")
    print(msg)
    if tem_app and not url_app:
        print(f" [AVISO] Painel Web (:{port_app}) nao subiu agora (veja a30_app.log); a API :{port_api} segue normal.")
    if tem_app and app_ver and app_ver != "29.0":
        print(f" [AVISO] {app_dir} esta na versao antiga (v{app_ver} != v29.0).")
        print("         Conecte o app atual na URL da API (:8000) e clique em 'Atualizar App no Hospedeiro'!")
    if tg_tok and tg_cid:
        ok_tg = _enviar_telegram(tg_tok, tg_cid, msg)
        print(" [OK]    URLs enviadas para o seu Telegram!" if ok_tg else " [AVISO] Nao foi possivel entregar no Telegram.")
    else:
        print(f" [INFO]  Para receber as URLs no Telegram automaticamente, configure A30_TELEGRAM_TOKEN e A30_CHAT_ID em {ENV_FILE}.")
    print("=======================================================")
    print(" [ATIVO] Pressione Ctrl+C para encerrar toda a stack.")

    try:
        while not STOP_EVENT.is_set():
            time.sleep(1)
    finally:
        STOP_EVENT.set()
        with PROCS_LOCK:
            for p in list(MANAGED_PROCS):
                _encerrar_arvore(p)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
