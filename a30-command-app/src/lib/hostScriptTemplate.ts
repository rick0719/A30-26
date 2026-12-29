export const HOST_SERVER_VERSION = '29.0';

export const HOST_SERVER_SCRIPT_V24 = `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Servidor A30 v29.0 — Hospedeiro Hibrido Multi-SO (Windows + Linux + macOS + Android/Termux)
- Paridade completa entre Windows, Linux, macOS e Android/Termux (deteccao automatica host_profile)
- Subprocessos e arvores de processos portaveis (PowerShell/CMD/taskkill no Windows + Bash/SIGKILL em POSIX)
- Monitor de processos multiplataforma com selos de seguranca (safe / restartable / protected)
- Guardiao Anti-Signal 9 (Android/Termux Root) + Anti-Hibernacao (Windows SetThreadExecutionState / macOS / Linux)
- Modo Servidor Enxuto (/processos/modo_enxuto) para liberar RAM/Chromium em qualquer SO + GMS no Android
- Navegador Persistente Low-RAM com descoberta automatica de Chrome/Edge/Chromium e ChromeDriver em todos os SOs
"""
import asyncio
import base64
import codecs
from contextlib import asynccontextmanager
import ctypes
import glob as _glob
import hashlib
import io
import json
import logging
from logging.handlers import RotatingFileHandler
import os
import platform
import re
import shlex
import shutil
import signal
import sqlite3
import subprocess
import sys
import threading
import time
import uuid
import xml.etree.ElementTree as ET
from typing import Any, Callable, Coroutine, Dict, List, Optional

try:
    from PIL import Image  # type: ignore
except Exception:
    Image = None  # type: ignore

from bs4 import BeautifulSoup
from fastapi import Depends, FastAPI, Header, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from pydantic import BaseModel
import requests
import uvicorn

# ==============================================================================
# CONFIGURACOES GERAIS (via variaveis A30_*)
# ==============================================================================
def _env_int(nome: str, padrao: int, minimo: Optional[int] = None, maximo: Optional[int] = None) -> int:
    bruto = (os.environ.get(nome) or "").strip()
    try:
        val = int(bruto) if bruto else padrao
    except Exception:
        val = padrao
    if minimo is not None and val < minimo:
        val = padrao if padrao >= minimo else minimo
    if maximo is not None and val > maximo:
        val = padrao if padrao <= maximo else maximo
    return val


def _env_float(nome: str, padrao: float, minimo: Optional[float] = None, maximo: Optional[float] = None) -> float:
    bruto = (os.environ.get(nome) or "").strip()
    try:
        val = float(bruto) if bruto else padrao
    except Exception:
        val = padrao
    if minimo is not None and val < minimo:
        val = padrao if padrao >= minimo else minimo
    if maximo is not None and val > maximo:
        val = padrao if padrao <= maximo else maximo
    return val


VERSAO = "29.0"
PORT = _env_int("A30_PORT", 8000, 1, 65535)
HOST = (os.environ.get("A30_HOST") or "0.0.0.0").strip() or "0.0.0.0"
AUTH_TOKEN = ""
BASE_DIR = os.path.expanduser("~")
TERMUX_BIN = "/data/data/com.termux/files/usr/bin"
IS_WINDOWS = os.name == "nt"
IS_MACOS = platform.system().lower() == "darwin"

MAX_OUTPUT_LENGTH = _env_int("A30_MAX_OUTPUT", 400000, 1024)
JOB_CONCURRENCY = _env_int("A30_JOB_CONCURRENCY", 2, 1, 16)
JOB_DEFAULT_TIMEOUT = _env_int("A30_JOB_TIMEOUT", 3600, 10)
CHROOT_IDLE_TIMEOUT = _env_int("A30_CHROOT_IDLE", 900, 0)
TELEMETRY_INTERVAL = _env_float("A30_TELEMETRY_INTERVAL", 5.0, 2.0)
FRAME_FPS = _env_float("A30_FRAME_FPS", 1.5, 0.5, 30.0)
FRAME_FORMAT = (os.environ.get("A30_FRAME_FORMAT") or "jpeg").strip().lower() or "jpeg"
FRAME_QUALITY = max(25, min(95, _env_int("A30_FRAME_QUALITY", 62, 25, 95)))
VIEWPORT_W = _env_int("A30_VIEWPORT_W", 1080, 240)
VIEWPORT_H = _env_int("A30_VIEWPORT_H", 1440, 240)

LOG_FILE = os.path.join(BASE_DIR, "servidor_a30.log")
QUEUE_DB = os.path.join(BASE_DIR, "servidor_queue.sqlite3")
AGENT_STATE_DIR = os.path.join(BASE_DIR, "agente_a30")
SIGNAL9_SNAPSHOT_FILE = os.path.join(AGENT_STATE_DIR, "signal9_guard.json")
GMS_PAUSED_STATE_FILE = os.path.join(AGENT_STATE_DIR, "gms_paused.json")
BROWSER_TMP_DIR = os.path.join(AGENT_STATE_DIR, ".tmp_browser")
WAKE_LOCK_MARKER = os.path.join(BASE_DIR, ".a30_wake_lock_active")

logger = logging.getLogger("ServidorA30")
logger.setLevel(logging.INFO)
if not logger.handlers:
    _fmt = logging.Formatter("%(asctime)s - [%(levelname)s] - %(message)s")
    _fh = RotatingFileHandler(LOG_FILE, maxBytes=5 * 1024 * 1024, backupCount=2, encoding="utf-8")
    _fh.setFormatter(_fmt)
    _ch = logging.StreamHandler()
    _ch.setFormatter(_fmt)
    logger.addHandler(_fh)
    logger.addHandler(_ch)


def _agora() -> float:
    return time.time()


def _caminhos_path() -> List[str]:
    candidatos: List[str] = []
    py_dir = os.path.dirname(os.path.abspath(sys.executable)) if sys.executable else ""
    if py_dir:
        candidatos.append(py_dir)
    if IS_WINDOWS:
        pf = os.environ.get("ProgramFiles", r"C:\\Program Files")
        pf86 = os.environ.get("ProgramFiles(x86)", r"C:\\Program Files (x86)")
        lad = os.environ.get("LocalAppData", os.path.join(BASE_DIR, "AppData", "Local"))
        candidatos.extend([
            os.path.join(pf, "cloudflared"),
            os.path.join(pf86, "cloudflared"),
            os.path.join(lad, "Programs", "cloudflared"),
            os.path.join(lad, "Microsoft", "WinGet", "Links"),
            os.path.join(BASE_DIR, "scoop", "shims"),
            os.path.join(pf, "Google", "Chrome", "Application"),
            os.path.join(pf86, "Google", "Chrome", "Application"),
            os.path.join(lad, "Google", "Chrome", "Application"),
            os.path.join(pf86, "Microsoft", "Edge", "Application"),
            os.path.join(pf, "nodejs"),
        ])
    else:
        prefix = os.environ.get("PREFIX", TERMUX_BIN.rsplit("/bin", 1)[0])
        candidatos.extend([
            f"{prefix}/bin",
            TERMUX_BIN,
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/system/bin",
            "/system/xbin",
            "/usr/bin",
            "/bin",
        ])
    atual = [p for p in os.environ.get("PATH", "").split(os.pathsep) if p]
    vistos = set()
    saida: List[str] = []
    for item in candidatos + atual:
        if item and item not in vistos and (item in atual or os.path.isdir(item)):
            vistos.add(item)
            saida.append(item)
    return saida


def _env_exec() -> Dict[str, str]:
    import tempfile
    env = dict(os.environ)
    env["PATH"] = os.pathsep.join(_caminhos_path())
    env.setdefault("HOME", BASE_DIR)
    if IS_WINDOWS:
        env.setdefault("USERPROFILE", BASE_DIR)
        env.setdefault("PYTHONIOENCODING", "utf-8")
        env.setdefault("PYTHONUTF8", "1")
        if "TMPDIR" not in env:
            env["TMPDIR"] = env.get("TEMP") or env.get("TMP") or tempfile.gettempdir()
    else:
        if "PREFIX" not in env and os.path.isdir(TERMUX_BIN):
            env["PREFIX"] = TERMUX_BIN.rsplit("/bin", 1)[0]
        if "TMPDIR" not in env:
            prefix_tmp = os.path.join(env.get("PREFIX", TERMUX_BIN.rsplit("/bin", 1)[0]), "tmp")
            env["TMPDIR"] = prefix_tmp if os.path.isdir(prefix_tmp) else (tempfile.gettempdir() or "/tmp")
    return env


def _prefixo_path() -> str:
    if IS_WINDOWS:
        return ""
    return f"export PATH={shlex.quote(os.pathsep.join(_caminhos_path()))}; "


_root_probe_cache: Dict[str, Any] = {"ts": 0.0, "ok": None}
_env_profile_cache: Dict[str, Any] = {"ts": 0.0, "data": None}


def _spawn_kwargs(detached: bool = False) -> Dict[str, Any]:
    if IS_WINDOWS:
        flags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200) | getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        if detached:
            flags |= getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
        return {"creationflags": flags}
    return {"start_new_session": True}


def _encerrar_pid(pid: int, force: bool = True) -> None:
    if pid <= 2 or pid in (os.getpid(), os.getppid()):
        return
    if IS_WINDOWS:
        args = ["taskkill", "/PID", str(pid), "/T"]
        if force:
            args.append("/F")
        try:
            subprocess.run(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=4)
            return
        except Exception:
            pass
        try:
            os.kill(pid, signal.SIGTERM)
        except Exception:
            pass
    else:
        try:
            os.kill(pid, signal.SIGKILL if force else signal.SIGTERM)
        except Exception:
            pass


def _encerrar_arvore_processo(proc: Any, force: bool = False) -> None:
    if proc is None:
        return
    pid = getattr(proc, "pid", None)
    if IS_WINDOWS:
        if pid:
            args = ["taskkill", "/PID", str(pid), "/T"]
            if force:
                args.append("/F")
            try:
                subprocess.run(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=4)
                return
            except Exception:
                pass
        try:
            proc.kill() if force else proc.terminate()
        except Exception:
            pass
    else:
        try:
            if pid:
                os.killpg(pid, signal.SIGKILL if force else signal.SIGTERM)
                return
        except Exception:
            pass
        try:
            proc.kill() if force else proc.terminate()
        except Exception:
            pass


def _tem_su() -> bool:
    if IS_WINDOWS:
        return False
    caminho_busca = os.pathsep.join(_caminhos_path())
    return bool(
        shutil.which("su", path=caminho_busca)
        or any(
            os.path.exists(p)
            for p in ("/system/bin/su", "/system/xbin/su", "/sbin/su", "/su/bin/su", "/debug_ramdisk/su")
        )
    )


def _tem_sudo_nao_interativo() -> bool:
    if IS_WINDOWS or _tem_su():
        return False
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        return True
    if not shutil.which("sudo"):
        return False
    try:
        r = subprocess.run(["sudo", "-n", "true"], capture_output=True, timeout=2)
        return r.returncode == 0
    except Exception:
        return False


def _testar_root_real_sync(forcar: bool = False) -> bool:
    now_t = _agora()
    if not forcar and _root_probe_cache["ok"] is not None and (now_t - float(_root_probe_cache["ts"] or 0.0)) < 120.0:
        return bool(_root_probe_cache["ok"])
    ok = False
    if IS_WINDOWS:
        try:
            ok = bool(ctypes.windll.shell32.IsUserAnAdmin())  # type: ignore[attr-defined]
        except Exception:
            ok = False
    else:
        try:
            if hasattr(os, "geteuid") and os.geteuid() == 0:
                ok = True
            elif _tem_su():
                r = subprocess.run(["su", "-c", "id -u"], capture_output=True, text=True, timeout=4)
                ok = r.returncode == 0 and "0" in (r.stdout or "")
            elif _tem_sudo_nao_interativo():
                ok = True
        except Exception:
            ok = False
    _root_probe_cache.update({"ts": now_t, "ok": ok})
    return ok


def _descobrir_shell() -> str:
    if IS_WINDOWS:
        sys_root = os.environ.get("SystemRoot", r"C:\\Windows")
        candidatos_win = [
            shutil.which("pwsh") or "",
            shutil.which("powershell") or "",
            os.path.join(sys_root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
            os.environ.get("COMSPEC", ""),
            shutil.which("cmd") or "",
            os.path.join(sys_root, "System32", "cmd.exe"),
        ]
        for c in candidatos_win:
            if c and os.path.isfile(c):
                return c
        return "powershell.exe"

    prefix = os.environ.get("PREFIX", TERMUX_BIN.rsplit("/bin", 1)[0])
    candidatos = [
        os.environ.get("SHELL", ""),
        f"{prefix}/bin/bash",
        f"{prefix}/bin/sh",
        f"{TERMUX_BIN}/bash",
        f"{TERMUX_BIN}/sh",
        shutil.which("bash") or "",
        shutil.which("sh") or "",
        "/system/bin/sh",
        "/bin/bash",
        "/bin/sh",
    ]
    for cand in candidatos:
        if cand and os.path.isfile(cand) and os.access(cand, os.X_OK):
            return cand
    return "/bin/sh" if os.path.isfile("/bin/sh") else "/system/bin/sh"


def _montar_argv_shell_windows(cmd_limpo: str) -> List[str]:
    shell_bin = _descobrir_shell()
    low_sh = os.path.basename(shell_bin).lower()
    if low_sh == "cmd.exe":
        return [shell_bin, "/d", "/c", cmd_limpo]
    py_exe_ps = (sys.executable or "python").replace("'", "''")
    prelude = (
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; "
        "$OutputEncoding = [System.Text.Encoding]::UTF8; "
        f"function global:python3 {{ & '{py_exe_ps}' @args }}; "
        f"function global:python {{ & '{py_exe_ps}' @args }}; "
    )
    script_full = prelude + cmd_limpo
    encoded = base64.b64encode(script_full.encode("utf-16-le")).decode("ascii")
    return [shell_bin, "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded]


# ==============================================================================
# EXECUCAO ASSINCRONA COM STREAMING DE LOGS E CANCELAMENTO DE GRUPO
# ==============================================================================
async def rodar_argv(argv: List[str], timeout: int = 30, cwd: Optional[str] = None) -> tuple:
    proc = None
    try:
        proc = await asyncio.create_subprocess_exec(
            *argv,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            cwd=cwd or BASE_DIR,
            env=_env_exec(),
            **_spawn_kwargs(),
        )
        out_b, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        return int(proc.returncode or 0), (out_b or b"").decode("utf-8", errors="replace")
    except asyncio.TimeoutError:
        if proc is not None:
            _encerrar_arvore_processo(proc, force=True)
        return -1, "[TIMEOUT]"
    except Exception as exc:
        return -1, str(exc)


async def executar_comando(
    comando: str,
    tipo: str = "normal",
    timeout: int = 300,
    on_chunk: Optional[Callable[[str], Coroutine[Any, Any, None]]] = None,
    cancela: Optional[asyncio.Event] = None,
) -> Dict[str, Any]:
    inicio = _agora()
    cmd_limpo = str(comando or "").strip()
    if not cmd_limpo:
        return {"saida": "Comando vazio.", "exit_code": -1, "duracao": 0.0, "truncado": False, "motivo": "erro"}

    if not IS_WINDOWS and _tem_su() and re.search(r"(?:^|[;&|\\s])chroot-distro\\b", cmd_limpo):
        try:
            await chroot_garantir()
        except Exception:
            pass

    if tipo == "root":
        if IS_WINDOWS:
            if not _testar_root_real_sync():
                return {
                    "saida": "[ERRO] Terminal/servidor nao esta elevado como Administrador no Windows. Reinicie o terminal como Administrador para executar comandos com privilegio.",
                    "exit_code": 127,
                    "duracao": round(_agora() - inicio, 3),
                    "truncado": False,
                    "motivo": "sem_root",
                }
        elif not _tem_su() and not (hasattr(os, "geteuid") and os.geteuid() == 0) and not _tem_sudo_nao_interativo():
            return {
                "saida": "[ERRO] Privilegio root ('su' ou 'sudo -n') nao disponivel neste hospedeiro. Execute em modo normal.",
                "exit_code": 127,
                "duracao": round(_agora() - inicio, 3),
                "truncado": False,
                "motivo": "sem_root",
            }

    try:
        if IS_WINDOWS:
            spawn_argv = _montar_argv_shell_windows(cmd_limpo)
        elif tipo == "root":
            if _tem_su():
                spawn_argv = ["su", "-c", f"{_prefixo_path()}{cmd_limpo}"]
            elif hasattr(os, "geteuid") and os.geteuid() == 0:
                spawn_argv = [_descobrir_shell(), "-c", cmd_limpo]
            else:
                spawn_argv = ["sudo", "-n", _descobrir_shell(), "-c", cmd_limpo]
        else:
            spawn_argv = [_descobrir_shell(), "-c", cmd_limpo]

        proc = await asyncio.create_subprocess_exec(
            *spawn_argv,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            cwd=BASE_DIR,
            env=_env_exec(),
            **_spawn_kwargs(),
        )
    except Exception as exc:
        return {
            "saida": f"[ERRO AO INICIAR SHELL] {type(exc).__name__}: {exc}",
            "exit_code": -1,
            "duracao": round(_agora() - inicio, 3),
            "truncado": False,
            "motivo": "erro_spawn",
        }

    partes: List[str] = []
    total_chars = 0
    truncado = False
    motivo = "ok"

    async def _ler_stream() -> None:
        nonlocal total_chars, truncado
        assert proc.stdout is not None
        decoder = codecs.getincrementaldecoder("utf-8")("replace")
        try:
            while True:
                bloco = await proc.stdout.read(2048)
                if not bloco:
                    resto = decoder.decode(b"", final=True)
                    if resto:
                        if total_chars < MAX_OUTPUT_LENGTH:
                            pedaco = resto[:MAX_OUTPUT_LENGTH - total_chars]
                            partes.append(pedaco)
                            total_chars += len(pedaco)
                        if on_chunk is not None:
                            try:
                                await on_chunk(resto)
                            except Exception:
                                pass
                    break
                texto = decoder.decode(bloco, final=False)
                if not texto:
                    continue
                if total_chars < MAX_OUTPUT_LENGTH:
                    restante = MAX_OUTPUT_LENGTH - total_chars
                    pedaco = texto[:restante]
                    partes.append(pedaco)
                    total_chars += len(pedaco)
                    if len(texto) > restante:
                        truncado = True
                else:
                    truncado = True
                if on_chunk is not None:
                    try:
                        await on_chunk(texto)
                    except Exception:
                        pass
        except asyncio.CancelledError:
            return

    async def _vigia() -> None:
        nonlocal motivo
        teto = timeout if timeout and timeout > 0 else JOB_DEFAULT_TIMEOUT
        try:
            while proc.returncode is None:
                if cancela is not None and cancela.is_set():
                    motivo = "cancelado"
                    _encerrar_arvore_processo(proc, force=False)
                    await asyncio.sleep(0.4)
                    if proc.returncode is None:
                        _encerrar_arvore_processo(proc, force=True)
                    break
                if (_agora() - inicio) > teto:
                    motivo = "timeout"
                    _encerrar_arvore_processo(proc, force=True)
                    break
                await asyncio.sleep(0.2)
        except asyncio.CancelledError:
            return

    leitor = asyncio.create_task(_ler_stream())
    vigia = asyncio.create_task(_vigia())
    terminou = False
    rc = -1
    try:
        rc = await proc.wait()
        await leitor
        terminou = True
    finally:
        if not vigia.done():
            vigia.cancel()
        try:
            await vigia
        except (asyncio.CancelledError, Exception):
            pass
        if not terminou:
            if not leitor.done():
                leitor.cancel()
                try:
                    await leitor
                except (asyncio.CancelledError, Exception):
                    pass
            if proc.returncode is None:
                _encerrar_arvore_processo(proc, force=True)

    bruto = "".join(partes).strip()
    if motivo == "cancelado":
        saida = f"[CANCELADO]\\n{bruto}".strip()
    elif motivo == "timeout":
        saida = f"[TIMEOUT {timeout}s]\\n{bruto}".strip()
    elif rc != 0:
        saida = f"[EXIT {rc}]\\n{bruto}".strip() if bruto else f"[EXIT {rc}]"
    else:
        saida = bruto

    return {
        "saida": saida[:MAX_OUTPUT_LENGTH],
        "exit_code": int(rc if rc is not None else -1),
        "duracao": round(_agora() - inicio, 3),
        "truncado": truncado,
        "motivo": motivo,
    }


# ==============================================================================
# FILA SQLITE WAL COM CLAIM ATOMICO
# ==============================================================================
_db_lock = threading.Lock()


def _db_connect() -> sqlite3.Connection:
    conn = sqlite3.connect(QUEUE_DB, timeout=20, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    return conn


def _db_init_sync() -> None:
    with _db_lock:
        conn = _db_connect()
        try:
            conn.execute(
                """CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY,
                    comando TEXT,
                    tipo TEXT,
                    status TEXT,
                    saida TEXT,
                    created_at REAL,
                    started_at REAL,
                    finished_at REAL,
                    exit_code INTEGER,
                    timeout INTEGER,
                    origem TEXT,
                    tentativas INTEGER DEFAULT 0
                )"""
            )
            existentes = {r["name"] for r in conn.execute("PRAGMA table_info(jobs)").fetchall()}
            migracoes = [
                ("started_at", "REAL"),
                ("finished_at", "REAL"),
                ("exit_code", "INTEGER"),
                ("timeout", "INTEGER"),
                ("origem", "TEXT"),
                ("tentativas", "INTEGER DEFAULT 0"),
            ]
            for col, tipo_sql in migracoes:
                if col not in existentes:
                    conn.execute(f"ALTER TABLE jobs ADD COLUMN {col} {tipo_sql}")
            conn.commit()
        finally:
            conn.close()


def _db_exec_sync(sql: str, params=()) -> int:
    with _db_lock:
        conn = _db_connect()
        try:
            cur = conn.execute(sql, params)
            conn.commit()
            return cur.rowcount
        finally:
            conn.close()


def _db_query_sync(sql: str, params=()) -> List[dict]:
    with _db_lock:
        conn = _db_connect()
        try:
            return [dict(r) for r in conn.execute(sql, params).fetchall()]
        finally:
            conn.close()


async def db_exec(sql: str, params=()) -> int:
    return await asyncio.to_thread(_db_exec_sync, sql, params)


async def db_query(sql: str, params=()) -> List[dict]:
    return await asyncio.to_thread(_db_query_sync, sql, params)


def _claim_sync() -> Optional[dict]:
    """Pega um job PENDING de forma atomica (sem corrida entre workers)."""
    with _db_lock:
        conn = _db_connect()
        try:
            linha = conn.execute(
                "SELECT * FROM jobs WHERE status='PENDING' ORDER BY created_at ASC LIMIT 1"
            ).fetchone()
            if not linha:
                return None
            cur = conn.execute(
                "UPDATE jobs SET status='RUNNING', started_at=?, tentativas=COALESCE(tentativas,0)+1 "
                "WHERE id=? AND status='PENDING'",
                (_agora(), linha["id"]),
            )
            conn.commit()
            if cur.rowcount != 1:
                return None
            dados = dict(linha)
            dados["status"] = "RUNNING"
            return dados
        finally:
            conn.close()


# ==============================================================================
# DESCOBERTA DE BINARIOS (Chromium / ChromeDriver)
# ==============================================================================
def _encontrar_executavel(candidatos: List[str], find_names: Optional[List[str]] = None) -> str:
    prefix = os.environ.get("PREFIX", TERMUX_BIN.rsplit("/bin", 1)[0])
    search_path = os.pathsep.join(_caminhos_path())
    expandidos = [c for c in candidatos if c]
    if find_names and not IS_WINDOWS:
        for nome in find_names:
            expandidos.extend(_glob.glob(f"{prefix}/lib/chromium*/{nome}"))
    for cand in expandidos:
        if os.path.isabs(cand):
            if os.path.isfile(cand) and (IS_WINDOWS or os.access(cand, os.X_OK)):
                return cand
        else:
            achado = shutil.which(cand, path=search_path) or shutil.which(cand)
            if achado and os.path.isfile(achado) and (IS_WINDOWS or os.access(achado, os.X_OK)):
                return achado
    if IS_WINDOWS and find_names:
        lad = os.environ.get("LocalAppData", os.path.join(BASE_DIR, "AppData", "Local"))
        pf = os.environ.get("ProgramFiles", r"C:\\Program Files")
        pf86 = os.environ.get("ProgramFiles(x86)", r"C:\\Program Files (x86)")
        wdm_dir = os.path.join(BASE_DIR, ".wdm", "drivers")
        win_roots = [r for r in [wdm_dir, os.path.join(lad, "Microsoft", "WinGet", "Packages"), pf, pf86] if os.path.exists(r)]
        for root in win_roots:
            for nome in find_names:
                try:
                    for hit in _glob.glob(os.path.join(root, "**", nome), recursive=True):
                        if os.path.isfile(hit):
                            return hit
                except Exception:
                    pass
    elif find_names:
        roots = [prefix, "/usr/bin", "/usr/lib", "/usr/local", "/usr/local/bin"]
        if IS_MACOS:
            roots.extend(["/opt/homebrew/bin", "/Applications", os.path.join(BASE_DIR, "Applications")])
        for root in [r for r in roots if os.path.exists(r)]:
            try:
                name_expr: List[str] = []
                for idx, n in enumerate(find_names):
                    if idx > 0:
                        name_expr.append("-o")
                    name_expr.extend(["-name", n])
                res = subprocess.run(
                    ["find", root, "-maxdepth", "4", "(", "-type", "f", "-o", "-type", "l", ")", "(", *name_expr, ")"],
                    capture_output=True, text=True, timeout=4
                )
                for line in (res.stdout or "").splitlines():
                    p = line.strip()
                    if p and os.path.isfile(p) and os.access(p, os.X_OK):
                        return p
            except Exception:
                pass
    return ""


def atualizar_ambiente_webdriver(chrome_bin: str = "") -> Dict[str, str]:
    prefix = os.environ.get("PREFIX", TERMUX_BIN.rsplit("/bin", 1)[0])
    pf = os.environ.get("ProgramFiles", r"C:\\Program Files")
    pf86 = os.environ.get("ProgramFiles(x86)", r"C:\\Program Files (x86)")
    lad = os.environ.get("LocalAppData", os.path.join(BASE_DIR, "AppData", "Local"))

    if IS_WINDOWS:
        chrome_cands = [
            chrome_bin if (chrome_bin and os.path.isfile(chrome_bin)) else "",
            os.environ.get("A30_CHROME_BIN", ""),
            os.environ.get("CHROME_BIN", ""),
            os.environ.get("CHROMIUM_BIN", ""),
            os.path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(lad, "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(pf, "Chromium", "Application", "chrome.exe"),
            os.path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
            os.path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
            os.path.join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
            "chrome.exe", "msedge.exe", "chromium.exe", "brave.exe",
        ]
        driver_cands = [
            os.environ.get("A30_CHROMEDRIVER_BIN", ""),
            os.environ.get("CHROMEDRIVER_PATH", ""),
            os.environ.get("SE_CHROMEDRIVER", ""),
            os.path.join(BASE_DIR, "chromedriver.exe"),
            os.path.join(pf, "chromedriver", "chromedriver.exe"),
            "chromedriver.exe", "chromedriver", "msedgedriver.exe",
        ]
        chrome = _encontrar_executavel(chrome_cands, ["chrome.exe", "msedge.exe"])
        driver = _encontrar_executavel(driver_cands, ["chromedriver.exe", "msedgedriver.exe"])
    elif IS_MACOS:
        chrome_cands = [
            chrome_bin if (chrome_bin and os.path.isfile(chrome_bin)) else "",
            os.environ.get("A30_CHROME_BIN", ""),
            os.environ.get("CHROME_BIN", ""),
            os.environ.get("CHROMIUM_BIN", ""),
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
            os.path.join(BASE_DIR, "Applications", "Google Chrome.app", "Contents", "MacOS", "Google Chrome"),
            "/opt/homebrew/bin/chromium",
            "/usr/local/bin/chromium",
            "google-chrome", "chromium",
        ]
        driver_cands = [
            os.environ.get("A30_CHROMEDRIVER_BIN", ""),
            os.environ.get("CHROMEDRIVER_PATH", ""),
            os.environ.get("SE_CHROMEDRIVER", ""),
            "/opt/homebrew/bin/chromedriver",
            "/usr/local/bin/chromedriver",
            "chromedriver",
        ]
        chrome = _encontrar_executavel(chrome_cands, ["Google Chrome", "chromium", "chromedriver"])
        driver = _encontrar_executavel(driver_cands, ["chromedriver"])
    else:
        chrome = _encontrar_executavel([
            chrome_bin if (chrome_bin and os.path.isfile(chrome_bin)) else "",
            os.environ.get("A30_CHROME_BIN", ""),
            os.environ.get("CHROME_BIN", ""),
            os.environ.get("CHROMIUM_BIN", ""),
            f"{TERMUX_BIN}/chromium-browser",
            f"{TERMUX_BIN}/chromium",
            f"{prefix}/bin/chromium-browser",
            f"{prefix}/bin/chromium",
            f"{prefix}/lib/chromium/chrome",
            f"{prefix}/lib/chromium/chromium-launcher.sh",
            "/usr/bin/chromium-browser",
            "/usr/bin/chromium",
            "/usr/bin/google-chrome",
            "/snap/bin/chromium",
            "/usr/local/bin/chromium",
            "/usr/local/bin/chromium-browser",
            "chromium-browser",
            "chromium",
            "google-chrome",
        ], ["chromium-browser", "chromium", "google-chrome", "chrome"])

        driver = _encontrar_executavel([
            os.environ.get("A30_CHROMEDRIVER_BIN", ""),
            os.environ.get("CHROMEDRIVER_PATH", ""),
            os.environ.get("SE_CHROMEDRIVER", ""),
            f"{TERMUX_BIN}/chromedriver",
            f"{prefix}/bin/chromedriver",
            f"{prefix}/lib/chromium/chromedriver",
            "/usr/bin/chromedriver",
            "/usr/local/bin/chromedriver",
            "chromedriver",
        ], ["chromedriver"])

    partes = [p for p in _caminhos_path() if p]
    if chrome:
        for chave in ("A30_CHROME_BIN", "CHROME_BIN", "CHROMIUM_BIN", "GOOGLE_CHROME_BIN"):
            os.environ[chave] = chrome
        d = os.path.dirname(chrome)
        if d and d not in partes:
            partes.insert(0, d)
    if driver:
        for chave in ("A30_CHROMEDRIVER_BIN", "CHROMEDRIVER_PATH", "SE_CHROMEDRIVER"):
            os.environ[chave] = driver
        d = os.path.dirname(driver)
        if d and d not in partes:
            partes.insert(0, d)
    if partes:
        os.environ["PATH"] = os.pathsep.join(partes)
    return {"chrome": chrome, "chromedriver": driver}


_runtimes_cache: Dict[str, bool] = {}
_runtimes_time = 0.0
_runtimes_lock = threading.Lock()


def detectar_runtimes(forcar: bool = False) -> Dict[str, bool]:
    global _runtimes_cache, _runtimes_time
    with _runtimes_lock:
        if not forcar and _runtimes_cache and (_agora() - _runtimes_time) < 120.0:
            return dict(_runtimes_cache)

        search_path = os.pathsep.join(_caminhos_path())

        def tem(nome: str) -> bool:
            return bool(shutil.which(nome, path=search_path) or shutil.which(nome))

        tem_playwright = False
        try:
            import playwright  # noqa: F401
            tem_playwright = True
        except Exception:
            pass
        webdriver = atualizar_ambiente_webdriver()
        res = {
            "python3": bool(sys.executable) or tem("python3") or tem("python"),
            "bash": tem("bash"),
            "powershell": tem("powershell") or tem("pwsh"),
            "node": tem("node"),
            "go": tem("go"),
            "rustc": tem("rustc"),
            "sqlite3": tem("sqlite3"),
            "nmap": tem("nmap"),
            "git": tem("git"),
            "rg": tem("rg"),
            "ffmpeg": tem("ffmpeg"),
            "tor": tem("tor"),
            "cloudflared": tem("cloudflared"),
            "chromium": bool(webdriver.get("chrome")),
            "chromedriver": bool(webdriver.get("chromedriver")),
            "playwright": tem_playwright,
            "fastapi": True,
            "uvicorn": True,
            "pillow": Image is not None,
            "chroot": (not IS_WINDOWS) and (bool(shutil.which("chroot-distro")) or os.path.exists(f"{TERMUX_BIN}/chroot-distro")),
        }
        _runtimes_cache = res
        _runtimes_time = _agora()
        return dict(res)


# ==============================================================================
# CHROOT UBUNTU (assincrono, sem travar o loop)
# ==============================================================================
_chroot_lock = asyncio.Lock()
_last_chroot_activity = 0.0
_chroot_cache_val = False
_chroot_cache_time = 0.0


def bin_chroot() -> str:
    padrao = f"{TERMUX_BIN}/chroot-distro"
    if os.path.exists(padrao):
        return padrao
    return shutil.which("chroot-distro") or "chroot-distro"


async def chroot_status(usar_cache: bool = False) -> bool:
    global _chroot_cache_val, _chroot_cache_time
    if not _tem_su() or not (os.path.exists(f"{TERMUX_BIN}/chroot-distro") or shutil.which("chroot-distro")):
        _chroot_cache_val = False
        _chroot_cache_time = _agora()
        return False
    if usar_cache and (_agora() - _chroot_cache_time) < 15.0:
        return _chroot_cache_val
    rc, out = await rodar_argv(["su", "-c", f"{_prefixo_path()}{bin_chroot()} status ubuntu"], timeout=8)
    texto = out.lower()
    ativo = rc == 0 and any(t in texto for t in ("running", "ativo", "mounted"))
    _chroot_cache_val = ativo
    _chroot_cache_time = _agora()
    return ativo


async def chroot_garantir() -> bool:
    global _last_chroot_activity
    if not _tem_su():
        return False
    async with _chroot_lock:
        _last_chroot_activity = _agora()
        if await chroot_status():
            return True
        logger.info("Acordando chroot Ubuntu...")
        await rodar_argv(["su", "-c", f"{_prefixo_path()}{bin_chroot()} start ubuntu"], timeout=40)
        await asyncio.sleep(2)
        if await chroot_status():
            return True
        await rodar_argv(["su", "-c", f"{_prefixo_path()}{bin_chroot()} run ubuntu -- true"], timeout=25)
        return await chroot_status()


async def chroot_run(comando: str, timeout: int = 60) -> Dict[str, Any]:
    if not await chroot_garantir():
        return {"saida": "[ERRO] Chroot Ubuntu indisponivel (root/chroot-distro ausente).", "exit_code": 1, "duracao": 0.0, "truncado": False, "motivo": "erro"}
    return await executar_comando(f"{bin_chroot()} run ubuntu -- {comando}", "root", timeout)


async def chroot_parar() -> bool:
    global _last_chroot_activity
    if not _tem_su():
        _last_chroot_activity = 0.0
        return False
    async with _chroot_lock:
        await rodar_argv(["su", "-c", f"{_prefixo_path()}{bin_chroot()} stop ubuntu"], timeout=25)
        _last_chroot_activity = 0.0
    return True


_VNC_START = """#!/bin/bash
export DISPLAY=:99
pkill -f Xvfb; pkill -f x11vnc; pkill -f websockify; pkill -f chromium
sleep 1
Xvfb :99 -screen 0 1080x1920x24 &
sleep 2
chromium --no-sandbox --user-data-dir=/root/chrome_profile --start-maximized &
sleep 2
x11vnc -display :99 -forever -nopw -shared &
websockify --web /usr/share/novnc/ 6080 localhost:5900 &
"""
_VNC_STOP = """#!/bin/bash
pkill -f Xvfb; pkill -f x11vnc; pkill -f websockify; pkill -f chromium
"""


async def vnc_instalar_scripts() -> bool:
    await chroot_garantir()
    for caminho, conteudo in (("/root/start_vnc.sh", _VNC_START), ("/root/stop_vnc.sh", _VNC_STOP)):
        b64 = base64.b64encode(conteudo.encode()).decode()
        cmd = f"bash -c 'echo {b64} | base64 -d > {caminho} && chmod +x {caminho}'"
        await chroot_run(cmd, timeout=30)
    return True


# ==============================================================================
# NAVEGADOR PERSISTENTE (travas separadas: acao x captura)
# ==============================================================================
class Navegador:
    def __init__(self) -> None:
        self._driver = None
        self._engine = "none"
        self._criacao = threading.Lock()
        self._acao = threading.Lock()
        self._captura = threading.Lock()
        self._viewport = (VIEWPORT_W, VIEWPORT_H)
        self._remote_pronto = False
        self._remote_proc: Optional[subprocess.Popen] = None
        self._chroot_bins: Dict[str, str] = {}
        self._ultimo_hash = ""
        self._ultimo_frame: Dict[str, Any] = {}
        self._contador = 0
        self._profile_mode = "shared"
        self._profile_id = "default"
        self._profiles_dir = os.path.join(BASE_DIR, "browser_profiles")

    @property
    def engine(self) -> str:
        return self._engine

    def _vivo(self, driver) -> bool:
        try:
            _ = driver.current_url
            return True
        except Exception:
            return False

    def _porta_9515_ativa(self) -> bool:
        import socket
        try:
            with socket.create_connection(("127.0.0.1", 9515), timeout=1.2):
                return True
        except Exception:
            return False

    def _encerrar_remote_proc(self) -> None:
        proc = self._remote_proc
        self._remote_proc = None
        self._remote_pronto = False
        if proc is not None:
            _encerrar_arvore_processo(proc, force=False)
            try:
                proc.wait(timeout=3)
            except Exception:
                _encerrar_arvore_processo(proc, force=True)
                try:
                    proc.wait(timeout=1.5)
                except Exception:
                    pass
        if _tem_su() and self._porta_9515_ativa():
            try:
                subprocess.run(
                    ["su", "-c", "pkill -f 'chromedriver.*--port=9515' 2>/dev/null || true"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    timeout=5,
                )
            except Exception:
                pass

    def _aplicar_stealth(self, drv) -> None:
        try:
            raw_ua = ""
            try:
                ver = drv.execute_cdp_cmd("Browser.getVersion", {}) or {}
                raw_ua = str(ver.get("userAgent") or "")
            except Exception:
                raw_ua = ""
            if not raw_ua:
                try:
                    raw_ua = str(drv.execute_script("return navigator.userAgent || ''") or "")
                except Exception:
                    raw_ua = ""
            fallback_ua = (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                if IS_WINDOWS
                else "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                if IS_MACOS
                else "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            )
            clean_ua = raw_ua.replace("HeadlessChrome/", "Chrome/") if raw_ua else fallback_ua
            if "HeadlessChrome" in clean_ua:
                clean_ua = clean_ua.replace("HeadlessChrome", "Chrome")
            try:
                drv.execute_cdp_cmd(
                    "Network.setUserAgentOverride",
                    {
                        "userAgent": clean_ua,
                        "acceptLanguage": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
                    },
                )
            except Exception:
                pass
            stealth_js = """
            try { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); } catch (e) {}
            try { Object.defineProperty(navigator, 'languages', { get: () => ['pt-BR', 'pt', 'en-US', 'en'] }); } catch (e) {}
            try {
              window.chrome = window.chrome || {
                runtime: {}, loadTimes: function(){ return {}; }, csi: function(){ return {}; }, app: { isInstalled: false }
              };
            } catch (e) {}
            try {
              if (!navigator.plugins || navigator.plugins.length === 0) {
                Object.defineProperty(navigator, 'plugins', {
                  get: () => [
                    { name: 'Chrome PDF Plugin', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
                    { name: 'Chrome PDF Viewer', filename: 'mhjfbmdgcfjbbpaeojofohoefgiehjai', description: '' },
                    { name: 'Native Client', filename: 'internal-nacl-plugin', description: '' }
                  ]
                });
              }
            } catch (e) {}
            """
            try:
                drv.execute_cdp_cmd("Page.addScriptToEvaluateOnNewDocument", {"source": stealth_js})
            except Exception:
                try:
                    drv.execute_script(stealth_js)
                except Exception:
                    pass
        except Exception:
            pass

    def _preparar_ram_navegador(self, forcar: bool = False) -> Dict[str, Any]:
        import tempfile
        os.makedirs(BROWSER_TMP_DIR, exist_ok=True)
        cur_tmp = os.environ.get("TMPDIR", "").strip()
        if not cur_tmp or not os.path.isdir(cur_tmp) or not os.access(cur_tmp, os.W_OK):
            os.environ["TMPDIR"] = BROWSER_TMP_DIR
            tempfile.tempdir = BROWSER_TMP_DIR
        if os.path.isdir(self._profiles_dir):
            for root_d in [self._profiles_dir] + [os.path.join(self._profiles_dir, d) for d in os.listdir(self._profiles_dir)]:
                if not os.path.isdir(root_d):
                    continue
                for _lk in ("SingletonLock", "SingletonSocket", "SingletonCookie"):
                    try:
                        os.unlink(os.path.join(root_d, _lk))
                    except Exception:
                        pass
        ram = _ram_resumo_sync()
        if forcar or ram["ram_usada_pct"] >= 74.0:
            if IS_WINDOWS:
                try:
                    subprocess.run(["taskkill", "/F", "/IM", "chromedriver.exe", "/T"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=4)
                except Exception:
                    pass
                try:
                    subprocess.run(
                        ["powershell", "-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \\"CommandLine LIKE '%--headless%'\\" | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5,
                    )
                except Exception:
                    pass
            else:
                for pat in ("chromedriver", "chromium.*--headless", "chrome.*--headless"):
                    try:
                        subprocess.run(["pkill", "-9", "-f", pat], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=4)
                    except Exception:
                        pass
            if (forcar or ram["ram_usada_pct"] >= 80.0) and _tem_su():
                try:
                    subprocess.run(
                        ["su", "-c", "am kill-all 2>/dev/null || true; sync; echo 3 > /proc/sys/vm/drop_caches 2>/dev/null || true"],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        timeout=8,
                    )
                except Exception:
                    pass
            time.sleep(0.4)
            ram = _ram_resumo_sync()
        return ram

    def _montar_chrome_options(self, minimal_lowram: bool = False):
        from selenium.webdriver.chrome.options import Options
        opts = Options()
        opts.add_argument("--headless=new")
        opts.add_argument("--no-sandbox")
        opts.add_argument("--disable-dev-shm-usage")
        opts.add_argument("--disable-gpu")
        opts.add_argument("--disable-gpu-sandbox")
        opts.add_argument("--disable-software-rasterizer")
        opts.add_argument("--disable-blink-features=AutomationControlled")
        opts.add_argument("--disable-features=Translate,OptimizationHints,MediaRouter,BackForwardCache,AcceptCHFrame,HeavyAdIntervention,IsolateOrigins,site-per-process")
        opts.add_argument("--disable-site-isolation-trials")
        opts.add_argument("--renderer-process-limit=1")
        opts.add_argument("--js-flags=--max-old-space-size=160")
        opts.add_argument("--disable-extensions")
        opts.add_argument("--disable-component-update")
        opts.add_argument("--disable-background-networking")
        opts.add_argument("--disable-background-timer-throttling")
        opts.add_argument("--disable-renderer-backgrounding")
        opts.add_argument("--disable-sync")
        opts.add_argument("--metrics-recording-only")
        opts.add_argument("--mute-audio")
        opts.add_argument("--disk-cache-size=16777216")
        opts.add_argument("--media-cache-size=8388608")
        opts.add_argument("--hide-scrollbars")
        opts.add_argument("--lang=pt-BR")
        opts.add_argument("--no-first-run")
        opts.add_argument("--no-default-browser-check")
        opts.add_argument("--password-store=basic")
        opts.add_argument(f"--window-size={self._viewport[0]},{self._viewport[1]}")
        if minimal_lowram:
            opts.add_argument("--no-zygote")
            opts.add_argument("--disable-ipc-flooding-protection")
        try:
            opts.add_experimental_option("excludeSwitches", ["enable-automation"])
            opts.add_experimental_option("useAutomationExtension", False)
        except Exception:
            pass
        if self._profile_mode == "isolated" and self._profile_id:
            perfil_dir = os.path.join(self._profiles_dir, self._profile_id)
            os.makedirs(perfil_dir, exist_ok=True)
            for _lk in ("SingletonLock", "SingletonSocket", "SingletonCookie"):
                try:
                    os.unlink(os.path.join(perfil_dir, _lk))
                except Exception:
                    pass
            opts.add_argument(f"--user-data-dir={perfil_dir}")
        opts.add_experimental_option("prefs", {
            "intl.accept_languages": "pt-BR,pt,en-US,en",
            "profile.default_content_setting_values.notifications": 2,
            "credentials_enable_service": False,
        })
        return opts

    def _novo_driver(self, chrome_bin: str = ""):
        from selenium import webdriver
        from selenium.webdriver.chrome.service import Service

        bins = atualizar_ambiente_webdriver(chrome_bin)
        chrome, driver_bin = bins.get("chrome", ""), bins.get("chromedriver", "")
        if chrome and (driver_bin or IS_WINDOWS or IS_MACOS):
            ram = self._preparar_ram_navegador(forcar=False)
            last_exc = None
            for tentativa in range(2):
                opts = self._montar_chrome_options(minimal_lowram=(tentativa == 1))
                opts.binary_location = chrome
                try:
                    svc = Service(driver_bin) if driver_bin else Service()
                    drv = webdriver.Chrome(service=svc, options=opts)
                    self._aplicar_stealth(drv)
                    drv.set_window_size(*self._viewport)
                    self._engine = "windows-chrome" if IS_WINDOWS else ("macos-chrome" if IS_MACOS else "chromium-local")
                    return drv
                except Exception as exc:
                    last_exc = exc
                    ram = self._preparar_ram_navegador(forcar=True)
                    time.sleep(0.5)
            raise RuntimeError(
                f"Chromium/Chrome falhou ao abrir (RAM livre {ram['ram_disponivel_mb']}/{ram['ram_total_mb']} MB, uso {ram['ram_usada_pct']}%). Detalhe: {last_exc}"
            )

        # Fallback Android Root: usa o Chromium + ChromeDriver dentro do chroot Ubuntu.
        if IS_WINDOWS:
            raise RuntimeError(
                "Google Chrome/Chromium nao encontrado no Windows. Instale com: winget install Google.Chrome (ou defina CHROME_BIN)."
            )
        if IS_MACOS:
            raise RuntimeError(
                "Chrome/Chromium nao encontrado no macOS. Instale com: brew install --cask google-chrome && brew install chromedriver"
            )
        if not _tem_su():
            raise RuntimeError(
                "Chromium/ChromeDriver ausentes neste host. No Termux: pkg install x11-repo && pkg install chromium | No Linux: sudo apt install chromium chromium-driver"
            )
        if self._remote_proc is not None and self._remote_proc.poll() is not None:
            self._remote_proc = None
            self._remote_pronto = False
        if not self._remote_pronto or not self._porta_9515_ativa():
            self._encerrar_remote_proc()
            rc, out = self._probe_chroot()
            if not rc:
                raise RuntimeError(
                    "Chromium/ChromeDriver ausentes e chroot sem navegador. "
                    "No Termux: pkg install x11-repo && pkg install chromium"
                )
            self._chroot_bins = out
            cmd = (
                f"{_prefixo_path()}{bin_chroot()} run ubuntu -- "
                f"{out['driver']} --port=9515 --allowed-ips=127.0.0.1"
            )
            self._remote_proc = subprocess.Popen(
                ["su", "-c", cmd],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=True,
            )
            for _ in range(25):
                if self._porta_9515_ativa():
                    break
                if self._remote_proc.poll() is not None:
                    break
                time.sleep(0.2)
            if not self._porta_9515_ativa():
                self._encerrar_remote_proc()
                raise RuntimeError("ChromeDriver remoto no chroot nao respondeu na porta 9515.")
            self._remote_pronto = True

        opts = self._montar_chrome_options(minimal_lowram=True)
        opts.binary_location = self._chroot_bins["chrome"]
        try:
            drv = webdriver.Remote(command_executor="http://127.0.0.1:9515", options=opts)
        except Exception:
            self._encerrar_remote_proc()
            raise
        self._aplicar_stealth(drv)
        drv.set_window_size(*self._viewport)
        self._engine = "chroot-chromium"
        return drv

    def _probe_chroot(self):
        cmd = (
            f"{_prefixo_path()}{bin_chroot()} run ubuntu -- bash -c "
            "'command -v chromium-browser || command -v chromium; command -v chromedriver'"
        )
        try:
            res = subprocess.run(["su", "-c", cmd], capture_output=True, text=True, timeout=20)
        except Exception:
            return False, {}
        linhas = [l.strip() for l in (res.stdout or "").splitlines() if l.strip()]
        if len(linhas) < 2:
            return False, {}
        return True, {"chrome": linhas[0], "driver": linhas[1]}

    def driver(self, chrome_bin: str = ""):
        global _last_chroot_activity
        _last_chroot_activity = _agora()
        if self._driver is not None and self._vivo(self._driver):
            return self._driver
        with self._criacao:
            if self._driver is not None and self._vivo(self._driver):
                return self._driver
            self._driver = None
            try:
                self._driver = self._novo_driver(chrome_bin)
                logger.info(f"WebDriver pronto ({self._engine})")
            except Exception as exc:
                self._engine = "none"
                raise RuntimeError(f"Falha ao iniciar WebDriver: {exc}") from exc
            return self._driver

    def _sanitizar_profile_id(self, raw_id: Any) -> str:
        limpo = re.sub(r"[^a-zA-Z0-9_-]", "-", str(raw_id or "")).strip("-")
        return (limpo[:48] or "sessao-principal")

    def _aplicar_perfil(self, dados: Dict[str, Any]) -> None:
        req_pmode = str(dados.get("profileMode") or "").strip().lower()
        req_pid = dados.get("profileId")
        if req_pmode not in ("isolated", "shared") and not req_pid:
            return
        next_pmode = "isolated" if (req_pmode == "isolated" or (req_pmode != "shared" and bool(req_pid))) else "shared"
        next_pid = self._sanitizar_profile_id(req_pid) if next_pmode == "isolated" else "default"
        if next_pmode != self._profile_mode or (next_pmode == "isolated" and next_pid != self._profile_id):
            self._profile_mode = next_pmode
            self._profile_id = next_pid
            self.fechar()

    def acao(self, dados: Dict[str, Any]) -> Dict[str, Any]:
        from selenium.webdriver.common.by import By
        from selenium.webdriver.common.keys import Keys
        from selenium.webdriver.common.action_chains import ActionChains

        with self._acao:
            self._aplicar_perfil(dados)
            drv = self.driver()
            acao = (dados.get("acao") or "observe").lower()
            try:
                if acao == "switch_profile":
                    url_alvo = str(dados.get("url") or "").strip()
                    if url_alvo and url_alvo != "about:blank":
                        drv.get(url_alvo)
                        self._esperar_pronto(drv)
                elif acao in ("goto", "observe") and dados.get("url"):
                    drv.get(dados["url"])
                    self._esperar_pronto(drv)
                elif acao == "back":
                    drv.back()
                elif acao == "forward":
                    drv.forward()
                elif acao == "reload":
                    drv.refresh()
                elif acao == "scroll":
                    delta = int(dados.get("deltaY") or 480)
                    drv.execute_script(f"window.scrollBy(0, {delta});")
                elif acao == "scroll_to":
                    seletor = (dados.get("seletor") or "").strip()
                    if seletor:
                        drv.execute_script(
                            "arguments[0].scrollIntoView({block:'center'});",
                            drv.find_element(By.CSS_SELECTOR, seletor),
                        )
                elif acao == "click":
                    handles_antes = list(drv.window_handles)
                    seletor = (dados.get("seletor") or "").strip()
                    if seletor:
                        alvo = drv.find_element(By.CSS_SELECTOR, seletor)
                        try:
                            drv.execute_script("arguments[0].scrollIntoView({block:'center',inline:'nearest'});", alvo)
                        except Exception:
                            pass
                        try:
                            alvo.click()
                        except Exception:
                            drv.execute_script("arguments[0].click();", alvo)
                    else:
                        x, y = int(dados.get("x") or 0), int(dados.get("y") or 0)
                        drv.execute_script(
                            "const el=document.elementFromPoint(arguments[0],arguments[1]);"
                            "if(el){el.focus();el.click();}",
                            x, y,
                        )
                    time.sleep(0.5)
                    handles_depois = list(drv.window_handles)
                    if len(handles_depois) > len(handles_antes):
                        novas = [h for h in handles_depois if h not in handles_antes]
                        drv.switch_to.window(novas[-1] if novas else handles_depois[-1])
                elif acao == "type":
                    texto = str(dados.get("texto") or "")
                    seletor = (dados.get("seletor") or "").strip()
                    if seletor:
                        el = drv.find_element(By.CSS_SELECTOR, seletor)
                        el.click()
                        el.clear()
                        el.send_keys(texto)
                        if dados.get("submit"):
                            el.send_keys(Keys.RETURN)
                    else:
                        acoes = ActionChains(drv)
                        acoes.send_keys(texto)
                        if dados.get("submit"):
                            acoes.send_keys(Keys.RETURN)
                        acoes.perform()
                elif acao == "hover":
                    seletor = (dados.get("seletor") or "").strip()
                    if seletor:
                        ActionChains(drv).move_to_element(
                            drv.find_element(By.CSS_SELECTOR, seletor)
                        ).perform()
                elif acao == "key":
                    codigo = str(dados.get("codigo") or dados.get("key") or "")
                    tecla = getattr(Keys, codigo.upper(), None) or codigo
                    drv.switch_to.active_element.send_keys(tecla)
                elif acao == "switch_tab":
                    indice = int(dados.get("indice") or 0)
                    abas = drv.window_handles
                    if 0 <= indice < len(abas):
                        drv.switch_to.window(abas[indice])
                elif acao == "close_tab":
                    if len(drv.window_handles) > 1:
                        drv.close()
                        drv.switch_to.window(drv.window_handles[0])
                    else:
                        drv.get("about:blank")
                elif acao == "new_tab":
                    drv.execute_script("window.open('about:blank','_blank');")
                    drv.switch_to.window(drv.window_handles[-1])
                    nova_url = str(dados.get("url") or "").strip()
                    if nova_url and nova_url != "about:blank":
                        drv.get(nova_url)
                elif acao == "viewport":
                    largura = int(dados["largura"]) if dados.get("largura") is not None else self._viewport[0]
                    altura = int(dados["altura"]) if dados.get("altura") is not None else self._viewport[1]
                    self._viewport = (largura, altura)
                    drv.set_window_size(largura, altura)
                elif acao == "pdf":
                    dados_pdf = drv.execute_cdp_cmd("Page.printToPDF", {"printBackground": True})
                    return {"ok": True, "pdf": dados_pdf.get("data", ""), "engine": self._engine}
                elif acao == "reset":
                    self.fechar()
                    drv = self.driver()
                elif acao == "execute":
                    script = str(dados.get("script") or "")
                    return {"ok": True, "resultado": drv.execute_script(script), "engine": self._engine}
                elif acao == "extract_study":
                    drv.set_script_timeout(12)
                    study_data = drv.execute_async_script(_JS_EXTRACT_STUDY)
                    return {"ok": True, "study": study_data, "engine": self._engine}
            except Exception as exc:
                try:
                    frame_err = self.capturar()
                except Exception:
                    frame_err = {}
                return {"ok": False, "erro": str(exc), "engine": self._engine, "frame": frame_err}

            if acao in ("goto", "observe", "click", "back", "forward", "reload", "switch_tab", "close_tab"):
                self._esperar_pronto(drv, 6.0)
            self._contador += 1
            return {"ok": True, "frame": self.capturar(), "engine": self._engine}

    def _esperar_pronto(self, drv, teto: float = 8.0) -> None:
        limite = _agora() + teto
        try:
            while _agora() < limite:
                if drv.execute_script("return document.readyState") == "complete":
                    break
                time.sleep(0.15)
        except Exception:
            pass
        time.sleep(0.25)

    def capturar(self) -> Dict[str, Any]:
        """Captura tela + DOM. Comprime em JPEG se Pillow estiver disponivel."""
        with self._captura:
            drv = self.driver()
            bruto = drv.get_screenshot_as_png()
            meta = drv.execute_script(_JS_DOM)
            imagem, mime = _comprimir_frame(bruto)
            digest = hashlib.md5(imagem).hexdigest()
            mudou = digest != self._ultimo_hash
            self._ultimo_hash = digest
            try:
                tabs_count = len(drv.window_handles)
            except Exception:
                tabs_count = 1
            frame = {
                "url": meta.get("url", ""),
                "title": meta.get("title", ""),
                "imageBase64": base64.b64encode(imagem).decode("ascii"),
                "imageMime": mime,
                "imageBytes": len(imagem),
                "textSnippet": meta.get("textSnippet", ""),
                "elements": meta.get("elements", []),
                "formFields": meta.get("formFields", []),
                "viewportWidth": meta.get("viewportWidth", self._viewport[0]),
                "viewportHeight": meta.get("viewportHeight", self._viewport[1]),
                "scrollY": meta.get("scrollY", 0),
                "docHeight": meta.get("docHeight", 0),
                "tabsCount": tabs_count,
                "engine": self._engine,
                "profileId": self._profile_id,
                "profileMode": self._profile_mode,
                "seq": self._contador,
                "mudou": mudou,
                "timestamp": int(time.time() * 1000),
            }
            self._ultimo_frame = frame
            return frame

    def ultimo_frame(self) -> Dict[str, Any]:
        return self._ultimo_frame or {}

    def fechar(self) -> None:
        with self._criacao:
            if self._driver is not None:
                try:
                    self._driver.quit()
                except Exception:
                    pass
            self._driver = None
            self._encerrar_remote_proc()
            self._engine = "none"
            self._ultimo_hash = ""


_JS_DOM = """
const els = [];
const nodes = document.querySelectorAll('a,button,input,textarea,select,[role="button"],[onclick]');
let i = 0;
for (const el of nodes) {
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) continue;
  if (r.bottom < 0 || r.top > window.innerHeight) continue;
  const txt = (el.innerText || el.value || el.getAttribute('aria-label') || el.placeholder || '').trim().slice(0,80);
  const tag = el.tagName.toLowerCase();
  let sel = tag;
  if (el.id) sel = '#' + el.id;
  else if (el.name) sel = tag + '[name="' + el.name.replace(/"/g,'') + '"]';
  els.push({index:i++, tag:tag, text:txt || tag, placeholder:el.placeholder||'',
            href:el.href||'', type:el.type||'', selector:sel,
            x:Math.round(r.left+r.width/2), y:Math.round(r.top+r.height/2),
            width:Math.round(r.width), height:Math.round(r.height)});
  if (els.length >= 60) break;
}
const campos = [];
for (const el of document.querySelectorAll('input,textarea,select')) {
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) continue;
  campos.push({nome: el.name||'', tipo: el.type||el.tagName.toLowerCase(),
               valor: (el.value||'').slice(0,120), placeholder: el.placeholder||'',
               rotulo: (el.labels && el.labels[0] ? el.labels[0].innerText : '').slice(0,60)});
}
return {
  url: location.href,
  title: document.title || '',
  textSnippet: ((document.body && document.body.innerText) || '').replace(/\\\\s+/g,' ').trim().slice(0,4000),
  elements: els,
  formFields: campos.slice(0,40),
  viewportWidth: window.innerWidth,
  viewportHeight: window.innerHeight,
  scrollY: Math.round(window.scrollY),
  docHeight: Math.round(document.body ? document.body.scrollHeight : 0)
};
"""


_JS_EXTRACT_STUDY = """
const done = arguments[arguments.length - 1];
(async () => {
  const cleanSpaces = (s) => String(s || '').replace(/\\\\s+/g, ' ').trim();
  const parseVttOrSrt = (raw) => {
    const lines = String(raw || '').split(/\\\\r?\\\\n/);
    const out = [];
    for (const line of lines) {
      const t = line.trim();
      if (!t || t === 'WEBVTT' || t.startsWith('NOTE') || /^\\\\d+$/.test(t) || t.includes('-->')) continue;
      const stripped = t.replace(/<[^>]+>/g, '').trim();
      if (stripped && out[out.length - 1] !== stripped) out.push(stripped);
    }
    return out.join(' ').slice(0, 12000);
  };
  const docs = [document];
  let iframeCount = 0;
  try {
    for (const ifr of document.querySelectorAll('iframe')) {
      iframeCount++;
      try { if (ifr.contentDocument && ifr.contentDocument.body) docs.push(ifr.contentDocument); } catch (e) {}
    }
  } catch (e) {}
  const headings = [], textBlocks = [], videos = [], materials = [], captionChunks = [];
  const seenUrls = new Set();
  for (const doc of docs) {
    try {
      for (const h of doc.querySelectorAll('h1, h2, h3, h4')) {
        const txt = cleanSpaces(h.innerText);
        if (txt && txt.length > 2 && !headings.includes(txt)) headings.push(txt.slice(0, 180));
        if (headings.length >= 30) break;
      }
      const mainEl = doc.querySelector('main, article, [role="main"], .course-content, .lesson-content, #content') || doc.body;
      if (mainEl) {
        const bodyTxt = cleanSpaces(mainEl.innerText);
        if (bodyTxt) textBlocks.push(bodyTxt);
      }
      for (const capEl of doc.querySelectorAll('[class*="transcript"], [class*="caption"], [class*="legenda"], [data-purpose="transcript"]')) {
        const cTxt = cleanSpaces(capEl.innerText);
        if (cTxt && cTxt.length > 20) captionChunks.push(cTxt.slice(0, 8000));
      }
      for (const v of doc.querySelectorAll('video')) {
        const tracks = [];
        let vSrc = v.currentSrc || v.src || '';
        if (!vSrc) { const sEl = v.querySelector('source'); if (sEl) vSrc = sEl.src || ''; }
        let trackTranscript = '';
        for (const tr of v.querySelectorAll('track')) {
          const tSrc = tr.src || '';
          tracks.push({ label: tr.label || 'Legenda', lang: tr.srclang || '', src: tSrc, kind: tr.kind || 'captions' });
          if (tSrc && !trackTranscript) {
            try {
              const resp = await fetch(tSrc, { credentials: 'include' });
              if (resp.ok) trackTranscript = parseVttOrSrt(await resp.text());
            } catch (e) {}
          }
        }
        if (trackTranscript) captionChunks.push(trackTranscript);
        videos.push({ kind: 'video', title: v.getAttribute('title') || v.getAttribute('aria-label') || 'Player de Vídeo HTML5', src: vSrc || '(stream incorporado)', platform: 'HTML5 Video', tracks, transcriptText: trackTranscript });
      }
      for (const ifr of doc.querySelectorAll('iframe')) {
        const src = ifr.src || '';
        if (!src || src.startsWith('about:') || src.startsWith('javascript:')) continue;
        const low = src.toLowerCase();
        let platform = 'Iframe Incorporado';
        if (low.includes('youtube.com') || low.includes('youtu.be')) platform = 'YouTube';
        else if (low.includes('vimeo.com')) platform = 'Vimeo';
        else if (low.includes('pandavideo')) platform = 'Panda Video';
        else if (low.includes('kaltura')) platform = 'Kaltura';
        else if (low.includes('echo360')) platform = 'Echo360';
        else if (low.includes('mediasite')) platform = 'Mediasite';
        else if (low.includes('drive.google')) platform = 'Google Drive';
        else if (low.includes('onedrive') || low.includes('sharepoint')) platform = 'OneDrive / SharePoint';
        else if (low.includes('blackboard') || low.includes('cruzeirodosul') || low.includes('scorm') || low.includes('player') || low.includes('video')) platform = 'Portal / Player AVA';
        else continue;
        videos.push({ kind: 'iframe', title: ifr.title || ('Vídeo ' + platform), src, platform, tracks: [], transcriptText: '' });
      }
      for (const a of doc.querySelectorAll('a[href]')) {
        const href = a.href || '';
        if (!href || href.startsWith('javascript:') || seenUrls.has(href)) continue;
        const label = cleanSpaces(a.innerText || a.getAttribute('title') || a.getAttribute('aria-label') || '');
        const lowHref = href.toLowerCase(), lowLbl = label.toLowerCase();
        let kind = '';
        if (lowHref.includes('.pdf') || lowLbl.includes('pdf') || lowLbl.includes('apostila') || lowLbl.includes('ebook')) kind = 'pdf';
        else if (lowHref.includes('.ppt') || lowLbl.includes('slide')) kind = 'slides';
        else if (lowHref.includes('.doc') || lowLbl.includes('atividade') || lowLbl.includes('ementa') || lowLbl.includes('roteiro')) kind = 'doc';
        else if (lowLbl.includes('material') || lowLbl.includes('baixar') || lowLbl.includes('download') || lowLbl.includes('complementar')) kind = 'link';
        if (kind) { seenUrls.add(href); materials.push({ title: label || href.split('/').pop() || 'Material', url: href, kind }); if (materials.length >= 40) break; }
      }
    } catch (e) {}
  }
  const fullText = textBlocks.join('\\\\n\\\\n').slice(0, 24000);
  const words = fullText ? fullText.split(/\\\\s+/).filter(Boolean).length : 0;
  done({ url: window.location.href, title: document.title || '', extractedAt: Date.now(), wordCount: words, headings, fullText, videos: videos.slice(0, 20), captionsText: captionChunks.join('\\\\n\\\\n').slice(0, 16000), materials, iframeCount });
})().catch((err) => done({ error: String(err) }));
"""


def _comprimir_frame(png: bytes) -> tuple:
    if Image is None or FRAME_FORMAT != "jpeg":
        return png, "image/png"
    try:
        img = Image.open(io.BytesIO(png)).convert("RGB")
        if img.width > 900:
            img = img.resize((900, int(img.height * 900 / img.width)))
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=FRAME_QUALITY, optimize=True)
        return buf.getvalue(), "image/jpeg"
    except Exception:
        return png, "image/png"


navegador = Navegador()


# ==============================================================================
# TELEMETRIA (com cache e trava async)
# ==============================================================================
_telemetria_cache: Dict[str, Any] = {}
_telemetria_time = 0.0
_telemetria_lock = asyncio.Lock()


_win_tel_cache: Dict[str, Any] = {"ts": 0.0, "data": {}}


def _listar_discos_windows_ctypes() -> List[Dict[str, Any]]:
    discos: List[Dict[str, Any]] = []
    if not IS_WINDOWS:
        return discos
    try:
        bitmask = int(ctypes.windll.kernel32.GetLogicalDrives())  # type: ignore[attr-defined]
    except Exception:
        return discos
    tipo_map = {2: "Removivel", 3: "Local", 4: "Rede"}
    for idx in range(26):
        if not (bitmask & (1 << idx)):
            continue
        letra = chr(65 + idx)
        raiz = f"{letra}:\\\\"
        try:
            dt = int(ctypes.windll.kernel32.GetDriveTypeW(ctypes.c_wchar_p(raiz)))  # type: ignore[attr-defined]
        except Exception:
            dt = 3
        if dt not in (2, 3, 4):
            continue
        try:
            du = shutil.disk_usage(raiz)
            if du.total <= 0:
                continue
            total_gb = round(du.total / (1024.0 ** 3), 2)
            livre_gb = round(du.free / (1024.0 ** 3), 2)
            usado_gb = round(max(0, du.total - du.free) / (1024.0 ** 3), 2)
            uso_pct = round((usado_gb / total_gb) * 100.0, 1) if total_gb > 0 else 0.0
            discos.append(
                {
                    "unidade": f"{letra}:",
                    "rotulo": "",
                    "livre_gb": livre_gb,
                    "total_gb": total_gb,
                    "usado_gb": usado_gb,
                    "uso_pct": uso_pct,
                    "sistema_arquivos": "",
                    "tipo": tipo_map.get(dt, "Local"),
                }
            )
        except Exception:
            continue
    return discos


def _encontrar_nvidia_smi_windows() -> Optional[str]:
    cand = shutil.which("nvidia-smi", path=os.pathsep.join(_caminhos_path()))
    if cand and os.path.isfile(cand):
        return cand
    for p in (
        os.path.join(os.environ.get("ProgramFiles", r"C:\\Program Files"), "NVIDIA Corporation", "NVSMI", "nvidia-smi.exe"),
        os.path.join(os.environ.get("SystemRoot", r"C:\\Windows"), "System32", "nvidia-smi.exe"),
    ):
        if os.path.isfile(p):
            return p
    return None


async def coletar_telemetria(forcar: bool = False) -> Dict[str, Any]:
    global _telemetria_cache, _telemetria_time
    async with _telemetria_lock:
        if not forcar and _telemetria_cache and (_agora() - _telemetria_time) < 2.5:
            return _telemetria_cache

        dados: Dict[str, Any] = {"timestamp": time.strftime("%Y-%m-%d %H:%M:%S")}
        ram_snap = _ram_resumo_sync()
        if ram_snap.get("ram_total_mb", 0) > 0:
            dados["ram_total_mb"] = ram_snap["ram_total_mb"]
            dados["ram_disponivel_mb"] = ram_snap["ram_disponivel_mb"]
            dados["ram_usada_pct"] = ram_snap["ram_usada_pct"]

        temps: Dict[str, float] = {}
        fontes_temp: List[str] = []
        if not IS_WINDOWS and not IS_MACOS:
            try:
                for z in sorted(_glob.glob("/sys/class/thermal/thermal_zone*")):
                    tf, vf = os.path.join(z, "type"), os.path.join(z, "temp")
                    if os.path.isfile(tf) and os.path.isfile(vf):
                        try:
                            nome = open(tf, "r", errors="ignore").read().strip()
                            v = float(open(vf, "r", errors="ignore").read().strip())
                            if nome:
                                temps[nome] = round(v / 1000.0 if v > 200 else v, 1)
                        except Exception:
                            pass
            except Exception:
                pass
            if not temps and _tem_su():
                script_term = (
                    'for z in /sys/class/thermal/thermal_zone*; do '
                    'if [ -f "$z/type" ] && [ -f "$z/temp" ]; then '
                    'echo "$(cat $z/type):$(cat $z/temp)"; fi; done'
                )
                rc_t, out_t = await rodar_argv(["su", "-c", _prefixo_path() + script_term], timeout=6)
                if rc_t == 0:
                    for linha in (out_t or "").splitlines():
                        if ":" not in linha:
                            continue
                        nome, valor = linha.split(":", 1)
                        try:
                            v = float(valor.strip())
                            temps[nome.strip()] = round(v / 1000.0 if v > 200 else v, 1)
                        except ValueError:
                            pass
            if temps:
                fontes_temp.append("sysfs_thermal")

        if IS_WINDOWS:
            is_admin = _testar_root_real_sync()
            dados["admin_elevado"] = is_admin
            discos_map: Dict[str, Dict[str, Any]] = {
                d["unidade"]: d for d in _listar_discos_windows_ctypes()
            }

            wt: Dict[str, Any] = {}
            agora_w = _agora()
            if not forcar and _win_tel_cache["data"] and (agora_w - float(_win_tel_cache["ts"] or 0.0)) < 8.0:
                wt = dict(_win_tel_cache["data"])
            else:
                try:
                    ps_win_tel = (
                        "$ProgressPreference = 'SilentlyContinue'; "
                        "$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus; "
                        "$procs = @(Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue); "
                        "$c = ($procs | Measure-Object -Property LoadPercentage -Average | Select-Object -ExpandProperty Average); "
                        "$cpuName = ($procs | Select-Object -First 1 -ExpandProperty Name); "
                        "$gpus = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Where-Object { $_.Name } | Select-Object -ExpandProperty Name); "
                        "$vols = @(Get-CimInstance Win32_LogicalDisk -ErrorAction SilentlyContinue | Where-Object { $_.Size -gt 0 } | ForEach-Object { @{ u = $_.DeviceID; label = $_.VolumeName; fs = $_.FileSystem; dt = [int]$_.DriveType; freeB = [int64]$_.FreeSpace; sizeB = [int64]$_.Size } }); "
                        "$temps = @(); "
                        "foreach ($ns in @('root\\\\LibreHardwareMonitor','root\\\\OpenHardwareMonitor')) { "
                        "  try { Get-CimInstance -Namespace $ns -ClassName Sensor -ErrorAction Stop | Where-Object { $_.SensorType -eq 'Temperature' -and $_.Value -gt 0 -and $_.Value -lt 130 } | ForEach-Object { "
                        "    $sn = ($_.Name -replace '[^a-zA-Z0-9_.-]','_'); $temps += @{ src = ($ns.Split('\\\\')[1]); name = $sn; val = [math]::Round([double]$_.Value, 1) } "
                        "  } } catch {} "
                        "}; "
                        "try { Get-CimInstance -Namespace root\\\\CIMV2 -ClassName Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction Stop | ForEach-Object { "
                        "  $raw = [double]$_.Temperature; $cv = if ($raw -gt 2000) { ($raw - 2732) / 10.0 } elseif ($raw -gt 200) { $raw - 273.15 } else { $raw }; "
                        "  if ($cv -gt 0 -and $cv -lt 130) { $sn = ($_.Name -replace '[^a-zA-Z0-9_.-]','_'); $temps += @{ src = 'Win32ThermalPerf'; name = ('tz_' + $sn); val = [math]::Round($cv, 1) } } "
                        "} } catch {}; "
                        "try { Get-CimInstance -Namespace root\\\\WMI -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop | ForEach-Object { "
                        "  $cv = ([double]$_.CurrentTemperature - 2732) / 10.0; "
                        "  if ($cv -gt 0 -and $cv -lt 130) { $sn = ($_.InstanceName -replace '[^a-zA-Z0-9_.-]','_'); $temps += @{ src = 'ACPI_WMI'; name = ('acpi_' + $sn); val = [math]::Round($cv, 1) } } "
                        "} } catch {}; "
                        "try { Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object { "
                        "  $dn = $_.FriendlyName; $sr = $_ | Get-StorageReliabilityCounter -ErrorAction SilentlyContinue; "
                        "  if ($sr -and $sr.Temperature -gt 0 -and $sr.Temperature -lt 120) { $sn = ($dn -replace '[^a-zA-Z0-9_.-]','_'); $temps += @{ src = 'StorageReliability'; name = ('disk_' + $sn); val = [math]::Round([double]$sr.Temperature, 1) } } "
                        "} } catch {}; "
                        "@{ bat = if($b){@{pct=$b.EstimatedChargeRemaining;st=$b.BatteryStatus}}else{$null}; cpu = $c; cpuName = $cpuName; gpus = $gpus; vols = $vols; temps = $temps } | ConvertTo-Json -Depth 4 -Compress"
                    )
                    rc_wt, out_wt = await rodar_argv(["powershell", "-NoProfile", "-Command", ps_win_tel], timeout=7)
                    if rc_wt == 0 and out_wt.strip().startswith("{"):
                        wt = json.loads(out_wt.strip())
                        _win_tel_cache["ts"] = agora_w
                        _win_tel_cache["data"] = dict(wt)
                except Exception:
                    wt = dict(_win_tel_cache["data"]) if _win_tel_cache["data"] else {}

            nv_smi = _encontrar_nvidia_smi_windows()
            if nv_smi:
                try:
                    rc_nv, out_nv = await rodar_argv(
                        [
                            nv_smi,
                            "--query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total",
                            "--format=csv,noheader,nounits",
                        ],
                        timeout=4,
                    )
                    if rc_nv == 0 and out_nv.strip():
                        for g_idx, g_ln in enumerate(out_nv.strip().splitlines()):
                            cols = [c.strip() for c in g_ln.split(",")]
                            if len(cols) >= 2:
                                try:
                                    t_gpu = float(cols[1])
                                    if 0.0 < t_gpu < 130.0:
                                        chave = "gpu_nvidia" if g_idx == 0 else f"gpu_nvidia_{g_idx}"
                                        temps[chave] = round(t_gpu, 1)
                                        if "nvidia-smi" not in fontes_temp:
                                            fontes_temp.append("nvidia-smi")
                                except ValueError:
                                    pass
                except Exception:
                    pass

            bat_obj = wt.get("bat")
            if isinstance(bat_obj, dict) and bat_obj.get("pct") is not None:
                st_code = int(bat_obj.get("st") or 0)
                st_txt = "Carregando / AC" if st_code in (2, 6, 7, 8, 9) else "Bateria"
                dados["bateria"] = f"{bat_obj['pct']}% ({st_txt})"
            if wt.get("cpu") is not None:
                try:
                    cpu_val = round(float(wt["cpu"]), 1)
                    dados["cpu_uso_pct"] = cpu_val
                    dados["carga"] = [round(cpu_val / 100.0, 2)]
                except Exception:
                    pass
            if wt.get("cpuName"):
                dados["cpu_modelo"] = str(wt["cpuName"]).strip()
            raw_gpus = wt.get("gpus")
            if isinstance(raw_gpus, str) and raw_gpus.strip():
                dados["gpus"] = [raw_gpus.strip()]
            elif isinstance(raw_gpus, list):
                dados["gpus"] = [str(g).strip() for g in raw_gpus if str(g).strip()]

            raw_temps = wt.get("temps")
            if isinstance(raw_temps, dict):
                raw_temps = [raw_temps]
            if isinstance(raw_temps, list):
                for item in raw_temps:
                    if not isinstance(item, dict):
                        continue
                    nome_t = str(item.get("name") or "").strip() or "sensor"
                    src_t = str(item.get("src") or "").strip()
                    try:
                        val_t = round(float(item.get("val")), 1)
                    except Exception:
                        continue
                    if 0.0 < val_t < 130.0:
                        if nome_t in temps and temps[nome_t] != val_t:
                            nome_t = f"{src_t}_{nome_t}" if src_t else nome_t
                        temps[nome_t] = val_t
                        if src_t and src_t not in fontes_temp:
                            fontes_temp.append(src_t)

            tipo_map_ps = {2: "Removivel", 3: "Local", 4: "Rede"}
            raw_vols = wt.get("vols")
            if isinstance(raw_vols, dict):
                raw_vols = [raw_vols]
            if isinstance(raw_vols, list):
                for v in raw_vols:
                    if not isinstance(v, dict):
                        continue
                    u = str(v.get("u") or "").strip().upper()
                    if not u:
                        continue
                    size_b = int(v.get("sizeB") or 0)
                    free_b = int(v.get("freeB") or 0)
                    if size_b <= 0:
                        continue
                    total_gb = round(size_b / (1024.0 ** 3), 2)
                    livre_gb = round(free_b / (1024.0 ** 3), 2)
                    usado_gb = round(max(0, size_b - free_b) / (1024.0 ** 3), 2)
                    uso_pct = round((usado_gb / total_gb) * 100.0, 1) if total_gb > 0 else 0.0
                    prev = discos_map.get(u, {})
                    discos_map[u] = {
                        "unidade": u,
                        "rotulo": str(v.get("label") or prev.get("rotulo") or "").strip(),
                        "livre_gb": prev.get("livre_gb", livre_gb),
                        "total_gb": prev.get("total_gb", total_gb),
                        "usado_gb": prev.get("usado_gb", usado_gb),
                        "uso_pct": prev.get("uso_pct", uso_pct),
                        "sistema_arquivos": str(v.get("fs") or prev.get("sistema_arquivos") or "").strip(),
                        "tipo": tipo_map_ps.get(int(v.get("dt") or 3), prev.get("tipo") or "Local"),
                    }

            discos_ordenados = [discos_map[k] for k in sorted(discos_map.keys())]
            if discos_ordenados:
                dados["discos"] = discos_ordenados
                dados["disco_livre"] = " | ".join(
                    f"{d['unidade']} {d['livre_gb']}/{d['total_gb']} GB" for d in discos_ordenados
                )

            if fontes_temp:
                dados["temperaturas_fonte"] = fontes_temp
            if not temps:
                dados["sensores_status"] = (
                    "Nenhum sensor de temperatura exposto via WMI/ACPI ou nvidia-smi neste Windows"
                    + ("" if is_admin else " (rodando sem privilegio de Administrador)")
                    + ". Para expor CPU/placa-mae no Windows, execute o servidor como Administrador ou mantenha LibreHardwareMonitor/OpenHardwareMonitor aberto."
                )

            if "bateria" not in dados:
                dados["bateria"] = "Energia AC (Desktop)"
            try:
                ms_up = int(ctypes.windll.kernel32.GetTickCount64())  # type: ignore[attr-defined]
                secs = ms_up // 1000
                dados["uptime"] = f"{secs // 3600}h {(secs % 3600) // 60}m"
            except Exception:
                pass
        elif IS_MACOS:
            try:
                rc_pm, out_pm = await rodar_argv(["pmset", "-g", "batt"], timeout=4)
                m_pm = re.search(r"(\\d+)%;\\s*([^;\\n]+)", out_pm or "")
                if rc_pm == 0 and m_pm:
                    dados["bateria"] = f"{m_pm.group(1)}% ({m_pm.group(2).strip()})"
            except Exception:
                pass
            try:
                rc_bt, out_bt = await rodar_argv(["sysctl", "-n", "kern.boottime"], timeout=3)
                m_bt = re.search(r"sec\\s*=\\s*(\\d+)", out_bt or "")
                if rc_bt == 0 and m_bt:
                    secs = max(0, int(_agora()) - int(m_bt.group(1)))
                    dados["uptime"] = f"{secs // 3600}h {(secs % 3600) // 60}m"
            except Exception:
                pass
        else:
            try:
                cap_p = "/sys/class/power_supply/battery/capacity"
                st_p = "/sys/class/power_supply/battery/status"
                if os.path.isfile(cap_p) and os.path.isfile(st_p):
                    cap = open(cap_p, "r", errors="ignore").read().strip()
                    st_b = open(st_p, "r", errors="ignore").read().strip()
                    if cap:
                        dados["bateria"] = f"{cap}% ({st_b})"
            except Exception:
                pass
            if "bateria" not in dados and shutil.which("termux-battery-status"):
                rc_tb, out_tb = await rodar_argv(["termux-battery-status"], timeout=4)
                if rc_tb == 0 and out_tb.strip().startswith("{"):
                    try:
                        bat = json.loads(out_tb.strip())
                        dados["bateria"] = f"{bat.get('percentage', '?')}% ({bat.get('status', '')})"
                    except Exception:
                        pass
            if "bateria" not in dados and _tem_su():
                rc_b, out_b = await rodar_argv(
                    ["su", "-c", "cat /sys/class/power_supply/battery/capacity /sys/class/power_supply/battery/status"],
                    timeout=5,
                )
                if rc_b == 0 and out_b.strip():
                    partes = out_b.strip().splitlines()
                    if len(partes) >= 2:
                        dados["bateria"] = f"{partes[0].strip()}% ({partes[1].strip()})"
            try:
                with open("/proc/uptime") as f:
                    secs = int(float(f.read().split()[0]))
                dados["uptime"] = f"{secs // 3600}h {(secs % 3600) // 60}m"
            except Exception:
                pass

        dados["temperaturas_celsius"] = temps

        if "disco_livre" not in dados:
            try:
                du = shutil.disk_usage(BASE_DIR)
                dados["disco_livre"] = f"{round(du.free / 1024**3, 2)} GB / {round(du.total / 1024**3, 2)} GB"
            except Exception:
                pass
        if "carga" not in dados and hasattr(os, "getloadavg"):
            try:
                dados["carga"] = [round(x, 2) for x in os.getloadavg()]
            except Exception:
                pass

        dados["host_profile"] = await asyncio.to_thread(detectar_perfil_ambiente)
        if str(dados["host_profile"].get("osType", "")).startswith("android"):
            dados["chroot_ubuntu"] = "Ativo" if await chroot_status(usar_cache=True) else "Em Standby"
        dados["runtimes"] = await asyncio.to_thread(detectar_runtimes, False)
        dados["navegador"] = navegador.engine
        dados["jobs_pendentes"] = len(await db_query("SELECT id FROM jobs WHERE status='PENDING'"))
        dados["jobs_rodando"] = len(await db_query("SELECT id FROM jobs WHERE status='RUNNING'"))
        if _signal9_live_summary:
            dados["signal9_guard"] = dict(_signal9_live_summary)
        else:
            s9 = await coletar_saude_signal9(profundo=False)
            dados["signal9_guard"] = {
                "risco": s9.get("risco", "nominal"),
                "termux_subprocs": s9.get("termux_subprocs", 0),
                "phantom_killer_ativo": s9.get("phantom_killer_ativo"),
                "bateria_whitelist": s9.get("bateria_whitelist"),
                "wake_lock": s9.get("wake_lock_ativo", False),
                "oom_score_adj": s9.get("oom_score_adj"),
                "root": s9.get("root", False),
                "acoes_preventivas": _signal9_actions_count,
                "alerta_resumo": (s9.get("riscos") or [None])[0],
            }
        _telemetria_cache, _telemetria_time = dados, _agora()
        return dados


_PROCESSOS_PROTEGIDOS = {
    "init",
    "systemd",
    "zygote",
    "zygote64",
    "webview_zygote",
    "system_server",
    "surfaceflinger",
    "servicemanager",
    "hwservicemanager",
    "vndservicemanager",
    "ueventd",
    "vold",
    "lmkd",
    "logd",
    "netd",
    "adbd",
    "kthreadd",
    "sshd",
    "tmux",
    "wpa_supplicant",
    "healthd",
    "keystore2",
    "installd",
    "storaged",
    "gatekeeperd",
    "audioserver",
    "cameraserver",
    "mediaserver",
    "media.codec",
    "rild",
    "tombstoned",
    "statsd",
    "traced",
    "dockerd",
    "containerd",
    "svchost",
    "svchost.exe",
    "csrss",
    "csrss.exe",
    "wininit",
    "wininit.exe",
    "lsass",
    "lsass.exe",
    "services",
    "services.exe",
    "smss",
    "smss.exe",
    "system",
    "explorer",
    "explorer.exe",
    "com.termux",
    "com.android.systemui",
    "com.android.phone",
    "com.android.networkstack",
    "com.android.providers.telephony",
}
_PROTECTED_CMD_TOKENS = (
    "servidor_a30",
    "start_a30",
    "subir_tudo_a30",
    "_a30_app_supervisor",
    "_a30_tun_supervisor",
    "a30_browser_daemon",
    "start_app.sh",
    "server.ts",
    "server.mjs",
    "server.js",
    "a30-command-app",
    "cloudflared",
    "com.termux",
    "sshd",
    "tmux",
    "tor -f",
    "tor --runasdaemon",
)
_ANDROID_PKG_RE = re.compile(r"^[a-zA-Z0-9_]+(?:\\.[a-zA-Z0-9_]+)+$")
_ENXUTO_ESSENCIAIS_ANDROID = {
    "com.termux",
    "com.android.systemui",
    "com.android.phone",
    "com.android.settings",
    "com.android.networkstack",
    "com.android.wifi",
    "com.android.providers.telephony",
    "com.android.providers.settings",
    "com.android.providers.media",
    "com.android.providers.downloads",
    "com.android.shell",
    "com.sec.android.app.launcher",
    "com.samsung.android.honeyboard",
    "com.google.android.inputmethod.latin",
}
_ENXUTO_GMS_PAUSAVEIS = [
    "com.google.android.gms",
    "com.android.vending",
    "com.google.android.gsf",
    "com.google.android.googlequicksearchbox",
    "com.google.android.apps.wellbeing",
    "com.google.android.partnersetup",
    "com.samsung.android.bixby.agent",
    "com.samsung.android.app.spage",
    "com.samsung.android.game.gos",
    "com.samsung.android.forest",
    "com.samsung.android.scloud",
    "com.samsung.android.mdx",
    "com.samsung.android.app.routines",
]
_FRIENDLY_PROCESS_LABELS = {
    "com.google.android.gms": "Google Play Services (GMS)",
    "com.google.android.gsf": "Google Services Framework",
    "com.android.vending": "Google Play Store",
    "com.google.android.googlequicksearchbox": "Google App / Assistente",
    "com.google.android.apps.wellbeing": "Bem-Estar Digital",
    "com.google.android.partnersetup": "Google Partner Setup",
    "com.samsung.android.bixby.agent": "Samsung Bixby",
    "com.samsung.android.app.spage": "Samsung Free / Briefing",
    "com.samsung.android.game.gos": "Samsung Game Optimizing (GOS)",
    "com.samsung.android.forest": "Samsung Bem-Estar",
    "com.samsung.android.scloud": "Samsung Cloud",
    "com.samsung.android.mdx": "Vincular ao Windows (MDX)",
    "com.samsung.android.app.routines": "Modos e Rotinas Samsung",
    "com.whatsapp": "WhatsApp",
    "org.telegram.messenger": "Telegram",
    "com.android.chrome": "Google Chrome (App)",
    "com.sec.android.app.sbrowser": "Samsung Internet",
    "com.termux": "Termux (App Principal)",
    "com.android.systemui": "Interface do Sistema (SystemUI)",
}


def _ram_resumo_sync() -> Dict[str, Any]:
    total_kb = 0
    livre_kb = 0
    if os.name == "nt":
        try:
            class _MEMSTAT(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("sullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]
            st = _MEMSTAT()
            st.dwLength = ctypes.sizeof(_MEMSTAT)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):  # type: ignore[attr-defined]
                total_kb = int(st.ullTotalPhys // 1024)
                livre_kb = int(st.ullAvailPhys // 1024)
        except Exception:
            pass
    elif IS_MACOS:
        try:
            rm = subprocess.run(["sysctl", "-n", "hw.memsize"], capture_output=True, text=True, timeout=3)
            if rm.returncode == 0 and rm.stdout.strip().isdigit():
                total_kb = int(rm.stdout.strip()) // 1024
            rv = subprocess.run(["vm_stat"], capture_output=True, text=True, timeout=3)
            if rv.returncode == 0:
                m_ps = re.search(r"page size of (\\d+) bytes", rv.stdout or "")
                pg = int(m_ps.group(1)) if m_ps else 4096
                free_p = inactive_p = spec_p = 0
                for ln in (rv.stdout or "").splitlines():
                    if ":" not in ln:
                        continue
                    k, v = ln.split(":", 1)
                    digits = re.sub(r"[^0-9]", "", v)
                    if not digits:
                        continue
                    n = int(digits)
                    kl = k.strip().lower()
                    if kl == "pages free":
                        free_p = n
                    elif kl == "pages inactive":
                        inactive_p = n
                    elif kl == "pages speculative":
                        spec_p = n
                livre_kb = ((free_p + inactive_p + spec_p) * pg) // 1024
        except Exception:
            pass
    elif os.path.isfile("/proc/meminfo"):
        try:
            with open("/proc/meminfo") as f:
                linhas = f.readlines()
            total_l = next((l for l in linhas if l.startswith("MemTotal:")), None)
            avail_l = next((l for l in linhas if l.startswith("MemAvailable:")), None) or next((l for l in linhas if l.startswith("MemFree:")), None)
            if total_l:
                total_kb = int(total_l.split()[1])
            if avail_l:
                livre_kb = int(avail_l.split()[1])
        except Exception:
            pass
    total_mb = total_kb // 1024
    disp_mb = livre_kb // 1024
    pct = round(((total_kb - livre_kb) / total_kb) * 100, 2) if total_kb > 0 else 0.0
    return {
        "ram_total_kb": total_kb,
        "ram_total_mb": total_mb,
        "ram_disponivel_mb": disp_mb,
        "ram_usada_pct": pct,
    }


def _ler_prop_android_sync(prop: str) -> str:
    try:
        gp = shutil.which("getprop", path=os.pathsep.join(_caminhos_path()))
        if not gp:
            return ""
        r = subprocess.run([gp, prop], capture_output=True, text=True, timeout=2)
        if r.returncode == 0:
            return (r.stdout or "").strip()
    except Exception:
        pass
    return ""


def detectar_perfil_ambiente(forcar: bool = False) -> Dict[str, Any]:
    now_t = _agora()
    if not forcar and _env_profile_cache["data"] is not None and (now_t - float(_env_profile_cache["ts"] or 0.0)) < 120.0:
        return dict(_env_profile_cache["data"])

    sys_name = platform.system().lower()
    arch = platform.machine() or "unknown"
    cpu_cores = os.cpu_count() or 1
    ram = _ram_resumo_sync()
    is_termux = bool(
        os.environ.get("TERMUX_VERSION")
        or os.path.isdir("/data/data/com.termux/files/usr")
        or "com.termux" in (os.environ.get("PREFIX") or "")
    )
    is_android = bool(is_termux or os.environ.get("ANDROID_ROOT") or os.path.isfile("/system/build.prop"))

    os_type = "linux"
    platform_label = "Linux"
    distro_or_android = platform.release()
    device_brand = ""
    device_model = platform.node() or "host"

    if sys_name == "windows" or os.name == "nt":
        os_type = "windows"
        platform_label = "Windows"
        win_rel = platform.release()
        win_ver = platform.version()
        try:
            parts_v = [int(x) for x in win_ver.split(".") if x.isdigit()]
            if len(parts_v) >= 3 and parts_v[0] >= 10 and parts_v[2] >= 22000:
                win_rel = "11"
        except Exception:
            pass
        distro_or_android = f"Windows {win_rel} ({win_ver})"
    elif sys_name == "darwin":
        os_type = "macos"
        platform_label = "macOS"
        distro_or_android = f"macOS {platform.mac_ver()[0] or platform.release()}"
    elif is_android:
        os_type = "android-termux" if is_termux else "android-shell"
        platform_label = "Android / Termux" if is_termux else "Android Shell"
        brand = _ler_prop_android_sync("ro.product.manufacturer") or _ler_prop_android_sync("ro.product.brand")
        model = _ler_prop_android_sync("ro.product.model")
        rel = _ler_prop_android_sync("ro.build.version.release")
        sdk = _ler_prop_android_sync("ro.build.version.sdk")
        device_brand = brand.strip()
        device_model = f"{brand} {model}".strip() if (brand or model) else "Android"
        distro_or_android = f"Android {rel or '?'} (SDK {sdk or '?'})"
    else:
        pretty = ""
        if os.path.isfile("/etc/os-release"):
            try:
                for ln in open("/etc/os-release", "r", errors="ignore"):
                    if ln.startswith("PRETTY_NAME="):
                        pretty = ln.split("=", 1)[1].strip().strip('"')
                        break
            except Exception:
                pass
        in_wsl = False
        try:
            if os.path.isfile("/proc/version") and "microsoft" in open("/proc/version", "r", errors="ignore").read().lower():
                in_wsl = True
        except Exception:
            pass
        in_docker = os.path.isfile("/.dockerenv")
        suffix = " (Docker)" if in_docker else (" (WSL)" if in_wsl else "")
        platform_label = f"Linux{suffix}"
        distro_or_android = pretty or f"Linux {platform.release()}"
        try:
            dmi = "/sys/devices/virtual/dmi/id/product_name"
            if os.path.isfile(dmi):
                dm = open(dmi, "r", errors="ignore").read().strip()
                if dm and dm.lower() not in ("default string", "to be filled by o.e.m."):
                    device_model = dm
        except Exception:
            pass

    has_root = _testar_root_real_sync(forcar=forcar)
    has_sudo = False
    if os_type == "linux" and shutil.which("sudo"):
        try:
            rs = subprocess.run(["sudo", "-n", "true"], capture_output=True, timeout=2)
            has_sudo = rs.returncode == 0
        except Exception:
            has_sudo = False

    if os_type == "windows":
        priv_level = "admin" if has_root else "user"
    elif hasattr(os, "geteuid") and os.geteuid() == 0:
        priv_level = "uid-0"
    elif has_root:
        priv_level = "root-su"
    elif has_sudo:
        priv_level = "sudo"
    else:
        priv_level = "user"

    search_path = os.pathsep.join(_caminhos_path())
    wb_probe = atualizar_ambiente_webdriver()
    caps = {
        "rootSu": bool(has_root and os_type.startswith("android")),
        "sudo": bool(has_sudo),
        "adb": bool(shutil.which("adb", path=search_path)),
        "docker": bool(shutil.which("docker", path=search_path)),
        "cloudflared": bool(shutil.which("cloudflared", path=search_path)),
        "tor": bool(shutil.which("tor", path=search_path)),
        "chrome": bool(wb_probe.get("chrome")),
        "chroot": (not IS_WINDOWS) and bool(os.path.isdir("/data/local/ubuntu-chroot") or shutil.which("chroot-distro", path=search_path)),
        "wakeLock": bool(IS_WINDOWS or IS_MACOS or shutil.which("termux-wake-lock", path=search_path)),
    }

    shell_bin = _descobrir_shell()
    shell_base = os.path.basename(shell_bin).lower()
    if "pwsh" in shell_base or "powershell" in shell_base:
        shell_flavor = "powershell"
    elif shell_base == "cmd.exe":
        shell_flavor = "cmd"
    elif "zsh" in shell_base:
        shell_flavor = "zsh"
    elif "bash" in shell_base:
        shell_flavor = "bash"
    else:
        shell_flavor = shell_base or "sh"

    tool_names = [
        "git",
        "node",
        "npm",
        "pnpm",
        "python",
        "pip",
        "curl",
        "ffmpeg",
        "docker",
        "adb",
        "cloudflared",
        "tor",
        "code",
        "winget",
    ]
    tools_map = {t: bool(shutil.which(t, path=search_path)) for t in tool_names}
    tools_map["python"] = True

    profile = {
        "osType": os_type,
        "platformLabel": platform_label,
        "distroOrAndroid": distro_or_android,
        "deviceBrand": device_brand,
        "deviceModel": device_model,
        "arch": arch,
        "cpuCores": cpu_cores,
        "ramTotalMb": ram["ram_total_mb"],
        "isTermux": is_termux,
        "hasRoot": has_root,
        "privilegeLevel": priv_level,
        "capabilities": caps,
        "symbiosis": {
            "homeDir": os.path.expanduser("~"),
            "baseDir": BASE_DIR,
            "cwd": os.getcwd(),
            "hostScriptPath": os.path.abspath(__file__),
            "pythonExe": sys.executable,
            "pythonVersion": platform.python_version(),
            "shellBin": shell_bin,
            "shellFlavor": shell_flavor,
            "pathSep": os.sep,
            "workspaceDir": os.path.join(BASE_DIR, "agente_a30"),
            "logFiles": {
                "server": "~/servidor_a30.log",
                "app": "~/a30_app.log",
                "browser": "~/a30_browser.log",
            },
            "tools": tools_map,
        },
    }
    _env_profile_cache.update({"ts": now_t, "data": profile})
    return dict(profile)


def _ancestor_pids_sync() -> set:
    ancestors = {os.getpid(), os.getppid()}
    if not os.path.isdir("/proc"):
        return ancestors
    cur = os.getppid()
    for _ in range(12):
        if cur <= 1:
            break
        ancestors.add(cur)
        try:
            with open(f"/proc/{cur}/stat", "r", errors="ignore") as f:
                raw = f.read()
            rparen = raw.rfind(")")
            if rparen < 0:
                break
            fields = raw[rparen + 2 :].split()
            ppid = int(fields[1]) if len(fields) > 1 else 0
            if ppid <= 1 or ppid in ancestors:
                break
            cur = ppid
        except Exception:
            break
    return ancestors


def _classificar_processo(
    pid: int,
    ppid: int,
    user: str,
    rss_kb: int,
    cpu_pct: float,
    name: str,
    command: str,
    total_kb: int,
    self_pids: set,
    termux_uid_str: str,
) -> Dict[str, Any]:
    low_cmd = (command or name or "").lower()
    low_name = (name or "").lower()
    clean_first = (command.split()[0] if command else name).split("/")[-1].split(":")[0].strip()
    clean_name_base = name.split(":")[0].strip()

    pkg_name: Optional[str] = None
    if _ANDROID_PKG_RE.match(clean_name_base) and "/" not in name:
        pkg_name = clean_name_base
    elif _ANDROID_PKG_RE.match(clean_first) and not (command or "").startswith("/"):
        pkg_name = clean_first

    is_termux_cmd = any(
        tok in low_cmd
        for tok in (
            "com.termux",
            "servidor_a30",
            "start_a30",
            "subir_tudo_a30",
            "a30_browser_daemon",
            "a30-command-app",
            "server.ts",
            "cloudflared",
            "uvicorn",
            "python",
            "node",
            "tsx",
            "chromium",
            "chromedriver",
            "tor",
            "bash",
        )
    )
    if (user == termux_uid_str or "termux" in user.lower() or is_termux_cmd) and (not pkg_name or pkg_name == "com.termux"):
        origem = "termux"
    elif pkg_name or user.startswith(("u0_", "u10_", "app_")):
        origem = "android"
    else:
        origem = "system"

    is_protected_token = any(tok in low_cmd for tok in _PROTECTED_CMD_TOKENS)
    is_vendor_hal = low_name.startswith(("vendor.", "android.hardware.", "kworker", "migration", "rcu_")) or (
        origem == "system" and ("/vendor/bin/hw/" in low_cmd or "/system/bin/hw/" in low_cmd)
    )
    is_protected = (
        pid <= 2
        or pid in self_pids
        or low_name in _PROCESSOS_PROTEGIDOS
        or clean_name_base.lower() in _PROCESSOS_PROTEGIDOS
        or (pkg_name in _ENXUTO_ESSENCIAIS_ANDROID if pkg_name else False)
        or (pkg_name.startswith("com.android.providers.") if pkg_name else False)
        or is_protected_token
        or is_vendor_hal
    )

    # Classificacao de seguranca de kill + rotulo amigavel
    is_gms = bool(pkg_name and (pkg_name.startswith("com.google.android.gms") or pkg_name.startswith("com.google.android.gsf")))
    is_chrom_headless = ("chrom" in low_name or "chrom" in low_cmd) and ("--headless" in low_cmd or "chromedriver" in low_cmd or "remote-debugging" in low_cmd)

    if is_protected:
        kill_safety = "protected"
        if "servidor_a30" in low_cmd:
            friendly_label = "Servidor Python A30 (Protegido)"
        elif "server.ts" in low_cmd or "a30-command-app" in low_cmd or "tsx" in low_cmd:
            friendly_label = "App Web A30 / Node (Protegido)"
        elif "cloudflared" in low_cmd:
            friendly_label = "Tunel Cloudflare (Protegido)"
        elif "a30_browser_daemon" in low_cmd:
            friendly_label = "Daemon do Navegador IA (Protegido)"
        elif "subir_tudo_a30" in low_cmd or "start_a30" in low_cmd or pid in self_pids:
            friendly_label = "Supervisor / Shell Termux (Protegido)"
        elif pkg_name and pkg_name in _FRIENDLY_PROCESS_LABELS:
            friendly_label = _FRIENDLY_PROCESS_LABELS[pkg_name]
        else:
            friendly_label = f"{name or clean_first} (Sistema)"
        kill_note = "Essencial do servidor, Termux ou sistema — preservado no lote."
    elif is_gms:
        kill_safety = "restartable"
        proc_suffix = name.split(":", 1)[1] if ":" in name else ""
        friendly_label = f"Google Play Services{f' ({proc_suffix})' if proc_suffix else ''}"
        kill_note = "Reinicia sozinho com kill comum; use 'Pausar GMS (Modo Enxuto)' para liberar RAM de verdade."
    elif is_chrom_headless:
        kill_safety = "safe"
        friendly_label = "Chromium Headless / Residuo"
        kill_note = "Seguro encerrar quando ocioso para liberar RAM."
    elif pkg_name:
        kill_safety = "safe"
        friendly_label = _FRIENDLY_PROCESS_LABELS.get(pkg_name) or pkg_name
        kill_note = "Seguro encerrar — app/servico em 2o plano nao afeta o servidor."
    elif origem == "android":
        kill_safety = "safe"
        friendly_label = name or clean_first or f"App Android ({pid})"
        kill_note = "Seguro encerrar — app Android em 2o plano."
    elif origem == "termux":
        kill_safety = "safe"
        friendly_label = name or clean_first or f"Termux ({pid})"
        kill_note = "Subprocesso Termux avulso (fora da stack principal)."
    else:
        kill_safety = "safe" if any(k in low_name for k in ("chrome", "webview", "mediaextractor", "gallery", "bixby", "gms")) else "restartable"
        friendly_label = name or clean_first or f"Servico ({pid})"
        kill_note = "Servico auxiliar — avalie antes de encerrar." if kill_safety == "restartable" else "Seguro encerrar para liberar RAM."

    rss_mb = round(rss_kb / 1024.0, 1)
    ram_pct = round((rss_kb / total_kb) * 100.0, 2) if total_kb > 0 else 0.0
    return {
        "pid": pid,
        "ppid": ppid,
        "user": user,
        "name": name or clean_first or f"pid-{pid}",
        "command": (command or name)[:160],
        "packageName": pkg_name,
        "rssMb": rss_mb,
        "ramPct": ram_pct,
        "cpuPct": round(cpu_pct, 1),
        "origem": origem,
        "protected": is_protected,
        "killSafety": kill_safety,
        "friendlyLabel": friendly_label,
        "killNote": kill_note,
    }


def _ler_proc_local_sync(total_kb: int, self_pids: set, termux_uid_str: str) -> List[Dict[str, Any]]:
    itens: List[Dict[str, Any]] = []
    if not os.path.isdir("/proc"):
        return itens
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        pid = int(entry)
        st_path = f"/proc/{pid}/status"
        try:
            with open(st_path, "r", errors="ignore") as f:
                raw_st = f.read()
        except Exception:
            continue
        name = ""
        ppid = 0
        uid = ""
        rss_kb = 0
        for line in raw_st.splitlines():
            if line.startswith("Name:"):
                name = line.split(":", 1)[1].strip()
            elif line.startswith("PPid:"):
                try:
                    ppid = int(line.split(":", 1)[1].strip())
                except Exception:
                    pass
            elif line.startswith("Uid:"):
                parts = line.split(":", 1)[1].split()
                uid = parts[0] if parts else ""
            elif line.startswith("VmRSS:"):
                parts = line.split(":", 1)[1].split()
                try:
                    rss_kb = int(parts[0])
                except Exception:
                    pass
        if rss_kb <= 0:
            continue
        cmd = name
        try:
            with open(f"/proc/{pid}/cmdline", "rb") as cf:
                raw_cmd = cf.read().replace(b"\\x00", b" ").decode("utf-8", errors="ignore").strip()
            if raw_cmd:
                cmd = raw_cmd
        except Exception:
            pass
        user_label = "termux" if uid == termux_uid_str else f"uid:{uid}"
        itens.append(
            _classificar_processo(
                pid, ppid, user_label, rss_kb, 0.0, name, cmd, total_kb, self_pids, termux_uid_str
            )
        )
    return itens


async def coletar_processos(limite: int = 80) -> Dict[str, Any]:
    ram = _ram_resumo_sync()
    total_kb = ram["ram_total_kb"]
    self_pids = await asyncio.to_thread(_ancestor_pids_sync)
    termux_uid_str = str(os.getuid()) if hasattr(os, "getuid") else "0"
    profile = await asyncio.to_thread(detectar_perfil_ambiente)
    os_type = profile.get("osType", "linux")
    has_root = bool(profile.get("hasRoot"))
    processos: List[Dict[str, Any]] = []

    if os_type == "windows":
        ps_win = (
            "Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 180 "
            "Id,ProcessName,@{N='RssKb';E={[int]($_.WorkingSet64/1024)}},Path | ConvertTo-Json -Compress"
        )
        rc_w, out_w = await rodar_argv(["powershell", "-NoProfile", "-Command", ps_win], timeout=10)
        if rc_w == 0 and out_w.strip():
            try:
                parsed = json.loads(out_w.strip())
                rows = parsed if isinstance(parsed, list) else [parsed]
                for row in rows:
                    pid = int(row.get("Id") or 0)
                    if pid <= 2:
                        continue
                    nm = str(row.get("ProcessName") or f"pid-{pid}")
                    cmd = str(row.get("Path") or nm)
                    rss_kb = int(row.get("RssKb") or 0)
                    if rss_kb <= 0:
                        continue
                    processos.append(
                        _classificar_processo(pid, 0, "windows", rss_kb, 0.0, nm, cmd, total_kb, self_pids, termux_uid_str)
                    )
            except Exception:
                pass
    elif os_type.startswith("android") and has_root:
        ps_cmd = (
            "ps -A -o PID,PPID,USER,RSS,%CPU,NAME,ARGS 2>/dev/null "
            "|| ps -A -o PID,PPID,USER,RSS,NAME 2>/dev/null"
        )
        rc, out = await rodar_argv(["su", "-c", _prefixo_path() + ps_cmd], timeout=8)
        if rc == 0 and out.strip():
            linhas = out.splitlines()
            header_cols = linhas[0].strip().split() if linhas else []
            has_cpu = "%CPU" in header_cols or "CPU" in header_cols
            for linha in linhas[1:]:
                partes = linha.strip().split(None, 6 if has_cpu else 4)
                if len(partes) < 5:
                    continue
                try:
                    pid = int(partes[0])
                    ppid = int(partes[1])
                    user = partes[2]
                    rss_kb = int(partes[3])
                except Exception:
                    continue
                if rss_kb <= 0:
                    continue
                if has_cpu:
                    try:
                        cpu_val = float(partes[4])
                    except Exception:
                        cpu_val = 0.0
                    name = partes[5] if len(partes) > 5 else ""
                    cmd = partes[6] if len(partes) > 6 else name
                else:
                    cpu_val = 0.0
                    name = partes[4]
                    cmd = name
                processos.append(
                    _classificar_processo(
                        pid, ppid, user, rss_kb, cpu_val, name, cmd, total_kb, self_pids, termux_uid_str
                    )
                )
    elif os_type in ("linux", "macos"):
        ps_cmd = ["ps", "-eo", "pid,ppid,user,rss,%cpu,comm,args"]
        rc_l, out_l = await rodar_argv(ps_cmd, timeout=6)
        if rc_l == 0 and out_l.strip():
            for linha in out_l.splitlines()[1:]:
                partes = linha.strip().split(None, 6)
                if len(partes) < 6:
                    continue
                try:
                    pid = int(partes[0])
                    ppid = int(partes[1])
                    user = partes[2]
                    rss_kb = int(partes[3])
                    cpu_val = float(partes[4])
                except Exception:
                    continue
                if rss_kb <= 0:
                    continue
                name = partes[5]
                cmd = partes[6] if len(partes) > 6 else name
                processos.append(
                    _classificar_processo(pid, ppid, user, rss_kb, cpu_val, name, cmd, total_kb, self_pids, termux_uid_str)
                )

    if not processos:
        processos = await asyncio.to_thread(_ler_proc_local_sync, total_kb, self_pids, termux_uid_str)

    processos.sort(key=lambda item: item["rssMb"], reverse=True)
    lim = max(10, min(int(limite or 80), 200))
    gms_paused = os.path.isfile(GMS_PAUSED_STATE_FILE)
    return {
        "status": "sucesso",
        "root": has_root,
        "gms_pausado": gms_paused,
        "host_profile": profile,
        "ram_total_mb": ram["ram_total_mb"],
        "ram_disponivel_mb": ram["ram_disponivel_mb"],
        "ram_usada_pct": ram["ram_usada_pct"],
        "total_processos": len(processos),
        "processos": processos[:lim],
    }


# ==============================================================================
# ARQUIVOS / BUSCA / UI ANDROID
# ==============================================================================
def caminho_seguro(caminho: str) -> str:
    expandido = os.path.expanduser(caminho or ".")
    if os.path.isabs(expandido):
        return expandido
    return os.path.abspath(os.path.join(BASE_DIR, expandido))


def listar_estrutura_sync(caminho_base: str = ".", max_profundidade: int = 2) -> List[dict]:
    ignorar = {".git", "__pycache__", "venv", "node_modules", ".cache", ".npm", "dist", "build"}
    alvo = caminho_seguro(caminho_base)
    if not os.path.exists(alvo):
        return []
    itens: List[dict] = []
    for raiz, dirs, arquivos in os.walk(alvo):
        dirs[:] = [d for d in sorted(dirs) if d not in ignorar]
        rel = os.path.relpath(raiz, alvo)
        prof = 0 if rel == "." else rel.count(os.sep) + 1
        if prof > max_profundidade:
            dirs[:] = []
            continue
        for d in dirs:
            p = os.path.join(raiz, d)
            itens.append({"tipo": "dir", "caminho": p, "relativo": os.path.relpath(p, alvo)})
        for a in sorted(arquivos):
            if a.endswith((".pyc", ".sqlite3-wal", ".sqlite3-shm")):
                continue
            p = os.path.join(raiz, a)
            item: Dict[str, Any] = {"tipo": "file", "caminho": p, "relativo": os.path.relpath(p, alvo)}
            try:
                item["tamanho"] = os.path.getsize(p)
                item["mtime"] = int(os.path.getmtime(p))
            except Exception:
                pass
            itens.append(item)
        if len(itens) >= 400:
            break
    return itens


def _parece_binario(caminho: str) -> bool:
    try:
        with open(caminho, "rb") as f:
            bloco = f.read(4096)
            return b"\\x00" in bloco
    except Exception:
        return True


def ler_arquivo_sync(caminho: str, offset: int = 0, limite: int = 0) -> Dict[str, Any]:
    alvo = caminho_seguro(caminho)
    if not os.path.isfile(alvo):
        return {"erro": f"arquivo nao encontrado: {alvo}"}
    tamanho = os.path.getsize(alvo)
    if _parece_binario(alvo):
        return {"erro": "arquivo binario", "tamanho": tamanho, "sugestao": "use /arquivo/base64"}
    with open(alvo, "r", encoding="utf-8", errors="replace") as f:
        conteudo = f.read(MAX_OUTPUT_LENGTH * 2)
    total = len(conteudo)
    off = max(0, offset or 0)
    recorte = conteudo[off:off + limite] if limite and limite > 0 else conteudo[off:]
    return {
        "conteudo": recorte[:MAX_OUTPUT_LENGTH],
        "tamanho_bytes": tamanho,
        "total_caracteres": total,
        "offset": off,
        "tem_mais": bool(limite and off + limite < total),
    }


def escrever_arquivo_sync(caminho: str, conteudo: str, backup: bool = True) -> str:
    alvo = caminho_seguro(caminho)
    os.makedirs(os.path.dirname(alvo) or BASE_DIR, exist_ok=True)
    if backup and os.path.exists(alvo):
        try:
            shutil.copy2(alvo, f"{alvo}.backup")
        except Exception:
            pass
    with open(alvo, "w", encoding="utf-8") as f:
        f.write(conteudo)
    return f"arquivo salvo: {alvo} ({len(conteudo)} caracteres)"


def buscar_sync(query: str, quantidade: int = 8) -> List[dict]:
    q = (query or "").strip()
    if not q:
        return []
    limite = max(1, min(int(quantidade or 8), 30))
    try:
        resp = requests.get(
            "https://html.duckduckgo.com/html/",
            params={"q": q},
            headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126 Safari/537.36"},
            timeout=(8, 20),
        )
        resp.raise_for_status()
    except requests.RequestException as exc:
        logger.warning(f"buscar_sync falhou: {exc}")
        raise RuntimeError(f"Falha na busca web: {exc}") from exc

    soup = BeautifulSoup(resp.text, "html.parser")
    saida = []
    for bloco in soup.find_all("div", class_="result"):
        link = bloco.select_one("a.result__a")
        if not link:
            continue
        trecho = bloco.select_one(".result__snippet")
        url = bloco.select_one("a.result__url")
        saida.append({
            "title": link.get_text(strip=True),
            "url": link.get("href", ""),
            "snippet": trecho.get_text(" ", strip=True) if trecho else "",
            "dominio": url.get_text(strip=True) if url else "",
        })
        if len(saida) >= limite:
            break
    return saida


async def ler_tela_android() -> List[dict]:
    if not _tem_su():
        raise RuntimeError(
            "Leitura da arvore uiautomator disponivel apenas em Android com Root ('su'). Em Windows/Linux/macOS use a aba Navegador ou scripts Python locais."
        )
    dump = "/sdcard/a30_window_dump.xml"
    fallback_dump = "/sdcard/window_dump.xml"
    su_cmd = (
        _prefixo_path()
        + f"rm -f {dump} 2>/dev/null || true; "
        + f"uiautomator dump {dump} >/dev/null 2>&1 || uiautomator dump {fallback_dump} >/dev/null 2>&1; "
        + f"if [ -s {dump} ]; then chmod 644 {dump} 2>/dev/null || true; cat {dump}; "
        + f"elif [ -s {fallback_dump} ]; then chmod 644 {fallback_dump} 2>/dev/null || true; cat {fallback_dump}; fi"
    )
    rc_d, out_d = await rodar_argv(["su", "-c", su_cmd], timeout=22)

    xml_bruto = (out_d or "").strip()
    if "<hierarchy" not in xml_bruto:
        for candidato in (dump, fallback_dump):
            try:
                if os.path.isfile(candidato) and os.path.getsize(candidato) > 0:
                    with open(candidato, "r", encoding="utf-8", errors="replace") as fh:
                        conteudo = fh.read().strip()
                    if "<hierarchy" in conteudo:
                        xml_bruto = conteudo
                        break
            except Exception:
                continue

    if "<hierarchy" not in xml_bruto:
        detalhe = xml_bruto[:200] if xml_bruto else "saida XML vazia"
        raise RuntimeError(f"uiautomator dump falhou (rc={rc_d}): {detalhe}")

    idx_xml = xml_bruto.find("<?xml")
    if idx_xml == -1:
        idx_xml = xml_bruto.find("<hierarchy")
    if idx_xml > 0:
        xml_bruto = xml_bruto[idx_xml:]

    def _parse(texto_xml: str) -> List[dict]:
        try:
            arvore = ET.fromstring(texto_xml)
        except ET.ParseError as exc:
            raise RuntimeError(f"XML uiautomator invalido: {exc}") from exc
        itens = []
        for node in arvore.iter("node"):
            texto = node.get("text", "") or node.get("content-desc", "")
            clicavel = node.get("clickable") == "true"
            if not texto and not clicavel:
                continue
            bounds = node.get("bounds", "")
            cx = cy = 0
            if "][" in bounds:
                try:
                    p1, p2 = bounds.split("][")
                    x1, y1 = map(int, p1.replace("[", "").split(","))
                    x2, y2 = map(int, p2.replace("]", "").split(","))
                    cx, cy = (x1 + x2) // 2, (y1 + y2) // 2
                except Exception:
                    pass
            itens.append({
                "texto": texto[:120],
                "classe": node.get("class", ""),
                "clickable": clicavel,
                "x": cx,
                "y": cy,
                "id": node.get("resource-id", ""),
            })
            if len(itens) >= 250:
                break
        return itens

    return await asyncio.to_thread(_parse, xml_bruto)


async def interagir_tela(
    acao: str, x: int = 0, y: int = 0, texto: str = "", codigo: int = 0, duracao: int = 0
) -> str:
    if not _tem_su():
        return "erro: binario 'su' (root) nao disponivel para interagir com a tela nativa Android"
    if acao == "tap":
        cmd = f"input tap {int(x)} {int(y)}"
    elif acao == "swipe":
        cmd = f"input swipe {int(x)} {int(y)} {int(x)} {int(y) - 600} {int(duracao) or 300}"
    elif acao == "texto":
        seguro = texto.replace(" ", "%s").replace('"', '\\\\"').replace("'", "")
        cmd = f'input text "{seguro}"'
    elif acao == "keyevent":
        cmd = f"input keyevent {int(codigo)}"
    elif acao == "abrir_app":
        cmd = f"monkey -p {shlex.quote(texto)} -c android.intent.category.LAUNCHER 1"
    elif acao == "url":
        cmd = f"am start -a android.intent.action.VIEW -d {shlex.quote(texto)}"
    else:
        return "acao invalida"
    rc, out = await rodar_argv(["su", "-c", _prefixo_path() + cmd], timeout=20)
    return f"{acao} -> rc={rc} {out.strip()[:400]}"


# ==============================================================================
# HUB WEBSOCKET (envio serializado por socket)
# ==============================================================================
class Hub:
    def __init__(self) -> None:
        self._sockets: Dict[WebSocket, asyncio.Lock] = {}
        self._trava = asyncio.Lock()

    async def conectar(self, ws: WebSocket) -> None:
        await ws.accept()
        async with self._trava:
            self._sockets[ws] = asyncio.Lock()

    async def desconectar(self, ws: WebSocket) -> None:
        async with self._trava:
            self._sockets.pop(ws, None)

    async def enviar(self, ws: WebSocket, payload: Dict[str, Any]) -> bool:
        trava = self._sockets.get(ws)
        if trava is None:
            return False
        try:
            async with trava:
                await ws.send_json(payload, mode="text")
            return True
        except Exception:
            await self.desconectar(ws)
            return False

    async def broadcast(self, payload: Dict[str, Any]) -> None:
        async with self._trava:
            alvos = list(self._sockets.keys())
        for ws in alvos:
            try:
                await asyncio.wait_for(self.enviar(ws, payload), timeout=4.0)
            except Exception:
                await self.desconectar(ws)

    @property
    def total(self) -> int:
        return len(self._sockets)


hub = Hub()


# ==============================================================================
# POOL DE JOBS COM STREAM EM TEMPO REAL, CANCELAMENTO E RETRY
# ==============================================================================
class Pool:
    def __init__(self) -> None:
        self._workers: List[asyncio.Task] = []
        self._cancela: Dict[str, asyncio.Event] = {}
        self._ativos: Dict[str, asyncio.Event] = {}

    async def enfileirar(
        self, comando: str, tipo: str = "normal", timeout: int = 0, origem: str = "api"
    ) -> str:
        job_id = uuid.uuid4().hex[:12]
        criado = _agora()
        await db_exec(
            "INSERT INTO jobs (id, comando, tipo, status, saida, created_at, timeout, origem, tentativas) "
            "VALUES (?,?,?,'PENDING','',?,?,?,0)",
            (job_id, comando, tipo, criado, timeout or JOB_DEFAULT_TIMEOUT, origem),
        )
        await hub.broadcast({
            "type": "job_new",
            "job_id": job_id,
            "comando": comando[:200],
            "tipo": tipo,
            "status": "PENDING",
            "created_at": criado,
        })
        return job_id

    def cancelar(self, job_id: str) -> bool:
        ev = self._cancela.get(job_id)
        if ev is None:
            return False
        ev.set()
        return True

    async def _loop_worker(self, indice: int) -> None:
        logger.info(f"Worker de jobs #{indice} ativo")
        while True:
            try:
                job = await asyncio.to_thread(_claim_sync)
                if not job:
                    await asyncio.sleep(0.6)
                    continue
                await self._executar(job)
            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.error(f"Worker #{indice}: {exc}")
                await asyncio.sleep(1.5)

    async def _executar(self, job: Dict[str, Any]) -> None:
        job_id = job["id"]
        ev = asyncio.Event()
        self._cancela[job_id] = ev
        self._ativos[job_id] = ev
        inicio = _agora()
        buffer: List[str] = []
        ultimo_envio = {"t": 0.0}

        async def publicar(linha: str) -> None:
            buffer.append(linha)
            agora = _agora()
            if agora - ultimo_envio["t"] >= 0.25 or sum(len(x) for x in buffer) > 4096:
                texto = "".join(buffer)
                buffer.clear()
                ultimo_envio["t"] = agora
                await hub.broadcast({"type": "job_log", "job_id": job_id, "chunk": texto[-4000:]})

        await hub.broadcast({"type": "job_update", "job_id": job_id, "status": "RUNNING"})
        try:
            resultado = await executar_comando(
                job["comando"],
                job.get("tipo") or "normal",
                int(job.get("timeout") or JOB_DEFAULT_TIMEOUT),
                on_chunk=publicar,
                cancela=ev,
            )
            saida = resultado["saida"]
            if resultado["motivo"] == "cancelado":
                status = "CANCELLED"
            elif resultado["exit_code"] == 0 and resultado["motivo"] == "ok":
                status = "COMPLETED"
            else:
                status = "FAILED"
        except asyncio.CancelledError:
            saida = "[CANCELADO PELO SERVIDOR]"
            status = "CANCELLED"
            resultado = {"exit_code": -1, "duracao": round(_agora() - inicio, 3)}
        except Exception as exc:
            saida = f"[ERRO INTERNO] {exc}"
            status = "FAILED"
            resultado = {"exit_code": -1, "duracao": round(_agora() - inicio, 3)}
        finally:
            self._cancela.pop(job_id, None)
            self._ativos.pop(job_id, None)

        if buffer:
            await hub.broadcast({"type": "job_log", "job_id": job_id, "chunk": "".join(buffer)[-4000:]})

        finalizado = _agora()
        await db_exec(
            "UPDATE jobs SET status=?, saida=?, finished_at=?, exit_code=? WHERE id=?",
            (status, saida, finalizado, resultado.get("exit_code", -1), job_id),
        )
        await hub.broadcast({
            "type": "job_done",
            "job_id": job_id,
            "status": status,
            "exit_code": resultado.get("exit_code", -1),
            "duracao": resultado.get("duracao"),
            "saida": saida[-6000:],
            "finished_at": finalizado,
        })

    def iniciar(self) -> None:
        for i in range(JOB_CONCURRENCY):
            self._workers.append(asyncio.create_task(self._loop_worker(i + 1)))

    async def parar(self) -> None:
        for ev in list(self._cancela.values()):
            ev.set()
        for w in self._workers:
            w.cancel()
        self._workers.clear()


pool = Pool()


# ==============================================================================
# LOOPS DE FUNDO
# ==============================================================================
async def loop_chroot_idle() -> None:
    global _last_chroot_activity
    if CHROOT_IDLE_TIMEOUT <= 0:
        return
    while True:
        try:
            await asyncio.sleep(60)
            if _last_chroot_activity > 0 and (_agora() - _last_chroot_activity) > CHROOT_IDLE_TIMEOUT:
                navegador.fechar()
                if await chroot_status():
                    logger.info("Hibernando chroot por inatividade")
                    await chroot_parar()
                _last_chroot_activity = 0.0
        except asyncio.CancelledError:
            break
        except Exception as exc:
            logger.error(f"idle chroot: {exc}")


async def loop_telemetria() -> None:
    """Mantem a telemetria quente para o WebSocket nao pagar a coleta."""
    while True:
        try:
            await asyncio.sleep(max(4.0, TELEMETRY_INTERVAL))
            if hub.total:
                await hub.broadcast({"type": "telemetry", "telemetria": await coletar_telemetria(True)})
        except asyncio.CancelledError:
            break
        except Exception:
            await asyncio.sleep(4.0)


# ==============================================================================
# APLICACAO FASTAPI + AUTENTICACAO + ROTAS
# ==============================================================================
async def _recuperar_jobs_orfaos() -> None:
    agora_ts = _agora()
    falhos = await db_exec(
        "UPDATE jobs SET status='FAILED', finished_at=?, exit_code=-1, "
        "saida=CASE WHEN COALESCE(saida,'')='' "
        "THEN '[FALHA] Job interrompido apos reinicio do servidor (limite de 3 tentativas atingido).' "
        "ELSE saida || char(10) || '[FALHA] Job interrompido apos reinicio do servidor (limite de 3 tentativas atingido).' END "
        "WHERE status='RUNNING' AND COALESCE(tentativas, 0) >= 3",
        (agora_ts,),
    )
    recolocados = await db_exec(
        "UPDATE jobs SET status='PENDING', "
        "saida=CASE WHEN COALESCE(saida,'')='' "
        "THEN '[REINICIADO] Job interrompido durante reinicio e recolocado na fila.' "
        "ELSE saida || char(10) || '[REINICIADO] Job interrompido durante reinicio e recolocado na fila.' END "
        "WHERE status='RUNNING' AND COALESCE(tentativas, 0) < 3"
    )
    if falhos or recolocados:
        logger.warning(
            f"Recuperacao de jobs pos-reinicio: {recolocados} recolocado(s) em PENDING, {falhos} marcado(s) como FAILED"
        )


# ==============================================================================
# GUARDIAO ANTI-SIGNAL 9 (Phantom Process Killer + OOM + Wake-Lock + Autopsia)
# ==============================================================================
_signal9_prev_snapshot: Optional[Dict[str, Any]] = None
_signal9_live_summary: Dict[str, Any] = {}
_signal9_android_cache: Dict[str, Any] = {"ts": 0.0, "phantom": None, "max_phantom": None, "whitelist": None}
_signal9_actions_count = 0
_signal9_last_prevent_ts = 0.0
_signal9_last_alert_ts = 0.0


def _carregar_snapshot_signal9_sync() -> Optional[Dict[str, Any]]:
    try:
        if os.path.isfile(SIGNAL9_SNAPSHOT_FILE):
            with open(SIGNAL9_SNAPSHOT_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, dict):
                    return data
    except Exception:
        pass
    return None


def _salvar_snapshot_signal9_sync(payload: Dict[str, Any]) -> None:
    try:
        os.makedirs(AGENT_STATE_DIR, exist_ok=True)
        tmp = f"{SIGNAL9_SNAPSHOT_FILE}.tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False)
        os.replace(tmp, SIGNAL9_SNAPSHOT_FILE)
    except Exception:
        pass


def _inspecionar_proc_termux_sync() -> Dict[str, Any]:
    subprocs: List[Dict[str, Any]] = []
    cloudflared_pids: List[int] = []
    servidor_pids: List[int] = []
    node_pids: List[int] = []
    chromium_pids: List[int] = []

    if IS_WINDOWS:
        try:
            ps_q = (
                "Get-CimInstance Win32_Process | Select-Object ProcessId,Name,CommandLine,WorkingSetSize "
                "| ConvertTo-Json -Compress"
            )
            r_w = subprocess.run(["powershell", "-NoProfile", "-Command", ps_q], capture_output=True, text=True, timeout=8)
            if r_w.returncode == 0 and (r_w.stdout or "").strip():
                parsed = json.loads(r_w.stdout.strip())
                rows = parsed if isinstance(parsed, list) else [parsed]
                for row in rows:
                    pid = int(row.get("ProcessId") or 0)
                    name = str(row.get("Name") or "")
                    cmd = str(row.get("CommandLine") or name)
                    rss_mb = round(int(row.get("WorkingSetSize") or 0) / (1024.0 * 1024.0), 1)
                    name_low = name.lower()
                    cmd_low = cmd.lower()
                    is_stack = False
                    if "cloudflared" in name_low or "cloudflared" in cmd_low:
                        cloudflared_pids.append(pid)
                        is_stack = True
                    if ("python" in name_low or "python" in cmd_low) and "servidor_a30" in cmd_low:
                        servidor_pids.append(pid)
                        is_stack = True
                    if name_low in ("node.exe", "node") or "tsx" in cmd_low or "vite" in cmd_low or "a30-command-app" in cmd_low:
                        node_pids.append(pid)
                        is_stack = True
                    if "chrom" in name_low or "msedge" in name_low:
                        chromium_pids.append(pid)
                    if is_stack or rss_mb >= 35.0:
                        subprocs.append({"pid": pid, "name": name, "rssMb": rss_mb, "cmd": cmd[:140]})
        except Exception:
            pass
    elif os.path.isdir("/proc"):
        uid_str = str(os.getuid()) if hasattr(os, "getuid") else "0"
        for entry in os.listdir("/proc"):
            if not entry.isdigit():
                continue
            pid = int(entry)
            try:
                with open(f"/proc/{pid}/status", "r", errors="ignore") as f:
                    st = f.read()
            except Exception:
                continue
            uid = ""
            name = ""
            rss_kb = 0
            for line in st.splitlines():
                if line.startswith("Name:"):
                    name = line.split(":", 1)[1].strip()
                elif line.startswith("Uid:"):
                    parts = line.split(":", 1)[1].split()
                    uid = parts[0] if parts else ""
                elif line.startswith("VmRSS:"):
                    parts = line.split(":", 1)[1].split()
                    try:
                        rss_kb = int(parts[0])
                    except Exception:
                        pass
            if uid != uid_str:
                continue
            cmd = name
            try:
                with open(f"/proc/{pid}/cmdline", "rb") as cf:
                    raw_cmd = cf.read().replace(b"\\x00", b" ").decode("utf-8", errors="ignore").strip()
                    if raw_cmd:
                        cmd = raw_cmd
            except Exception:
                pass
            name_low = name.lower()
            cmd_parts = cmd.split()
            exe_tok = os.path.basename(cmd_parts[0]).lower() if cmd_parts else name_low
            cmd_low = cmd.lower()
            is_python = name_low.startswith("python") or exe_tok.startswith("python")
            if name_low.startswith("cloudflared") or exe_tok == "cloudflared":
                cloudflared_pids.append(pid)
            if is_python and "servidor_a30" in cmd_low:
                servidor_pids.append(pid)
            if name_low in ("node", "node-mainthread") or exe_tok in ("node", "tsx", "vite", "npm"):
                node_pids.append(pid)
            if "chrom" in name_low or "chrom" in exe_tok:
                chromium_pids.append(pid)
            subprocs.append({
                "pid": pid,
                "name": name,
                "rssMb": round(rss_kb / 1024.0, 1),
                "cmd": cmd[:140],
            })
    else:
        # macOS fallback via ps
        try:
            uid_str = str(os.getuid()) if hasattr(os, "getuid") else ""
            r_m = subprocess.run(["ps", "-eo", "pid,uid,rss,comm,args"], capture_output=True, text=True, timeout=6)
            for ln in (r_m.stdout or "").splitlines()[1:]:
                pts = ln.strip().split(None, 4)
                if len(pts) < 4:
                    continue
                if uid_str and pts[1] != uid_str:
                    continue
                pid = int(pts[0])
                rss_kb = int(pts[2]) if pts[2].isdigit() else 0
                name = pts[3]
                cmd = pts[4] if len(pts) > 4 else name
                name_low = name.lower()
                cmd_low = cmd.lower()
                if "cloudflared" in name_low or "cloudflared" in cmd_low:
                    cloudflared_pids.append(pid)
                if "python" in name_low and "servidor_a30" in cmd_low:
                    servidor_pids.append(pid)
                if name_low in ("node", "tsx", "vite", "npm") or "a30-command-app" in cmd_low:
                    node_pids.append(pid)
                if "chrom" in name_low:
                    chromium_pids.append(pid)
                subprocs.append({"pid": pid, "name": name, "rssMb": round(rss_kb / 1024.0, 1), "cmd": cmd[:140]})
        except Exception:
            pass

    subprocs.sort(key=lambda x: x["rssMb"], reverse=True)
    oom_adj: Optional[int] = None
    if os.path.isdir("/proc"):
        try:
            with open(f"/proc/{os.getpid()}/oom_score_adj", "r", errors="ignore") as f:
                oom_adj = int(f.read().strip())
        except Exception:
            pass

    return {
        "termux_subprocs": len(subprocs),
        "heavy_procs": subprocs[:8],
        "cloudflared_pids": cloudflared_pids,
        "servidor_pids": servidor_pids,
        "node_pids": node_pids,
        "chromium_pids": chromium_pids,
        "oom_score_adj": oom_adj,
        "wake_lock_ativo": os.path.isfile(WAKE_LOCK_MARKER),
    }


async def coletar_saude_signal9(profundo: bool = False) -> Dict[str, Any]:
    global _signal9_live_summary
    ram = _ram_resumo_sync()
    proc_info = await asyncio.to_thread(_inspecionar_proc_termux_sync)
    prof = await asyncio.to_thread(detectar_perfil_ambiente)
    is_android_env = str(prof.get("osType", "")).startswith("android")
    has_root = bool(prof.get("hasRoot"))
    now_ts = _agora()

    if is_android_env and _tem_su() and (profundo or (now_ts - float(_signal9_android_cache.get("ts") or 0.0)) > 90.0):
        cmd_chk = (
            'echo "PHANTOM=$(settings get global settings_enable_monitor_phantom_procs 2>/dev/null || echo unknown)"; '
            'echo "MAXPHANTOM=$(device_config get activity_manager max_phantom_processes 2>/dev/null || echo unknown)"; '
            'echo "WL=$(dumpsys deviceidle whitelist 2>/dev/null | grep -c com.termux || echo 0)"'
        )
        rc_c, out_c = await rodar_argv(["su", "-c", _prefixo_path() + cmd_chk], timeout=8)
        if rc_c == 0 and out_c.strip():
            kv: Dict[str, str] = {}
            for line in out_c.splitlines():
                if "=" in line:
                    k, v = line.split("=", 1)
                    kv[k.strip()] = v.strip().lower()
            raw_ph = kv.get("PHANTOM", "")
            raw_mp = kv.get("MAXPHANTOM", "")
            ph_ativo: Optional[bool] = None
            if raw_ph in ("false", "0"):
                ph_ativo = False
            elif raw_ph in ("true", "1"):
                ph_ativo = True
            elif raw_mp.isdigit() and int(raw_mp) >= 100000:
                ph_ativo = False
            elif raw_ph not in ("", "null", "unknown") or raw_mp not in ("", "null", "unknown"):
                ph_ativo = True
            wl_cnt = int(kv.get("WL", "0")) if kv.get("WL", "0").isdigit() else 0
            _signal9_android_cache.update({
                "ts": now_ts,
                "phantom": ph_ativo,
                "max_phantom": raw_mp,
                "whitelist": wl_cnt > 0,
            })

    phantom_ativo = _signal9_android_cache.get("phantom") if is_android_env else None
    max_phantom = _signal9_android_cache.get("max_phantom") if is_android_env else None
    bateria_whitelist = _signal9_android_cache.get("whitelist") if is_android_env else True
    subprocs_count = int(proc_info["termux_subprocs"])
    ram_pct = float(ram["ram_usada_pct"])
    oom_adj = proc_info["oom_score_adj"]
    wake_ativo = bool(proc_info["wake_lock_ativo"] or IS_WINDOWS or IS_MACOS)

    riscos: List[str] = []
    if ram_pct >= 88.0:
        riscos.append(f"RAM critica ({ram_pct}%) — alto risco de encerramento por falta de memoria.")
    elif ram_pct >= 82.0:
        riscos.append(f"RAM elevada ({ram_pct}%) neste hospedeiro.")

    if is_android_env:
        if phantom_ativo is True and subprocs_count >= 24:
            riscos.append(f"Phantom Process Killer ativo com {subprocs_count}/32 subprocessos no Termux.")
        elif subprocs_count >= 28:
            riscos.append(f"Muitos subprocessos Termux ({subprocs_count}) — pode acionar limite de background do Android.")
        if _tem_su() and bateria_whitelist is False:
            riscos.append("com.termux fora da whitelist de bateria (Doze) do Android.")
        if not proc_info["wake_lock_ativo"]:
            riscos.append("termux-wake-lock nao confirmado (risco ao apagar a tela).")
        if _tem_su() and oom_adj is not None and oom_adj > -400:
            riscos.append(f"oom_score_adj={oom_adj} sem prioridade de protecao contra OOM.")

    if len(proc_info["servidor_pids"]) > 1:
        riscos.append(f"Instancias duplicadas de servidor_a30 detectadas ({len(proc_info['servidor_pids'])}).")
    expected_tunnels = 2 if len(proc_info["node_pids"]) > 0 else 1
    if len(proc_info["cloudflared_pids"]) > expected_tunnels:
        riscos.append(f"Tuneis cloudflared extras acumulados ({len(proc_info['cloudflared_pids'])} ativos; esperado {expected_tunnels}).")

    if ram_pct >= 90.0 or (is_android_env and phantom_ativo is True and subprocs_count >= 28):
        risco = "critico"
    elif riscos:
        risco = "atencao"
    else:
        risco = "nominal"

    estado = {
        "timestamp": time.strftime("%Y-%m-%d %H:%M:%S"),
        "ts": now_ts,
        "pid": os.getpid(),
        "root": has_root,
        "osType": prof.get("osType"),
        "risco": risco,
        "riscos": riscos,
        "ram_total_mb": ram["ram_total_mb"],
        "ram_disponivel_mb": ram["ram_disponivel_mb"],
        "ram_usada_pct": ram_pct,
        "termux_subprocs": subprocs_count,
        "heavy_procs": proc_info["heavy_procs"],
        "cloudflared_count": len(proc_info["cloudflared_pids"]),
        "servidor_count": len(proc_info["servidor_pids"]),
        "node_count": len(proc_info["node_pids"]),
        "chromium_count": len(proc_info["chromium_pids"]),
        "phantom_killer_ativo": phantom_ativo,
        "max_phantom_processes": max_phantom,
        "bateria_whitelist": bateria_whitelist,
        "wake_lock_ativo": wake_ativo,
        "oom_score_adj": oom_adj,
        "acoes_preventivas": _signal9_actions_count,
        "alerta_resumo": riscos[0] if riscos else None,
    }
    _signal9_live_summary = {
        "risco": risco,
        "termux_subprocs": subprocs_count,
        "phantom_killer_ativo": phantom_ativo,
        "bateria_whitelist": bateria_whitelist,
        "wake_lock": wake_ativo,
        "oom_score_adj": oom_adj,
        "root": has_root,
        "acoes_preventivas": _signal9_actions_count,
        "alerta_resumo": riscos[0] if riscos else None,
    }
    return estado


async def aplicar_blindagem_signal9(limpar_ram_ociosa: bool = False) -> Dict[str, Any]:
    global _signal9_actions_count, _signal9_last_prevent_ts
    _signal9_last_prevent_ts = _agora()
    acoes: List[str] = []
    prof = await asyncio.to_thread(detectar_perfil_ambiente)
    is_android_env = str(prof.get("osType", "")).startswith("android")
    has_root = _tem_su()

    if IS_WINDOWS:
        try:
            # ES_CONTINUOUS (0x80000000) | ES_SYSTEM_REQUIRED (0x00000001)
            ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)  # type: ignore[attr-defined]
            try:
                open(WAKE_LOCK_MARKER, "w").write(str(int(_agora())))
            except Exception:
                pass
            acoes.append("Windows Anti-Hibernacao ativo (SetThreadExecutionState SYSTEM_REQUIRED)")
        except Exception:
            pass
    elif is_android_env and shutil.which("termux-wake-lock"):
        rc_wl, _ = await rodar_argv(["termux-wake-lock"], timeout=5)
        if rc_wl == 0:
            try:
                open(WAKE_LOCK_MARKER, "w").write(str(int(_agora())))
            except Exception:
                pass
            acoes.append("termux-wake-lock ativado")

    proc_info = await asyncio.to_thread(_inspecionar_proc_termux_sync)

    if is_android_env and has_root:
        protect_pids = sorted(set(
            list(_ancestor_pids_sync())
            + proc_info["cloudflared_pids"]
            + proc_info["servidor_pids"]
            + proc_info["node_pids"]
        ))
        pid_cmds = "; ".join(
            f"echo -900 > /proc/{p}/oom_score_adj 2>/dev/null || true"
            for p in protect_pids if p > 2
        )
        root_cmd = (
            "settings put global settings_enable_monitor_phantom_procs false 2>/dev/null || true; "
            "device_config put activity_manager max_phantom_processes 2147483647 2>/dev/null || true; "
            "dumpsys deviceidle whitelist +com.termux >/dev/null 2>&1 || true; "
            "am set-standby-bucket com.termux active 2>/dev/null || true; "
            "am set-inactive com.termux false 2>/dev/null || true; "
            "cmd appops set com.termux RUN_ANY_IN_BACKGROUND allow 2>/dev/null || true; "
            "cmd appops set com.termux RUN_IN_BACKGROUND allow 2>/dev/null || true; "
            "cmd appops set com.termux WAKE_LOCK allow 2>/dev/null || true; "
            "sysctl -w vm.swappiness=80 2>/dev/null || true; "
            "sysctl -w vm.vfs_cache_pressure=120 2>/dev/null || true; "
            "for tp in $(pidof com.termux 2>/dev/null); do echo -900 > /proc/$tp/oom_score_adj 2>/dev/null || true; done; "
            + pid_cmds
        )
        rc_r, _ = await rodar_argv(["su", "-c", _prefixo_path() + root_cmd], timeout=12)
        if rc_r == 0:
            acoes.append(f"Root: Phantom Killer off, com.termux ativo/whitelist e oom_score_adj=-900 em {len(protect_pids)} PID(s) + app Termux")
            _signal9_android_cache["ts"] = 0.0

    if limpar_ram_ociosa:
        ram_antes = _ram_resumo_sync()["ram_usada_pct"]
        if navegador.driver is not None:
            try:
                await asyncio.to_thread(navegador.fechar)
                acoes.append("Navegador Playwright/Chromium ocioso fechado para liberar RAM")
            except Exception:
                pass
        if proc_info["chromium_pids"]:
            for cp in proc_info["chromium_pids"][:20]:
                _encerrar_pid(cp, force=True)
            acoes.append(f"Removido(s) {len(proc_info['chromium_pids'])} processo(s) Chrome/Chromium residual(is)")
        if len(proc_info["servidor_pids"]) > 1:
            stale = [p for p in proc_info["servidor_pids"] if p not in (os.getpid(), os.getppid())]
            for sp in stale:
                _encerrar_pid(sp, force=True)
            if stale:
                acoes.append(f"Encerrada(s) {len(stale)} instancia(s) duplicada(s) de servidor_a30")
        expected_tunnels = 2 if len(proc_info["node_pids"]) > 0 else 1
        if len(proc_info["cloudflared_pids"]) > expected_tunnels:
            def _proc_ctime(p: int) -> float:
                try:
                    return os.stat(f"/proc/{p}").st_ctime if os.path.isdir("/proc") else float(p)
                except Exception:
                    return float(p)
            ordered_cf = sorted(proc_info["cloudflared_pids"], key=_proc_ctime)
            stale_cf = ordered_cf[:-expected_tunnels]
            killed_cf = 0
            for cfp in stale_cf:
                _encerrar_pid(cfp, force=False)
                killed_cf += 1
            if killed_cf:
                acoes.append(f"Encerrado(s) {killed_cf} tunel(is) cloudflared excedente(s)")
        if is_android_env and ram_antes >= 87.0 and has_root:
            await rodar_argv(["su", "-c", _prefixo_path() + "am kill-all 2>/dev/null || true"], timeout=8)
            acoes.append("am kill-all executado para liberar apps Android em cache")

    if acoes:
        _signal9_actions_count += 1
    _signal9_android_cache["ts"] = 0.0
    estado = await coletar_saude_signal9(profundo=True)
    await asyncio.to_thread(_salvar_snapshot_signal9_sync, estado)
    return {"status": "sucesso", "acoes": acoes, "estado": estado}


async def diagnostico_autopsia_signal9() -> Dict[str, Any]:
    atual = await coletar_saude_signal9(profundo=True)
    anterior = _signal9_prev_snapshot
    evidencias_kernel: List[str] = []
    evidencias_logcat: List[str] = []
    is_android_env = str(atual.get("osType", "")).startswith("android")

    if is_android_env and _tem_su():
        rc_d, out_d = await rodar_argv(
            ["su", "-c", _prefixo_path() + 'dmesg 2>/dev/null | grep -iE "oom|lowmemory|lmk|killed process|out of memory|sigkill" | tail -n 20'],
            timeout=8,
        )
        if rc_d == 0 and out_d.strip():
            evidencias_kernel = [ln.strip() for ln in out_d.splitlines() if ln.strip()][:20]

        rc_l, out_l = await rodar_argv(
            ["su", "-c", _prefixo_path() + 'logcat -d -b events,system -t 250 2>/dev/null | grep -iE "phantom|am_kill|lowmemory|lmkd|com.termux|ProcessRecord" | tail -n 20'],
            timeout=8,
        )
        if rc_l == 0 and out_l.strip():
            evidencias_logcat = [ln.strip() for ln in out_l.splitlines() if ln.strip()][:20]

    joined_ev = "\\n".join(evidencias_kernel + evidencias_logcat).lower()
    causas: List[str] = []
    if is_android_env and ("phantom" in joined_ev or (atual.get("phantom_killer_ativo") is True and (atual.get("termux_subprocs", 0) >= 20 or (anterior and anterior.get("termux_subprocs", 0) >= 20)))):
        causas.append("Phantom Process Killer do Android (limite de subprocessos em segundo plano)")
    if any(t in joined_ev for t in ("lmkd", "lowmemory", "out of memory", "oom")) or (anterior and float(anterior.get("ram_usada_pct") or 0) >= 84.0) or float(atual.get("ram_usada_pct") or 0) >= 85.0:
        causas.append("Pressao de RAM / Memoria critica no hospedeiro")
    if is_android_env and anterior and not anterior.get("wake_lock_ativo"):
        causas.append("Suspensao/Doze com tela apagada sem termux-wake-lock")
    if anterior and (int(anterior.get("servidor_count") or 0) > 1 or int(anterior.get("cloudflared_count") or 0) > 2):
        causas.append("Execucao duplicada do script acumulando processos e tuneis")
    if not causas:
        if is_android_env:
            causas.append("Sem queda recente confirmada no kernel Android; monitor preventivo ativo")
        else:
            causas.append(f"Hospedeiro desktop/server ({atual.get('osType', 'pc')}) operacional sem Phantom Killer; supervisao e anti-hibernacao ativos")

    return {
        "status": "sucesso",
        "atual": atual,
        "snapshot_anterior_queda": anterior,
        "evidencias_kernel": evidencias_kernel,
        "evidencias_logcat": evidencias_logcat,
        "causas_provaveis": causas,
    }


async def loop_signal9_guard() -> None:
    global _signal9_last_alert_ts
    ciclo = 0
    while True:
        try:
            await asyncio.sleep(30.0)
            ciclo += 1
            prof = await asyncio.to_thread(detectar_perfil_ambiente)
            is_android_env = str(prof.get("osType", "")).startswith("android")
            if IS_WINDOWS:
                try:
                    ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)  # type: ignore[attr-defined]
                except Exception:
                    pass
                continue
            if not is_android_env:
                continue
            estado = await coletar_saude_signal9(profundo=(ciclo % 10 == 0))
            await asyncio.to_thread(_salvar_snapshot_signal9_sync, estado)

            ram_pct = float(estado.get("ram_usada_pct") or 0.0)
            subprocs = int(estado.get("termux_subprocs") or 0)
            oom_adj = estado.get("oom_score_adj")
            precisa_blindar = (
                (estado.get("root") and estado.get("phantom_killer_ativo") is True)
                or (estado.get("root") and estado.get("bateria_whitelist") is False)
                or (estado.get("root") and oom_adj is not None and oom_adj > -400)
                or not estado.get("wake_lock_ativo")
            )
            pressao_alta = ram_pct >= 88.0 or subprocs >= 24

            if (precisa_blindar or pressao_alta) and (_agora() - _signal9_last_prevent_ts) > 180.0:
                res = await aplicar_blindagem_signal9(limpar_ram_ociosa=pressao_alta)
                estado = res.get("estado") or estado
                if hub.total and (_agora() - _signal9_last_alert_ts) > 90.0:
                    _signal9_last_alert_ts = _agora()
                    await hub.broadcast({
                        "type": "signal9_alert",
                        "risco": estado.get("risco"),
                        "riscos": estado.get("riscos", []),
                        "acoes_aplicadas": res.get("acoes", []),
                        "signal9_guard": _signal9_live_summary,
                    })
        except asyncio.CancelledError:
            break
        except Exception as exc:
            logger.error(f"loop_signal9_guard: {exc}")
            await asyncio.sleep(20.0)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _signal9_prev_snapshot
    _signal9_prev_snapshot = await asyncio.to_thread(_carregar_snapshot_signal9_sync)
    await asyncio.to_thread(_db_init_sync)
    ambiente = await asyncio.to_thread(atualizar_ambiente_webdriver)
    try:
        await aplicar_blindagem_signal9(limpar_ram_ociosa=False)
    except Exception as exc_s9:
        logger.warning(f"Blindagem inicial Signal 9: {exc_s9}")
    logger.info(
        f"A30 v{VERSAO} no ar | CHROME_BIN={ambiente.get('chrome') or 'ausente'} | "
        f"CHROMEDRIVER={ambiente.get('chromedriver') or 'ausente'} | workers={JOB_CONCURRENCY}"
    )
    await _recuperar_jobs_orfaos()
    pool.iniciar()
    tarefas = [
        asyncio.create_task(loop_chroot_idle()),
        asyncio.create_task(loop_telemetria()),
        asyncio.create_task(loop_signal9_guard()),
    ]
    try:
        yield
    finally:
        for t in tarefas:
            t.cancel()
        for t in tarefas:
            try:
                await t
            except (asyncio.CancelledError, Exception):
                pass
        await pool.parar()
        navegador.fechar()
        logger.info("A30 encerrado")


class HeaderTempoASGI:
    """Middleware ASGI puro (evita BaseHTTPMiddleware / 'No response returned')."""

    def __init__(self, asgi_app) -> None:
        self.app = asgi_app

    async def __call__(self, scope, receive, send) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return
        t0 = _agora()

        async def send_wrapper(message) -> None:
            if message.get("type") == "http.response.start":
                headers = list(message.get("headers") or [])
                headers.append((b"x-a30-tempo", f"{(_agora() - t0) * 1000:.1f}ms".encode("latin-1")))
                headers.append((b"x-a30-versao", VERSAO.encode("latin-1")))
                message["headers"] = headers
            await send(message)

        await self.app(scope, receive, send_wrapper)


app = FastAPI(title="A30 Host Command", version=VERSAO, lifespan=lifespan)

_ORIGENS = [o.strip() for o in os.environ.get("A30_CORS_ORIGINS", "*").split(",") if o.strip()]
app.add_middleware(HeaderTempoASGI)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_ORIGENS or ["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-A30-Tempo", "X-A30-Versao"],
)


@app.exception_handler(Exception)
async def _erro_global_json(request: Request, exc: Exception):
    logger.exception(f"Excecao nao tratada em {request.url.path}: {exc}")
    return JSONResponse(
        status_code=500,
        content={
            "status": "erro",
            "saida": f"Erro interno no servidor hospedeiro ({type(exc).__name__}): {exc}",
            "rota": request.url.path,
        },
    )


async def verificar_auth(authorization: Optional[str] = Header(default=None)):
    if not AUTH_TOKEN:
        return
    if authorization != f"Bearer {AUTH_TOKEN}":
        raise HTTPException(status_code=401, detail="Token de autorizacao invalido.")


Auth = [Depends(verificar_auth)]


def ws_autorizado(ws: WebSocket) -> bool:
    if not AUTH_TOKEN:
        return True
    q_token = (ws.query_params.get("token") or "").strip()
    h_auth = (ws.headers.get("authorization") or "").strip()
    return q_token == AUTH_TOKEN or h_auth == f"Bearer {AUTH_TOKEN}"


class ExecRequest(BaseModel):
    comando: str = ""
    tipo: str = "normal"
    timeout: int = 0


class JobStatusRequest(BaseModel):
    job_id: str = ""


class EstruturaRequest(BaseModel):
    caminho: str = "~/"
    max_profundidade: int = 2


class LerArquivoRequest(BaseModel):
    caminho: str = ""
    offset: int = 0
    limite: int = 0


class EscreverArquivoRequest(BaseModel):
    caminho: str = ""
    conteudo: str = ""
    backup: bool = True


class Base64Request(BaseModel):
    caminho: str = ""
    base64: str = ""


class InteragirTelaRequest(BaseModel):
    acao: str = ""
    x: int = 0
    y: int = 0
    texto: str = ""
    codigo: int = 0
    duracao: int = 0


class BuscarRequest(BaseModel):
    query: str = ""
    quantidade: int = 8


class BrowserFrameRequest(BaseModel):
    url: Optional[str] = None
    profileId: Optional[str] = None
    profileMode: Optional[str] = None


class BrowserActionRequest(BaseModel):
    acao: str = "observe"
    url: Optional[str] = None
    seletor: Optional[str] = None
    x: Optional[int] = None
    y: Optional[int] = None
    texto: Optional[str] = None
    submit: Optional[bool] = False
    deltaY: Optional[int] = 480
    codigo: Optional[str] = None
    script: Optional[str] = None
    largura: Optional[int] = None
    altura: Optional[int] = None
    indice: Optional[int] = None
    profileId: Optional[str] = None
    profileMode: Optional[str] = None


class KillProcessRequest(BaseModel):
    pid: int
    package_name: Optional[str] = None
    signal_name: str = "KILL"
    allow_protected: bool = False


class KillBatchTarget(BaseModel):
    pid: int
    package_name: Optional[str] = None


class KillBatchRequest(BaseModel):
    targets: List[KillBatchTarget] = []
    signal_name: str = "KILL"


class ModoEnxutoRequest(BaseModel):
    modo: str = "limpar_seguro"  # limpar_seguro | pausar_gms | restaurar_gms


@app.get("/health")
async def get_health():
    return {
        "status": "ok",
        "versao": VERSAO,
        "engine": "fastapi-uvicorn-ws",
        "ws": hub.total,
        "workers": JOB_CONCURRENCY,
    }


@app.get("/status", dependencies=Auth)
async def get_status():
    ambiente = await asyncio.to_thread(atualizar_ambiente_webdriver)
    runtimes = await asyncio.to_thread(detectar_runtimes)
    host_profile = await asyncio.to_thread(detectar_perfil_ambiente)
    return {
        "status": "online",
        "versao": VERSAO,
        "engine": "fastapi-uvicorn-ws",
        "websocket": True,
        "host_profile": host_profile,
        "chroot": await chroot_status() if str(host_profile.get("osType", "")).startswith("android") else False,
        "browser_stream": True,
        "navegador": navegador.engine,
        "frame": {"formato": FRAME_FORMAT, "qualidade": FRAME_QUALITY, "fps": FRAME_FPS},
        "workers": JOB_CONCURRENCY,
        "ws_clientes": hub.total,
        "runtimes": runtimes,
        "webdriver_env": ambiente,
        "recursos": {
            "jobs": "/jobs",
            "cancelar": "/jobs/cancelar",
            "stream": "/ws/realtime",
            "browser": "/browser/action",
            "chroot": "/chroot/{acao}",
            "metrics": "/metrics",
        },
    }


@app.get("/telemetria", dependencies=Auth)
async def get_telemetria():
    return {"status": "sucesso", "telemetria": await coletar_telemetria(True)}


@app.get("/signal9/status", dependencies=Auth)
async def get_signal9_status():
    try:
        return await diagnostico_autopsia_signal9()
    except Exception as exc:
        logger.exception(f"/signal9/status: {exc}")
        return {"status": "erro", "saida": f"Falha no diagnostico Signal 9: {exc}"}


@app.post("/signal9/blindar", dependencies=Auth)
async def post_signal9_blindar(limpar_ram: bool = True):
    try:
        return await aplicar_blindagem_signal9(limpar_ram_ociosa=bool(limpar_ram))
    except Exception as exc:
        logger.exception(f"/signal9/blindar: {exc}")
        return {"status": "erro", "saida": f"Falha ao blindar contra Signal 9: {exc}"}


@app.get("/processos", dependencies=Auth)
async def get_processos(limite: int = 80):
    try:
        return await coletar_processos(limite)
    except Exception as exc:
        logger.exception(f"/processos: {exc}")
        return {"status": "erro", "saida": f"Falha ao listar processos: {exc}"}


@app.post("/processos/kill", dependencies=Auth)
async def post_kill_processo(req: KillProcessRequest):
    global _telemetria_time
    pid = int(req.pid or 0)
    if pid <= 2 or pid in (os.getpid(), os.getppid()):
        return {"status": "erro", "saida": f"PID {pid} e vital para o kernel ou servidor A30 e nao pode ser encerrado."}

    snap = await coletar_processos(200)
    alvo = next((p for p in snap.get("processos", []) if p["pid"] == pid), None)
    if alvo and alvo.get("protected") and not req.allow_protected:
        return {
            "status": "erro",
            "saida": f"Processo {alvo['name']} (PID {pid}) esta protegido contra encerramento acidental.",
        }

    pkg = (req.package_name or (alvo.get("packageName") if alvo else "") or "").strip()
    sig_num = signal.SIGTERM if (req.signal_name or "").upper() == "TERM" else signal.SIGKILL
    sig_flag = "-15" if sig_num == signal.SIGTERM else "-9"
    has_root = _tem_su()
    acoes: List[str] = []

    try:
        if pkg and _ANDROID_PKG_RE.match(pkg) and pkg != "com.termux" and has_root:
            rc_am, out_am = await rodar_argv(["su", "-c", f"am force-stop {shlex.quote(pkg)}"], timeout=6)
            if rc_am == 0:
                acoes.append(f"am force-stop {pkg}")
            else:
                acoes.append(f"am force-stop fallback ({out_am.strip()})")

        killed_local = False
        try:
            _encerrar_pid(pid, force=(sig_num == signal.SIGKILL))
            killed_local = True
            acoes.append(f"encerrar_pid({pid}, {sig_flag})")
        except ProcessLookupError:
            acoes.append(f"PID {pid} ja encerrado")
        except PermissionError:
            if has_root:
                rc_k, out_k = await rodar_argv(["su", "-c", f"kill {sig_flag} {pid}"], timeout=5)
                if rc_k == 0:
                    killed_local = True
                    acoes.append(f"su kill {sig_flag} {pid}")
                elif not acoes:
                    return {"status": "erro", "saida": out_k.strip() or f"Falha ao encerrar PID {pid} via root."}
            elif not acoes:
                return {"status": "erro", "saida": f"Sem permissao/privilegio para encerrar PID {pid}."}

        if not killed_local and not acoes:
            return {"status": "erro", "saida": f"Nao foi possivel encerrar PID {pid}."}

        _telemetria_time = 0.0
        await asyncio.sleep(0.25)
        ram = _ram_resumo_sync()
        return {
            "status": "sucesso",
            "saida": " · ".join(acoes),
            "ram_total_mb": ram["ram_total_mb"],
            "ram_disponivel_mb": ram["ram_disponivel_mb"],
            "ram_usada_pct": ram["ram_usada_pct"],
        }
    except Exception as exc:
        logger.exception(f"/processos/kill: {exc}")
        return {"status": "erro", "saida": f"Falha ao encerrar PID {pid}: {exc}"}


@app.post("/processos/kill_lote", dependencies=Auth)
async def post_kill_processos_lote(req: KillBatchRequest):
    global _telemetria_time
    if not req.targets:
        return {"status": "erro", "saida": "Nenhum alvo informado para limpeza em lote."}

    snap = await coletar_processos(200)
    mapa = {int(p["pid"]): p for p in snap.get("processos", [])}
    profile = snap.get("host_profile") or await asyncio.to_thread(detectar_perfil_ambiente)
    os_type = str(profile.get("osType", "linux"))
    has_root = bool(profile.get("hasRoot"))
    self_pids = await asyncio.to_thread(_ancestor_pids_sync)

    sig_num = signal.SIGTERM if (req.signal_name or "").upper() == "TERM" else signal.SIGKILL
    sig_flag = "-15" if sig_num == signal.SIGTERM else "-9"

    killed_count = 0
    skipped_protected = 0
    freed_mb = 0.0
    pkgs_para_parar: List[str] = []
    pkgs_vistos: set = set()
    root_pids: List[int] = []
    erros: List[str] = []
    alvos_validos: List[tuple] = []

    for alvo_req in req.targets[:80]:
        pid = int(alvo_req.pid or 0)
        if pid <= 2 or pid in self_pids:
            skipped_protected += 1
            continue
        info = mapa.get(pid)
        if info and info.get("protected"):
            skipped_protected += 1
            continue

        pkg = ((alvo_req.package_name or (info.get("packageName") if info else "")) or "").strip()
        cmd_low = str((info or {}).get("command") or "").lower()
        name_low = str((info or {}).get("name") or "").lower()
        if (
            pkg == "com.termux"
            or (pkg and (pkg in _ENXUTO_ESSENCIAIS_ANDROID or pkg.startswith("com.android.providers.")))
            or name_low in _PROCESSOS_PROTEGIDOS
            or any(tok in cmd_low for tok in _PROTECTED_CMD_TOKENS)
        ):
            skipped_protected += 1
            continue

        alvos_validos.append((pid, pkg, info))

    if os_type == "windows" and alvos_validos:
        pids_str = ",".join(str(p) for p, _, _ in alvos_validos)
        rc_w, out_w = await rodar_argv(
            ["powershell", "-NoProfile", "-Command", f"Stop-Process -Id {pids_str} -Force -ErrorAction SilentlyContinue"],
            timeout=12,
        )
        if rc_w == 0:
            for _, _, info in alvos_validos:
                killed_count += 1
                if info:
                    freed_mb += float(info.get("rssMb") or 0.0)
        else:
            erros.append(out_w.strip() or "Falha Windows Stop-Process")
    else:
        for pid, pkg, info in alvos_validos:
            if pkg and _ANDROID_PKG_RE.match(pkg) and pkg not in pkgs_vistos and has_root and os_type.startswith("android"):
                pkgs_vistos.add(pkg)
                pkgs_para_parar.append(pkg)

            killed_local = False
            try:
                os.kill(pid, sig_num)
                killed_local = True
            except ProcessLookupError:
                killed_local = True
            except PermissionError:
                if has_root:
                    root_pids.append(pid)
            except Exception as exc:
                erros.append(f"PID {pid}: {exc}")

            if killed_local:
                killed_count += 1
                if info:
                    freed_mb += float(info.get("rssMb") or 0.0)

        # Executa TODOS os am force-stop + kill restantes em UMA UNICA chamada su -c (1-2s em vez de 40s!)
        if has_root and (pkgs_para_parar or root_pids):
            batch_cmds: List[str] = []
            for pk in pkgs_para_parar[:40]:
                batch_cmds.append(f"am force-stop {shlex.quote(pk)} 2>/dev/null || true")
            if root_pids:
                pids_joined = " ".join(str(p) for p in root_pids[:80])
                batch_cmds.append(f"kill {sig_flag} {pids_joined} 2>/dev/null || true")
            rc_b, out_b = await rodar_argv(["su", "-c", _prefixo_path() + "; ".join(batch_cmds)], timeout=18)
            if rc_b == 0:
                info_by_pkg_or_pid = {p: inf for p, _, inf in alvos_validos}
                for rp in root_pids:
                    killed_count += 1
                    inf = info_by_pkg_or_pid.get(rp)
                    if inf:
                        freed_mb += float(inf.get("rssMb") or 0.0)
            else:
                erros.append(out_b.strip() or "su batch aviso")

    _telemetria_time = 0.0
    await asyncio.sleep(0.25)
    ram = _ram_resumo_sync()
    resumo = f"{killed_count} processo(s) encerrado(s) (~{round(freed_mb, 1)} MB)"
    if skipped_protected:
        resumo += f" · {skipped_protected} protegido(s) preservado(s)"
    if erros:
        resumo += f" · {len(erros)} aviso(s)"
    return {
        "status": "sucesso",
        "killedCount": killed_count,
        "skippedProtected": skipped_protected,
        "freedEstimateMb": round(freed_mb, 1),
        "ram_total_mb": ram["ram_total_mb"],
        "ram_disponivel_mb": ram["ram_disponivel_mb"],
        "ram_usada_pct": ram["ram_usada_pct"],
        "saida": resumo,
    }


@app.post("/processos/modo_enxuto", dependencies=Auth)
async def post_modo_enxuto(req: ModoEnxutoRequest):
    global _telemetria_time
    modo = (req.modo or "limpar_seguro").strip().lower()
    if modo not in ("limpar_seguro", "pausar_gms", "restaurar_gms"):
        return {"status": "erro", "saida": f"Modo invalido: {modo}"}

    has_root = _tem_su()
    ram_antes = _ram_resumo_sync()
    acoes: List[str] = []
    parados: List[str] = []

    if modo == "restaurar_gms":
        if not has_root:
            return {"status": "erro", "saida": "Root ('su') necessario para restaurar Google Play Services e pacotes pausados."}
        alvo_pkgs = list(_ENXUTO_GMS_PAUSAVEIS)
        try:
            if os.path.isfile(GMS_PAUSED_STATE_FILE):
                salvo = json.load(open(GMS_PAUSED_STATE_FILE, "r", encoding="utf-8"))
                if isinstance(salvo, dict) and isinstance(salvo.get("packages"), list):
                    for pk in salvo["packages"]:
                        if isinstance(pk, str) and pk not in alvo_pkgs:
                            alvo_pkgs.append(pk)
        except Exception:
            pass
        cmds = []
        for pk in alvo_pkgs:
            if not _ANDROID_PKG_RE.match(pk):
                continue
            q = shlex.quote(pk)
            cmds.append(
                f"pm enable --user 0 {q} 2>/dev/null || pm enable {q} 2>/dev/null || true; "
                f"cmd appops set {q} RUN_ANY_IN_BACKGROUND default 2>/dev/null || true; "
                f"cmd appops set {q} RUN_IN_BACKGROUND default 2>/dev/null || true; "
                f"am set-standby-bucket {q} active 2>/dev/null || true"
            )
        await rodar_argv(["su", "-c", _prefixo_path() + "; ".join(cmds)], timeout=25)
        try:
            if os.path.isfile(GMS_PAUSED_STATE_FILE):
                os.remove(GMS_PAUSED_STATE_FILE)
        except Exception:
            pass
        _telemetria_time = 0.0
        await asyncio.sleep(0.5)
        ram_depois = _ram_resumo_sync()
        return {
            "status": "sucesso",
            "modo": modo,
            "gms_pausado": False,
            "pacotes_afetados": alvo_pkgs,
            "ram_antes_mb": ram_antes["ram_disponivel_mb"],
            "ram_depois_mb": ram_depois["ram_disponivel_mb"],
            "ram_ganho_mb": ram_depois["ram_disponivel_mb"] - ram_antes["ram_disponivel_mb"],
            "ram_usada_pct": ram_depois["ram_usada_pct"],
            "saida": "Google Play Services e servicos auxiliares reativados com sucesso.",
        }

    # Etapa comum (limpar_seguro & pausar_gms): limpa zumbis headless e apps em cache
    proc_info = await asyncio.to_thread(_inspecionar_proc_termux_sync)
    if navegador.driver is not None:
        try:
            await asyncio.to_thread(navegador.fechar)
            acoes.append("Navegador headless fechado")
        except Exception:
            pass
    for cp in proc_info.get("chromium_pids", [])[:25]:
        _encerrar_pid(cp, force=True)
    if proc_info.get("chromium_pids"):
        acoes.append(f"{len(proc_info['chromium_pids'])} proc Chrome/Chromium limpo(s)")
    elif not has_root:
        acoes.append("Navegador e residuos headless verificados")

    snap = await coletar_processos(200)
    gms_set = set(_ENXUTO_GMS_PAUSAVEIS)
    for p in snap.get("processos", []):
        if p.get("protected") or p.get("origem") != "android":
            continue
        pkg = (p.get("packageName") or "").strip()
        if not pkg or not _ANDROID_PKG_RE.match(pkg):
            continue
        if pkg in _ENXUTO_ESSENCIAIS_ANDROID or pkg.startswith("com.android.providers."):
            continue
        if modo == "limpar_seguro" and (pkg in gms_set or pkg.startswith("com.google.android.gms")):
            continue
        if pkg not in parados:
            parados.append(pkg)

    if has_root:
        root_cmds = ["am kill-all 2>/dev/null || true"]
        for pkg in parados[:40]:
            root_cmds.append(f"am force-stop {shlex.quote(pkg)} 2>/dev/null || true")
        if modo == "pausar_gms":
            pausados_gms: List[str] = []
            for gk in _ENXUTO_GMS_PAUSAVEIS:
                if not _ANDROID_PKG_RE.match(gk):
                    continue
                qg = shlex.quote(gk)
                pausados_gms.append(gk)
                root_cmds.append(
                    f"cmd appops set {qg} RUN_ANY_IN_BACKGROUND ignore 2>/dev/null || true; "
                    f"cmd appops set {qg} RUN_IN_BACKGROUND ignore 2>/dev/null || true; "
                    f"am set-standby-bucket {qg} restricted 2>/dev/null || true; "
                    f"am force-stop {qg} 2>/dev/null || true; "
                    f"pm disable-user --user 0 {qg} 2>/dev/null || true"
                )
            try:
                os.makedirs(AGENT_STATE_DIR, exist_ok=True)
                with open(GMS_PAUSED_STATE_FILE, "w", encoding="utf-8") as gf:
                    json.dump({"ts": int(_agora()), "packages": pausados_gms}, gf)
            except Exception:
                pass
            acoes.append(f"Google Play Services + bloat pausados via Root ({len(pausados_gms)} pacotes)")
        root_cmds.append("sync; echo 3 > /proc/sys/vm/drop_caches 2>/dev/null || true")
        await rodar_argv(["su", "-c", _prefixo_path() + "; ".join(root_cmds)], timeout=28)
        acoes.append(f"am kill-all + {len(parados)} app(s) em 2o plano encerrados")
    elif modo == "pausar_gms":
        return {
            "status": "erro",
            "saida": "Root ('su') necessario para pausar Google Play Services de forma persistente.",
        }

    _telemetria_time = 0.0
    await asyncio.sleep(0.5)
    ram_depois = _ram_resumo_sync()
    ganho = ram_depois["ram_disponivel_mb"] - ram_antes["ram_disponivel_mb"]
    return {
        "status": "sucesso",
        "modo": modo,
        "gms_pausado": os.path.isfile(GMS_PAUSED_STATE_FILE),
        "pacotes_afetados": parados,
        "ram_antes_mb": ram_antes["ram_disponivel_mb"],
        "ram_depois_mb": ram_depois["ram_disponivel_mb"],
        "ram_ganho_mb": ganho,
        "ram_usada_pct": ram_depois["ram_usada_pct"],
        "saida": f"{' · '.join(acoes)} | RAM livre: {ram_antes['ram_disponivel_mb']} MB -> {ram_depois['ram_disponivel_mb']} MB ({'+' if ganho >= 0 else ''}{ganho} MB, uso {ram_depois['ram_usada_pct']}%)",
    }


@app.get("/metrics", response_class=PlainTextResponse)
async def get_metrics():
    tel = await coletar_telemetria()
    jobs = {r["status"]: r["n"] for r in await db_query("SELECT status, COUNT(*) AS n FROM jobs GROUP BY status")}
    linhas = [
        "# HELP a30_ram_usada_pct RAM usada em porcentagem",
        "# TYPE a30_ram_usada_pct gauge",
        f"a30_ram_usada_pct {tel.get('ram_usada_pct', 0)}",
        "# HELP a30_ram_disponivel_mb RAM disponivel em MB",
        "# TYPE a30_ram_disponivel_mb gauge",
        f"a30_ram_disponivel_mb {tel.get('ram_disponivel_mb', 0)}",
        "# HELP a30_temp_celsius Temperatura das zonas termicas",
        "# TYPE a30_temp_celsius gauge",
    ]
    for zona, valor in (tel.get("temperaturas_celsius") or {}).items():
        if isinstance(valor, (int, float)):
            linhas.append(f'a30_temp_celsius{{zona="{zona}"}} {valor}')
    linhas += ["# HELP a30_jobs_total Jobs por status", "# TYPE a30_jobs_total gauge"]
    for status, qtd in jobs.items():
        linhas.append(f'a30_jobs_total{{status="{status}"}} {qtd}')
    linhas += [
        "# HELP a30_ws_clientes WebSockets conectados",
        "# TYPE a30_ws_clientes gauge",
        f"a30_ws_clientes {hub.total}",
        "# HELP a30_chroot_ativo Chroot Ubuntu ativo",
        "# TYPE a30_chroot_ativo gauge",
        f"a30_chroot_ativo {1 if tel.get('chroot_ubuntu') == 'Ativo' else 0}",
    ]
    return "\\n".join(linhas) + "\\n"


@app.post("/executar", dependencies=Auth)
async def post_executar(req: ExecRequest):
    try:
        r = await executar_comando(req.comando, "normal", req.timeout or 300)
        return {
            "status": "erro" if r.get("motivo") in ("erro_spawn", "erro") else "sucesso",
            "saida": r["saida"],
            "exit_code": r["exit_code"],
            "duracao": r["duracao"],
            "truncado": r["truncado"],
        }
    except Exception as exc:
        logger.exception(f"/executar: {exc}")
        return {"status": "erro", "saida": f"Falha ao executar comando: {exc}", "exit_code": -1}


@app.post("/executar_root", dependencies=Auth)
async def post_executar_root(req: ExecRequest):
    try:
        r = await executar_comando(req.comando, "root", req.timeout or 300)
        return {
            "status": "erro" if r.get("motivo") in ("sem_root", "erro_spawn", "erro") else "sucesso",
            "saida": r["saida"],
            "exit_code": r["exit_code"],
            "duracao": r["duracao"],
            "truncado": r["truncado"],
        }
    except Exception as exc:
        logger.exception(f"/executar_root: {exc}")
        return {"status": "erro", "saida": f"Falha ao executar root: {exc}", "exit_code": -1}


@app.post("/executar_async", dependencies=Auth)
async def post_executar_async(req: ExecRequest):
    try:
        tipo = "root" if req.tipo == "root" else "normal"
        job_id = await pool.enfileirar(req.comando, tipo, req.timeout, "api")
        return {"status": "sucesso", "saida": "Job enfileirado.", "job_id": job_id}
    except Exception as exc:
        logger.exception(f"/executar_async: {exc}")
        return {"status": "erro", "saida": f"Falha ao enfileirar job: {exc}"}


@app.post("/status_job", dependencies=Auth)
async def post_status_job(req: JobStatusRequest):
    linhas = await db_query("SELECT * FROM jobs WHERE id=?", (req.job_id,))
    if not linhas:
        return {"status": "erro", "saida": "Job nao encontrado."}
    j = linhas[0]
    return {
        "status": "sucesso",
        "job_status": j["status"],
        "saida": j.get("saida") or "",
        "exit_code": j.get("exit_code"),
        "tentativas": j.get("tentativas"),
        "criado": j.get("created_at"),
        "iniciado": j.get("started_at"),
        "finalizado": j.get("finished_at"),
    }


@app.get("/jobs", dependencies=Auth)
async def get_jobs(status: str = "", limite: int = 30):
    if status:
        linhas = await db_query(
            "SELECT id,comando,tipo,status,saida,created_at,started_at,finished_at,exit_code,tentativas "
            "FROM jobs WHERE status=? ORDER BY created_at DESC LIMIT ?",
            (status, limite),
        )
    else:
        linhas = await db_query(
            "SELECT id,comando,tipo,status,saida,created_at,started_at,finished_at,exit_code,tentativas "
            "FROM jobs ORDER BY created_at DESC LIMIT ?",
            (limite,),
        )
    return {"status": "sucesso", "total": len(linhas), "jobs": linhas}


@app.post("/jobs/cancelar", dependencies=Auth)
async def post_jobs_cancelar(req: JobStatusRequest):
    if pool.cancelar(req.job_id):
        return {"status": "sucesso", "saida": "cancelamento enviado", "job_id": req.job_id}
    n = await db_exec("UPDATE jobs SET status='CANCELLED' WHERE id=? AND status='PENDING'", (req.job_id,))
    if n > 0:
        await hub.broadcast({"type": "job_done", "job_id": req.job_id, "status": "CANCELLED", "exit_code": -1})
    return {"status": "sucesso", "saida": "job marcado como cancelado", "job_id": req.job_id}


@app.post("/jobs/limpar", dependencies=Auth)
async def post_jobs_limpar(dias: int = 7):
    corte = _agora() - dias * 86400
    n = await db_exec(
        "DELETE FROM jobs WHERE created_at < ? AND status IN ('COMPLETED','FAILED','CANCELLED')",
        (corte,),
    )
    return {"status": "sucesso", "removidos": n}


@app.post("/jobs/repetir", dependencies=Auth)
async def post_jobs_repetir(req: JobStatusRequest):
    linhas = await db_query("SELECT comando, tipo, timeout FROM jobs WHERE id=?", (req.job_id,))
    if not linhas:
        return {"status": "erro", "saida": "Job nao encontrado."}
    j = linhas[0]
    novo = await pool.enfileirar(
        j["comando"], j.get("tipo") or "normal", int(j.get("timeout") or 0), "repeticao"
    )
    return {"status": "sucesso", "job_id": novo}


@app.post("/listar_estrutura", dependencies=Auth)
async def post_listar_estrutura(req: EstruturaRequest):
    itens = await asyncio.to_thread(listar_estrutura_sync, req.caminho, req.max_profundidade)
    return {"status": "sucesso", "itens": itens, "total": len(itens), "raiz": caminho_seguro(req.caminho)}


@app.post("/ler_arquivo", dependencies=Auth)
async def post_ler_arquivo(req: LerArquivoRequest):
    dados = await asyncio.to_thread(ler_arquivo_sync, req.caminho, req.offset, req.limite)
    if "erro" in dados:
        return {"status": "erro", "saida": dados["erro"], **dados}
    return {"status": "sucesso", **dados}


@app.post("/escrever_arquivo", dependencies=Auth)
async def post_escrever_arquivo(req: EscreverArquivoRequest):
    try:
        saida = await asyncio.to_thread(escrever_arquivo_sync, req.caminho, req.conteudo, req.backup)
    except Exception as exc:
        return {"status": "erro", "saida": str(exc)}
    return {"status": "sucesso", "saida": saida}


@app.post("/arquivo/base64", dependencies=Auth)
async def post_arquivo_base64(req: Base64Request):
    try:
        alvo = caminho_seguro(req.caminho)
        os.makedirs(os.path.dirname(alvo) or BASE_DIR, exist_ok=True)
        bruto = base64.b64decode(req.base64, validate=False)
        with open(alvo, "wb") as f:
            f.write(bruto)
        return {"status": "sucesso", "saida": f"{alvo} ({len(bruto)} bytes)"}
    except Exception as exc:
        return {"status": "erro", "saida": str(exc)}


@app.post("/ler_tela", dependencies=Auth)
async def post_ler_tela():
    try:
        return {"status": "sucesso", "conteudo": await ler_tela_android()}
    except Exception as exc:
        return {"status": "erro", "saida": f"Erro ao ler tela: {exc}"}


@app.post("/interagir_tela", dependencies=Auth)
async def post_interagir_tela(req: InteragirTelaRequest):
    if req.acao not in ("tap", "swipe", "texto", "keyevent", "abrir_app", "url"):
        return JSONResponse(status_code=400, content={"status": "erro", "saida": "Acao invalida"})
    saida = await interagir_tela(req.acao, req.x, req.y, req.texto, req.codigo, req.duracao)
    return {"status": "sucesso", "saida": saida}


@app.post("/buscar", dependencies=Auth)
async def post_buscar(req: BuscarRequest):
    try:
        return {"status": "sucesso", "conteudo": await asyncio.to_thread(buscar_sync, req.query, req.quantidade)}
    except Exception as exc:
        return {"status": "erro", "saida": str(exc)}


async def _vnc(acao: str):
    if not _tem_su() or not await chroot_garantir():
        return {
            "status": "erro",
            "saida": "VNC requer root ('su') e chroot Ubuntu configurado no hospedeiro.",
        }
    script = "/root/start_vnc.sh" if acao == "start" else "/root/stop_vnc.sh"
    await vnc_instalar_scripts()
    cmd = f"{_prefixo_path()}{bin_chroot()} run ubuntu -- {script}"
    asyncio.create_task(rodar_argv(["su", "-c", cmd], timeout=30))
    return {
        "status": "sucesso",
        "saida": "VNC iniciado na porta 6080." if acao == "start" else "VNC finalizado.",
    }


@app.post("/start_vnc", dependencies=Auth)
async def post_start_vnc():
    return await _vnc("start")


@app.post("/stop_vnc", dependencies=Auth)
async def post_stop_vnc():
    return await _vnc("stop")


@app.post("/chroot/{acao}", dependencies=Auth)
async def post_chroot(acao: str):
    if acao == "start":
        return {"status": "sucesso", "ativo": await chroot_garantir()}
    if acao == "stop":
        await chroot_parar()
        return {"status": "sucesso", "ativo": False}
    if acao == "run":
        return {"status": "sucesso", "ativo": await chroot_status()}
    return {"status": "erro", "saida": "acao invalida (start|stop|run)"}


def _resposta_frame(frame: Dict[str, Any]) -> Dict[str, Any]:
    return {"status": "sucesso", "frame": frame}


@app.post("/browser/frame", dependencies=Auth)
async def post_browser_frame(req: BrowserFrameRequest):
    try:
        payload: Dict[str, Any] = {"acao": "observe"}
        if req.url:
            payload["url"] = req.url
        if req.profileId:
            payload["profileId"] = req.profileId
        if req.profileMode:
            payload["profileMode"] = req.profileMode
        resultado = await asyncio.to_thread(navegador.acao, payload)
        if not resultado.get("ok"):
            return {"status": "erro", "saida": resultado.get("erro")}
        await hub.broadcast({"type": "browser_frame", "frame": resultado["frame"]})
        return _resposta_frame(resultado["frame"])
    except Exception as exc:
        logger.error(f"/browser/frame: {exc}")
        return {"status": "erro", "saida": f"Erro interno: {exc}"}


@app.post("/browser/action", dependencies=Auth)
async def post_browser_action(req: BrowserActionRequest):
    try:
        resultado = await asyncio.to_thread(navegador.acao, req.model_dump())
        if resultado.get("pdf"):
            return {"status": "sucesso", "pdf": resultado["pdf"]}
        if "study" in resultado:
            return {"status": "sucesso", "study": resultado.get("study")}
        if "resultado" in resultado:
            return {"status": "sucesso", "resultado": resultado.get("resultado")}
        if not resultado.get("ok"):
            return {"status": "erro", "saida": resultado.get("erro")}
        await hub.broadcast({"type": "browser_frame", "frame": resultado["frame"]})
        return _resposta_frame(resultado["frame"])
    except Exception as exc:
        logger.error(f"/browser/action: {exc}")
        return {"status": "erro", "saida": f"Erro interno: {exc}"}


@app.post("/browser/viewport", dependencies=Auth)
async def post_browser_viewport(req: BrowserActionRequest):
    largura = req.largura if req.largura is not None else VIEWPORT_W
    altura = req.altura if req.altura is not None else VIEWPORT_H
    return await post_browser_action(
        BrowserActionRequest(acao="viewport", largura=largura, altura=altura)
    )


@app.post("/browser/reset", dependencies=Auth)
async def post_browser_reset():
    try:
        await asyncio.to_thread(navegador.fechar)
        return {"status": "sucesso", "saida": "navegador reiniciado"}
    except Exception as exc:
        return {"status": "erro", "saida": str(exc)}


@app.post("/screenshot", dependencies=Auth)
async def post_screenshot():
    try:
        frame = await asyncio.to_thread(navegador.capturar)
        return {"status": "sucesso", "mime": frame.get("imageMime", "image/png"), "base64": frame.get("imageBase64", "")}
    except Exception as exc:
        logger.error(f"/screenshot: {exc}")
        return {"status": "erro", "saida": str(exc)}


@app.websocket("/ws/realtime")
async def websocket_realtime(ws: WebSocket):
    if not ws_autorizado(ws):
        await ws.close(code=1008)
        return
    await hub.conectar(ws)
    estado = {"stream": False}
    tarefas: List[asyncio.Task] = []

    async def _stream_browser() -> None:
        while True:
            try:
                if estado["stream"]:
                    frame = dict(await asyncio.to_thread(navegador.capturar))
                    frame.pop("elements", None)
                    await hub.enviar(ws, {"type": "browser_frame", "frame": frame})
                    await asyncio.sleep(1.0 / FRAME_FPS)
                else:
                    await asyncio.sleep(0.3)
            except asyncio.CancelledError:
                break
            except Exception as exc:
                await hub.enviar(ws, {"type": "browser_error", "error": str(exc)})
                estado["stream"] = False
                await asyncio.sleep(1.0)

    try:
        ambiente = await asyncio.to_thread(atualizar_ambiente_webdriver)
        await hub.enviar(ws, {
            "type": "hello",
            "versao": VERSAO,
            "engine": "fastapi-uvicorn-ws",
            "webdriver_env": ambiente,
            "frame_fps": FRAME_FPS,
            "workers": JOB_CONCURRENCY,
            "recursos": await db_query("SELECT id,status FROM jobs ORDER BY created_at DESC LIMIT 5"),
        })
        tarefas.append(asyncio.create_task(_stream_browser()))
        while True:
            raw_msg = await ws.receive_text()
            try:
                msg = json.loads(raw_msg)
            except Exception:
                continue
            if not isinstance(msg, dict):
                continue
            tipo = msg.get("type")

            if tipo == "ping":
                await hub.enviar(ws, {"type": "pong", "ts": int(_agora() * 1000)})
            elif tipo == "telemetry_now":
                await hub.enviar(ws, {"type": "telemetry", "telemetria": await coletar_telemetria(True)})
            elif tipo == "start_stream":
                estado["stream"] = True
                stream_payload: Dict[str, Any] = {"acao": "observe"}
                if msg.get("url"):
                    stream_payload["acao"] = "goto"
                    stream_payload["url"] = msg["url"]
                if msg.get("profileId"):
                    stream_payload["profileId"] = msg["profileId"]
                if msg.get("profileMode"):
                    stream_payload["profileMode"] = msg["profileMode"]
                if msg.get("url") or msg.get("profileId") or msg.get("profileMode"):
                    resultado = await asyncio.to_thread(navegador.acao, stream_payload)
                    if resultado.get("ok"):
                        await hub.enviar(ws, {"type": "browser_frame", "frame": resultado["frame"]})
            elif tipo == "stop_stream":
                estado["stream"] = False
            elif tipo == "browser_action":
                payload = dict(msg.get("payload") or msg)
                payload.pop("type", None)
                resultado = await asyncio.to_thread(navegador.acao, payload)
                if resultado.get("pdf"):
                    await hub.enviar(ws, {"type": "browser_pdf", "pdf": resultado["pdf"]})
                elif "resultado" in resultado:
                    await hub.enviar(ws, {"type": "browser_js", "resultado": resultado.get("resultado")})
                elif resultado.get("ok"):
                    await hub.enviar(ws, {"type": "browser_frame", "frame": resultado["frame"]})
                else:
                    await hub.enviar(ws, {"type": "browser_error", "error": resultado.get("erro")})
            elif tipo == "exec":
                job_id = await pool.enfileirar(
                    msg.get("comando", ""),
                    msg.get("modo", "normal"),
                    int(msg.get("timeout") or 0),
                    "ws",
                )
                await hub.enviar(ws, {"type": "job_new", "job_id": job_id, "comando": str(msg.get("comando", ""))[:200], "status": "PENDING"})
            elif tipo == "cancel":
                await hub.enviar(ws, {"type": "cancel_ack", "ok": pool.cancelar(msg.get("job_id", ""))})
            elif tipo == "subscribe":
                linhas = await db_query("SELECT * FROM jobs WHERE id=?", (msg.get("job_id", ""),))
                await hub.enviar(ws, {"type": "job_snapshot", "job": linhas[0] if linhas else None})
            elif tipo == "screenshot":
                frame = await asyncio.to_thread(navegador.capturar)
                await hub.enviar(ws, {"type": "screenshot", "mime": frame.get("imageMime", "image/png"), "base64": frame.get("imageBase64", "")})
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        logger.error(f"WS /ws/realtime: {exc}")
    finally:
        for t in tarefas:
            t.cancel()
        for t in tarefas:
            try:
                await t
            except (asyncio.CancelledError, Exception):
                pass
        await hub.desconectar(ws)


@app.post("/reiniciar", dependencies=Auth)
async def post_reiniciar():
    if os.environ.get("A30_SUPERVISED") != "1":
        return {
            "status": "erro",
            "saida": "Servidor nao esta rodando sob o supervisor (iniciar_a30.py / start_a30.sh). Reinicie manualmente no hospedeiro.",
        }

    async def _sair():
        await asyncio.sleep(0.4)
        try:
            await asyncio.to_thread(navegador.fechar)
        except Exception:
            pass
        os._exit(42)

    asyncio.create_task(_sair())
    return {"status": "sucesso", "saida": "Reiniciando servidor automaticamente via supervisor..."}


@app.get("/", response_class=PlainTextResponse)
async def raiz():
    return (
        f"A30 Host Command v{VERSAO}\\n\\n"
        f"GET  /health  /status  /telemetria  /metrics  /jobs  /screenshot\\n"
        f"POST /executar  /executar_root  /executar_async  /status_job  /jobs/cancelar  /jobs/repetir  /jobs/limpar  /reiniciar\\n"
        f"POST /listar_estrutura  /ler_arquivo  /escrever_arquivo  /arquivo/base64\\n"
        f"POST /ler_tela  /interagir_tela  /buscar  /start_vnc  /stop_vnc  /chroot/{{acao}}\\n"
        f"POST /browser/frame  /browser/action  /browser/viewport  /browser/reset\\n"
        f"WS   /ws/realtime   (ping, telemetry_now, start_stream, stop_stream,\\n"
        f"                     browser_action, exec, cancel, subscribe, screenshot)\\n"
    )


if __name__ == "__main__":
    _ws_mode = "websockets"
    try:
        import websockets  # noqa: F401
    except Exception:
        try:
            subprocess.run(
                [sys.executable, "-m", "pip", "install", "--no-cache-dir", "websockets"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=90,
                check=False,
            )
            import websockets  # noqa: F401
        except Exception:
            try:
                subprocess.run(
                    [sys.executable, "-m", "pip", "install", "--break-system-packages", "--no-cache-dir", "websockets"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    timeout=90,
                    check=False,
                )
                import websockets  # noqa: F401
            except Exception:
                _ws_mode = "auto"
                logger.warning("Pacote 'websockets' indisponivel; iniciando uvicorn em ws='auto'.")

    uvicorn.run(
        app,
        host=HOST,
        port=PORT,
        ws=_ws_mode,
        ws_ping_interval=25.0,
        ws_ping_timeout=60.0,
        ws_max_size=16 * 1024 * 1024,
        timeout_keep_alive=65,
        log_level="info",
        access_log=False,
    )
`;

export const HOST_STARTUP_SCRIPT_SH = `#!/usr/bin/env bash
# ==============================================================================
# A30 Command - Inicializador / Supervisor v27.4 (FastAPI + Uvicorn + WS)
# ==============================================================================
# Novidades v27.4:
#   1. Trap limpo para SIGINT/SIGTERM (encerra servidor filho e sai do loop sem respawn)
#   2. Libera termux-wake-unlock e ~/.a30_supervisor.pid ao encerrar ou receber sinal
#   3. Encerramento ordenado de OLD_SUP antes de OLD_PIDS (sem race condition e sem matar $$/$PPID)
#   4. Validacao estrita de A30_PORT, A30_FRAME_FPS, A30_FRAME_QUALITY e A30_JOB_CONCURRENCY
#   5. Descoberta prioritaria de Chromium/ChromeDriver no Termux + fallback chroot
#   6. Preserva o servico Tor (~/.a30_tor) ativo entre reinicios
# ==============================================================================
set -u

SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || pwd)"
TERMUX_BIN="/data/data/com.termux/files/usr/bin"
if [ -n "\${PREFIX:-}" ] && [ -d "\${PREFIX}/bin" ]; then
  export PATH="\${PREFIX}/bin:\${PATH}"
elif [ -d "$TERMUX_BIN" ]; then
  export PATH="$TERMUX_BIN:\${PATH}"
fi

if [ -f "$HOME/.a30_env" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$HOME/.a30_env"
  set +a
fi

# ---------------------------------------------------------------- validacao env
_is_uint() {
  case "\${1:-}" in
    ''|*[!0-9]*) return 1 ;;
    *) return 0 ;;
  esac
}

_is_positive_number() {
  printf '%s' "\${1:-}" | grep -Eq '^[0-9]+([.][0-9]+)?$' || return 1
  awk -v v="$1" 'BEGIN { exit (v > 0 && v <= 60) ? 0 : 1 }' 2>/dev/null
}

A30_PORT_RAW="\${A30_PORT:-8000}"
if _is_uint "$A30_PORT_RAW" && [ "$A30_PORT_RAW" -ge 1 ] && [ "$A30_PORT_RAW" -le 65535 ]; then
  export A30_PORT="$A30_PORT_RAW"
else
  echo " [AVISO] A30_PORT invalida ('$A30_PORT_RAW'); usando fallback 8000."
  export A30_PORT="8000"
fi

A30_HOST_RAW="\${A30_HOST:-0.0.0.0}"
export A30_HOST="\${A30_HOST_RAW:-0.0.0.0}"

A30_CONC_RAW="\${A30_JOB_CONCURRENCY:-2}"
if _is_uint "$A30_CONC_RAW" && [ "$A30_CONC_RAW" -ge 1 ] && [ "$A30_CONC_RAW" -le 16 ]; then
  export A30_JOB_CONCURRENCY="$A30_CONC_RAW"
else
  echo " [AVISO] A30_JOB_CONCURRENCY invalida ('$A30_CONC_RAW'); usando fallback 2."
  export A30_JOB_CONCURRENCY="2"
fi

A30_FPS_RAW="\${A30_FRAME_FPS:-1.5}"
if _is_positive_number "$A30_FPS_RAW"; then
  export A30_FRAME_FPS="$A30_FPS_RAW"
else
  echo " [AVISO] A30_FRAME_FPS invalida ('$A30_FPS_RAW'); usando fallback 1.5."
  export A30_FRAME_FPS="1.5"
fi

A30_QUAL_RAW="\${A30_FRAME_QUALITY:-62}"
if _is_uint "$A30_QUAL_RAW" && [ "$A30_QUAL_RAW" -ge 25 ] && [ "$A30_QUAL_RAW" -le 95 ]; then
  export A30_FRAME_QUALITY="$A30_QUAL_RAW"
else
  echo " [AVISO] A30_FRAME_QUALITY invalida ('$A30_QUAL_RAW', aceito 25..95); usando fallback 62."
  export A30_FRAME_QUALITY="62"
fi

export A30_FRAME_FORMAT="\${A30_FRAME_FORMAT:-jpeg}"
if [ "\${A30_RESTART:-1}" = "0" ]; then
  export A30_RESTART="0"
else
  export A30_RESTART="1"
fi
export A30_MAX_OUTPUT="\${A30_MAX_OUTPUT:-400000}"
export A30_CHROOT_IDLE="\${A30_CHROOT_IDLE:-900}"

# ---------------------------------------------------------------- chromium etc
CHROME_CANDIDATES=(
  "\${A30_CHROME_BIN:-}"
  "\${CHROME_BIN:-}"
  "\${TERMUX_BIN}/chromium-browser"
  "\${TERMUX_BIN}/chromium"
  "\${PREFIX:-\${TERMUX_BIN%/bin}}/bin/chromium-browser"
  "\${PREFIX:-\${TERMUX_BIN%/bin}}/bin/chromium"
  "\${PREFIX:-\${TERMUX_BIN%/bin}}/lib/chromium/chrome"
  "\${PREFIX:-\${TERMUX_BIN%/bin}}/lib/chromium/chromium-launcher.sh"
  "/usr/bin/chromium-browser"
  "/usr/bin/chromium"
  "/usr/local/bin/chromium"
  "/usr/local/bin/chromium-browser"
  "/usr/bin/google-chrome"
)

DRIVER_CANDIDATES=(
  "\${A30_CHROMEDRIVER_BIN:-}"
  "\${CHROMEDRIVER_PATH:-}"
  "\${SE_CHROMEDRIVER:-}"
  "\${TERMUX_BIN}/chromedriver"
  "\${PREFIX:-\${TERMUX_BIN%/bin}}/bin/chromedriver"
  "\${PREFIX:-\${TERMUX_BIN%/bin}}/lib/chromium/chromedriver"
  "/usr/bin/chromedriver"
  "/usr/lib/chromium/chromedriver"
  "/usr/local/bin/chromedriver"
)

FOUND_CHROME=""
for c in "\${CHROME_CANDIDATES[@]}"; do
  if [ -n "$c" ] && [ -x "$c" ] && [ ! -d "$c" ]; then FOUND_CHROME="$c"; break; fi
done

if [ -z "$FOUND_CHROME" ]; then
  for nome in chromium-browser chromium google-chrome chrome; do
    r="$(command -v "$nome" 2>/dev/null || true)"
    if [ -n "$r" ] && [ -x "$r" ]; then FOUND_CHROME="$r"; break; fi
  done
fi

FOUND_DRIVER=""
for c in "\${DRIVER_CANDIDATES[@]}"; do
  if [ -n "$c" ] && [ -x "$c" ] && [ ! -d "$c" ]; then FOUND_DRIVER="$c"; break; fi
done

if [ -z "$FOUND_DRIVER" ]; then
  r="$(command -v chromedriver 2>/dev/null || true)"
  if [ -n "$r" ] && [ -x "$r" ]; then FOUND_DRIVER="$r"; fi
fi

echo "======================================================="
echo " A30 Boot v27.4 - FastAPI + Uvicorn + WebSockets"
echo "======================================================="

if [ -n "$FOUND_CHROME" ]; then
  export A30_CHROME_BIN="$FOUND_CHROME"
  export CHROME_BIN="$FOUND_CHROME"
  export CHROMIUM_BIN="$FOUND_CHROME"
  export GOOGLE_CHROME_BIN="$FOUND_CHROME"
  export PATH="$(dirname "$FOUND_CHROME"):\${PATH}"
  echo " [OK]    CHROME_BIN      = $CHROME_BIN"
else
  echo " [AVISO] Chromium nao encontrado (o navegador vai tentar o chroot)."
  echo "         Termux: pkg install x11-repo && pkg install chromium"
fi

if [ -n "$FOUND_DRIVER" ]; then
  export A30_CHROMEDRIVER_BIN="$FOUND_DRIVER"
  export CHROMEDRIVER_PATH="$FOUND_DRIVER"
  export SE_CHROMEDRIVER="$FOUND_DRIVER"
  export PATH="$(dirname "$FOUND_DRIVER"):\${PATH}"
  echo " [OK]    SE_CHROMEDRIVER = $SE_CHROMEDRIVER"
else
  echo " [AVISO] ChromeDriver nao encontrado no Termux (usara o do chroot)."
fi

if [ -d "$HOME/.a30_tor" ] || pgrep -f "$HOME/.a30_tor" >/dev/null 2>&1; then
  echo " [OK]    Tor (~/.a30_tor) preservado entre reinicios."
fi

PY_BIN="python3"
if [ -x "$HOME/a30_venv/bin/python3" ]; then
  PY_BIN="$HOME/a30_venv/bin/python3"
fi

_garantir_pkg_python() {
  local mod="$1"
  local pkg="$2"
  "$PY_BIN" -c "import $mod" >/dev/null 2>&1 && return 0
  echo " [SETUP] Instalando pacote Python: $pkg..."
  "$PY_BIN" -m pip install --no-cache-dir --quiet "$pkg" >/dev/null 2>&1 \\
    || "$PY_BIN" -m pip install --break-system-packages --no-cache-dir --quiet "$pkg" >/dev/null 2>&1 \\
    || "$PY_BIN" -m pip install "$pkg" || true
}

_garantir_pkg_python fastapi fastapi
_garantir_pkg_python uvicorn uvicorn
_garantir_pkg_python websockets websockets
_garantir_pkg_python pydantic pydantic
_garantir_pkg_python requests requests
_garantir_pkg_python bs4 beautifulsoup4
_garantir_pkg_python selenium selenium

if ! "$PY_BIN" -c "import PIL" >/dev/null 2>&1; then
  echo " [DICA]  Instale Pillow para frames JPEG (banda menor): pip install pillow"
fi

SERVER_SCRIPT="\${1:-}"
if [ -z "$SERVER_SCRIPT" ] && [ -f "$SCRIPT_DIR/servidor_a30_v27.py" ]; then
  SERVER_SCRIPT="$SCRIPT_DIR/servidor_a30_v27.py"
fi
if [ -z "$SERVER_SCRIPT" ] && [ -f "$HOME/servidor_a30_v27.py" ]; then
  SERVER_SCRIPT="$HOME/servidor_a30_v27.py"
fi
if [ -z "$SERVER_SCRIPT" ] && [ -f "./servidor_a30_v27.py" ]; then
  SERVER_SCRIPT="./servidor_a30_v27.py"
fi
if [ -z "$SERVER_SCRIPT" ] && [ -f "$SCRIPT_DIR/servidor_a30_v26.py" ]; then
  SERVER_SCRIPT="$SCRIPT_DIR/servidor_a30_v26.py"
fi
if [ -z "$SERVER_SCRIPT" ] && [ -f "$HOME/servidor_a30_v26.py" ]; then
  SERVER_SCRIPT="$HOME/servidor_a30_v26.py"
fi
SERVER_SCRIPT="\${SERVER_SCRIPT:-$HOME/servidor_a30_v27.py}"

if [ ! -f "$SERVER_SCRIPT" ]; then
  echo "[ERRO] Servidor nao encontrado em: $SERVER_SCRIPT"
  exit 1
fi
SERVER_SCRIPT="$(cd "$(dirname "$SERVER_SCRIPT")" && pwd)/$(basename "$SERVER_SCRIPT")"

TMP_DIR="\${TMPDIR:-/tmp}"
if [ ! -d "$TMP_DIR" ] || [ ! -w "$TMP_DIR" ]; then
  TMP_DIR="$HOME"
fi
echo -n " [CHECK] Sintaxe do servidor... "
if ! "$PY_BIN" -m py_compile "$SERVER_SCRIPT" 2>"$TMP_DIR/a30_syntax.err"; then
  echo "FALHOU"
  cat "$TMP_DIR/a30_syntax.err"
  rm -f "$TMP_DIR/a30_syntax.err"
  exit 1
fi
rm -f "$TMP_DIR/a30_syntax.err"
echo "ok"

# ---------------------------------------------------------------- anti-corrida
SUPERVISOR_PID_FILE="$HOME/.a30_supervisor.pid"
OLD_SUP=""
if [ "\${A30_KILL_OLD:-1}" = "1" ]; then
  if [ -f "$SUPERVISOR_PID_FILE" ]; then
    OLD_SUP="$(tr -dc '0-9' < "$SUPERVISOR_PID_FILE" 2>/dev/null || true)"
    if [ -n "$OLD_SUP" ] && [ "$OLD_SUP" != "$$" ] && [ "$OLD_SUP" != "$PPID" ] && kill -0 "$OLD_SUP" 2>/dev/null; then
      echo " [STOP]  encerrando supervisor antigo (pid $OLD_SUP)"
      kill -TERM "$OLD_SUP" 2>/dev/null || true
      for _ in 1 2 3 4 5; do
        kill -0 "$OLD_SUP" 2>/dev/null || break
        sleep 0.5
      done
      if kill -0 "$OLD_SUP" 2>/dev/null; then
        kill -KILL "$OLD_SUP" 2>/dev/null || true
        sleep 0.5
      fi
    fi
  fi

  OLD_PIDS="$(pgrep -f "servidor_a30_v[0-9]*\\.py" 2>/dev/null || true)"
  KILLED_ANY=0
  for pid in $OLD_PIDS; do
    [ "$pid" = "$$" ] && continue
    [ "$pid" = "$PPID" ] && continue
    [ -n "$OLD_SUP" ] && [ "$pid" = "$OLD_SUP" ] && continue
    echo " [STOP]  encerrando instancia antiga (pid $pid)"
    kill -TERM "$pid" 2>/dev/null || true
    KILLED_ANY=1
  done
  if [ "$KILLED_ANY" = "1" ]; then
    sleep 1
    for pid in $OLD_PIDS; do
      [ "$pid" = "$$" ] && continue
      [ "$pid" = "$PPID" ] && continue
      [ -n "$OLD_SUP" ] && [ "$pid" = "$OLD_SUP" ] && continue
      if kill -0 "$pid" 2>/dev/null; then
        kill -KILL "$pid" 2>/dev/null || true
      fi
    done
    sleep 0.5
  fi
fi

# ---------------------------------------------------------------- lock & sinais
STOPPING=0
SERVER_PID=""
WAKE_HELD=0

echo "$$" > "$SUPERVISOR_PID_FILE"
if command -v termux-wake-lock >/dev/null 2>&1; then
  if termux-wake-lock 2>/dev/null; then
    WAKE_HELD=1
    date +%s > "$HOME/.a30_wake_lock_active" 2>/dev/null || true
    echo " [OK]    termux-wake-lock ativo (impede suspensao de Wi-Fi/CPU)"
  fi
fi

# Blindagem Root anti-Signal 9 no boot (apenas se root real existir, sem spam do su do Termux)
HAS_REAL_ROOT=0
if [ "$(id -u 2>/dev/null || echo 1000)" = "0" ]; then
  HAS_REAL_ROOT=1
elif command -v su >/dev/null 2>&1; then
  if [ "$(su -c 'id -u' </dev/null 2>/dev/null | tr -dc '0-9')" = "0" ]; then
    HAS_REAL_ROOT=1
  fi
fi

if [ "$HAS_REAL_ROOT" = "1" ]; then
  su -c 'settings put global settings_enable_monitor_phantom_procs false 2>/dev/null || true; device_config put activity_manager max_phantom_processes 2147483647 2>/dev/null || true; dumpsys deviceidle whitelist +com.termux >/dev/null 2>&1 || true; am set-standby-bucket com.termux active 2>/dev/null || true; am set-inactive com.termux false 2>/dev/null || true; cmd appops set com.termux RUN_ANY_IN_BACKGROUND allow 2>/dev/null || true; cmd appops set com.termux RUN_IN_BACKGROUND allow 2>/dev/null || true; cmd appops set com.termux WAKE_LOCK allow 2>/dev/null || true; for tp in $(pidof com.termux 2>/dev/null); do echo -900 > /proc/$tp/oom_score_adj 2>/dev/null || true; done' </dev/null >/dev/null 2>&1 || true
  echo " [OK]    Blindagem Root anti-Signal 9 aplicada (Phantom Killer off + Doze/OneUI + OOM)"
fi

cleanup_a30() {
  if [ -f "$SUPERVISOR_PID_FILE" ]; then
    local pid_atual
    pid_atual="$(tr -dc '0-9' < "$SUPERVISOR_PID_FILE" 2>/dev/null || true)"
    if [ -z "$pid_atual" ] || [ "$pid_atual" = "$$" ]; then
      rm -f "$SUPERVISOR_PID_FILE"
    fi
  fi
  if [ "$WAKE_HELD" = "1" ] && command -v termux-wake-unlock >/dev/null 2>&1; then
    termux-wake-unlock 2>/dev/null || true
    rm -f "$HOME/.a30_wake_lock_active" 2>/dev/null || true
    WAKE_HELD=0
  fi
}

on_signal() {
  STOPPING=1
  trap - INT TERM
  echo ""
  echo "[A30] sinal recebido; encerrando supervisor e servidor..."
  if [ -n "\${SERVER_PID:-}" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill -TERM "$SERVER_PID" 2>/dev/null || true
    for _ in 1 2 3 4 5 6; do
      kill -0 "$SERVER_PID" 2>/dev/null || break
      sleep 0.5
    done
    if kill -0 "$SERVER_PID" 2>/dev/null; then
      kill -KILL "$SERVER_PID" 2>/dev/null || true
    fi
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  SERVER_PID=""
  cleanup_a30
  exit 0
}

trap on_signal INT TERM
trap cleanup_a30 EXIT

export PYTHONUNBUFFERED=1
export A30_SUPERVISED=1
echo "======================================================="
echo " Porta     : $A30_PORT   (host $A30_HOST)"
echo " Workers   : $A30_JOB_CONCURRENCY   |  Frame FPS: $A30_FRAME_FPS ($A30_FRAME_FORMAT q=$A30_FRAME_QUALITY)"
echo " Arquivo   : $SERVER_SCRIPT"
echo " Reinicio  : $([ "$A30_RESTART" = "1" ] && echo 'automatico' || echo 'desligado')"
echo "======================================================="

TENTATIVAS=0
while true; do
  [ "$STOPPING" = "1" ] && break
  TENTATIVAS=$((TENTATIVAS + 1))
  "$PY_BIN" "$SERVER_SCRIPT" &
  SERVER_PID=$!
  wait "$SERVER_PID"
  CODIGO=$?
  SERVER_PID=""

  if [ "$STOPPING" = "1" ]; then
    break
  fi
  if [ "$CODIGO" -eq 0 ] || [ "$A30_RESTART" != "1" ]; then
    echo "[A30] servidor encerrado (codigo $CODIGO)."
    exit "$CODIGO"
  fi
  ESPERA=$(( TENTATIVAS < 5 ? 3 : 10 ))
  echo "[A30] caiu (codigo $CODIGO). Reiniciando em \${ESPERA}s (tentativa $TENTATIVAS)..."
  sleep "$ESPERA" &
  wait $! 2>/dev/null || true
done
exit 0
`;

export const HOST_STACK_SCRIPT_SH = `#!/usr/bin/env bash
# ==============================================================================
# A30 Command - Subida Blindada Anti-Signal 9 (~/subir_tudo_a30.sh v28.1)
# ==============================================================================
# Segredos fora do script:
#   Crie uma unica vez no Termux (~/.a30_env, chmod 600):
#     A30_TELEGRAM_TOKEN="seu_bot_token"
#     A30_CHAT_ID="seu_chat_id"
#     A30_AUTH_TOKEN="seu_token_api"
# ==============================================================================
set -u

SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || pwd)"
TERMUX_BIN="/data/data/com.termux/files/usr/bin"
[ -d "$TERMUX_BIN" ] && export PATH="$TERMUX_BIN:\${PATH}"

if [ -f "$HOME/.a30_env" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$HOME/.a30_env"
  set +a
fi

TG_TOKEN="\${A30_TELEGRAM_TOKEN:-}"
TG_CHAT_ID="\${A30_CHAT_ID:-}"

if [ -z "$TG_TOKEN" ] || [ -z "$TG_CHAT_ID" ]; then
  python3 - "$HOME/.a30_env" "$HOME" <<'PY' 2>/dev/null || true
import os, pathlib, re, sys

env_path = pathlib.Path(sys.argv[1])
home = pathlib.Path(sys.argv[2])
existing = {}
if env_path.exists():
    for ln in env_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        m = re.match(r'^\\s*(?:export\\s+)?([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*(.+?)\\s*$', ln)
        if m:
            existing[m.group(1)] = m.group(2).strip().strip('"').strip("'")

tok = existing.get("A30_TELEGRAM_TOKEN", "")
cid = existing.get("A30_CHAT_ID", "")

if not tok or not cid:
    cands = sorted(home.glob("subir_tudo_a30.sh.bak*"), reverse=True)
    cands += [home / "subir_tudo_a30.sh.old"]
    for p in cands:
        if not p.is_file():
            continue
        txt = p.read_text(encoding="utf-8", errors="ignore")
        if not tok:
            m = re.search(r'(?:TG_TOKEN|A30_TELEGRAM_TOKEN)="\\$\\{A30_TELEGRAM_TOKEN:-([^"}]+)\\}"', txt)
            if not m:
                m = re.search(r'(?:TG_TOKEN|A30_TELEGRAM_TOKEN)=["\\']?([0-9]+:[A-Za-z0-9_-]{20,})["\\']?', txt)
            if m:
                tok = m.group(1).strip()
        if not cid:
            m = re.search(r'(?:TG_CHAT_ID|A30_CHAT_ID)="\\$\\{A30_CHAT_ID:-([^"}]+)\\}"', txt)
            if not m:
                m = re.search(r'(?:TG_CHAT_ID|A30_CHAT_ID)=["\\']?(-?[0-9]{5,})["\\']?', txt)
            if m:
                cid = m.group(1).strip()
        if tok and cid:
            break

if tok or cid:
    if tok:
        existing["A30_TELEGRAM_TOKEN"] = tok
    if cid:
        existing["A30_CHAT_ID"] = cid
    lines = [f'{k}="{v}"' for k, v in existing.items() if v]
    env_path.write_text("\\n".join(lines) + "\\n", encoding="utf-8")
    os.chmod(env_path, 0o600)
PY
  if [ -f "$HOME/.a30_env" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$HOME/.a30_env"
    set +a
    TG_TOKEN="\${A30_TELEGRAM_TOKEN:-}"
    TG_CHAT_ID="\${A30_CHAT_ID:-}"
  fi
fi

if { [ -z "$TG_TOKEN" ] || [ -z "$TG_CHAT_ID" ]; } && [ -t 0 ]; then
  echo " [SETUP] Configure uma unica vez o Telegram (sera salvo em ~/.a30_env):"
  if [ -z "$TG_TOKEN" ]; then
    printf "         A30_TELEGRAM_TOKEN (Enter para pular): "
    read -r INPUT_TG_TOKEN || true
    TG_TOKEN="\${INPUT_TG_TOKEN:-}"
  fi
  if [ -n "$TG_TOKEN" ] && [ -z "$TG_CHAT_ID" ]; then
    printf "         A30_CHAT_ID: "
    read -r INPUT_TG_CHAT_ID || true
    TG_CHAT_ID="\${INPUT_TG_CHAT_ID:-}"
  fi
  if [ -n "$TG_TOKEN" ] && [ -n "$TG_CHAT_ID" ]; then
    touch "$HOME/.a30_env"
    chmod 600 "$HOME/.a30_env"
    python3 - "$HOME/.a30_env" "$TG_TOKEN" "$TG_CHAT_ID" <<'PY' 2>/dev/null || true
import os, pathlib, re, sys
p = pathlib.Path(sys.argv[1])
tok, cid = sys.argv[2], sys.argv[3]
lines = []
if p.exists():
    for ln in p.read_text(encoding="utf-8", errors="ignore").splitlines():
        if re.match(r'^\\s*(?:export\\s+)?(A30_TELEGRAM_TOKEN|A30_CHAT_ID)=', ln):
            continue
        if ln.strip():
            lines.append(ln)
lines.append(f'A30_TELEGRAM_TOKEN="{tok}"')
lines.append(f'A30_CHAT_ID="{cid}"')
p.write_text("\\n".join(lines) + "\\n", encoding="utf-8")
os.chmod(p, 0o600)
PY
    echo " [OK]    Salvo em ~/.a30_env (nao precisara digitar novamente)."
  fi
fi

A30_TUNEIS="\${A30_TUNEIS:-2}"
APP_MODE="\${A30_APP_MODE:-prod}"
SERVER_SCRIPT=""
APP_DIR=""

while [ $# -gt 0 ]; do
  case "$1" in
    --1-tunel|--api-only)
      A30_TUNEIS="1"
      ;;
    --2-tuneis|--com-app)
      A30_TUNEIS="2"
      ;;
    --dev)
      APP_MODE="dev"
      ;;
    --prod)
      APP_MODE="prod"
      ;;
    -h|--help)
      echo "Uso: bash ~/subir_tudo_a30.sh [--1-tunel|--2-tuneis] [servidor_a30_v27.py] [a30-command-app]"
      echo "  Padrao: 2 tuneis (API :8000 + App web local :4173 quando existir) + envio dos 2 links no Telegram"
      echo "  --1-tunel / --api-only: sobe somente API (:8000) com 1 tunel"
      exit 0
      ;;
    *)
      if [ -z "$SERVER_SCRIPT" ]; then
        SERVER_SCRIPT="$1"
      elif [ -z "$APP_DIR" ]; then
        APP_DIR="$1"
      fi
      ;;
  esac
  shift
done

if [ -z "$SERVER_SCRIPT" ]; then
  if [ -f "$SCRIPT_DIR/servidor_a30_v27.py" ]; then
    SERVER_SCRIPT="$SCRIPT_DIR/servidor_a30_v27.py"
  else
    SERVER_SCRIPT="$HOME/servidor_a30_v27.py"
  fi
fi
if [ -z "$APP_DIR" ]; then
  if [ -f "$SCRIPT_DIR/a30-command-app/package.json" ]; then
    APP_DIR="$SCRIPT_DIR/a30-command-app"
  else
    APP_DIR="$HOME/a30-command-app"
  fi
fi
START_SCRIPT="$HOME/start_a30.sh"
if [ -f "$SCRIPT_DIR/start_a30.sh" ]; then
  START_SCRIPT="$SCRIPT_DIR/start_a30.sh"
fi
PORTA_API="\${A30_PORT:-8000}"
PORTA_APP="\${A30_APP_PORT:-4173}"

LOG_SRV="$HOME/a30_server.log"
LOG_APP="$HOME/a30_app.log"
LOG_TUN_API="$HOME/a30_tunnel_api.log"
LOG_TUN_APP="$HOME/a30_tunnel_app.log"
STACK_PID_FILE="$HOME/.a30_stack.pid"

chmod +x "$START_SCRIPT" "$HOME/start_a30.sh" 2>/dev/null || true

# ------------------------------------------------ Blindagem Anti-Signal 9 (Root + WakeLock)
WAKE_HELD=0
if command -v termux-wake-lock >/dev/null 2>&1; then
  if termux-wake-lock 2>/dev/null; then
    WAKE_HELD=1
    date +%s > "$HOME/.a30_wake_lock_active" 2>/dev/null || true
    echo " [OK]    termux-wake-lock ativo"
  fi
fi

HAS_REAL_ROOT=0
if [ "$(id -u 2>/dev/null || echo 1000)" = "0" ]; then
  HAS_REAL_ROOT=1
elif command -v su >/dev/null 2>&1; then
  if [ "$(su -c 'id -u' </dev/null 2>/dev/null | tr -dc '0-9')" = "0" ]; then
    HAS_REAL_ROOT=1
  fi
fi

aplicar_blindagem_root() {
  if [ "$HAS_REAL_ROOT" = "1" ]; then
    su -c 'settings put global settings_enable_monitor_phantom_procs false 2>/dev/null || true; device_config put activity_manager max_phantom_processes 2147483647 2>/dev/null || true; dumpsys deviceidle whitelist +com.termux >/dev/null 2>&1 || true; am set-standby-bucket com.termux active 2>/dev/null || true; am set-inactive com.termux false 2>/dev/null || true; cmd appops set com.termux RUN_ANY_IN_BACKGROUND allow 2>/dev/null || true; cmd appops set com.termux RUN_IN_BACKGROUND allow 2>/dev/null || true; cmd appops set com.termux WAKE_LOCK allow 2>/dev/null || true; sysctl -w vm.swappiness=80 2>/dev/null || true; sysctl -w vm.vfs_cache_pressure=120 2>/dev/null || true; for tp in $(pidof com.termux 2>/dev/null); do echo -900 > /proc/$tp/oom_score_adj 2>/dev/null || true; done' </dev/null >/dev/null 2>&1 || true
    su -c "echo -900 > /proc/$$/oom_score_adj 2>/dev/null || true" </dev/null >/dev/null 2>&1 || true
    echo " [OK]    Blindagem Root anti-Signal 9 aplicada (Termux + Phantom Killer + OneUI + ZRAM)"
  fi
}
aplicar_blindagem_root

proteger_pid_oom() {
  local p="$1"
  if [ -n "$p" ] && [ "$HAS_REAL_ROOT" = "1" ]; then
    su -c "echo -900 > /proc/$p/oom_score_adj 2>/dev/null || true" </dev/null >/dev/null 2>&1 || true
  fi
}

# ------------------------------------------------ Limpeza segura (evita instâncias duplicadas)
SELF_PIDS=" $$ $PPID $(ps -o ppid= -p "$PPID" 2>/dev/null | tr -d ' ' || true) "
_eh_ancestral() {
  case "$SELF_PIDS" in
    *" $1 "*) return 0 ;;
    *) return 1 ;;
  esac
}

if [ -f "$STACK_PID_FILE" ]; then
  OLD_STACK="$(tr -dc '0-9' < "$STACK_PID_FILE" 2>/dev/null || true)"
  if [ -n "$OLD_STACK" ] && ! _eh_ancestral "$OLD_STACK" && kill -0 "$OLD_STACK" 2>/dev/null; then
    kill -TERM "$OLD_STACK" 2>/dev/null || true
    sleep 1
    kill -KILL "$OLD_STACK" 2>/dev/null || true
  fi
fi
echo "$$" > "$STACK_PID_FILE"

for pat in "cloudflared" "servidor_a30" "start_a30\\.sh" "subir_tudo_a30\\.sh" "iniciar_a30\\.py" "tsx.*server\\.ts" "node.*server\\.ts" "a30-command-app" "uvicorn" "vite" "npm.*run dev" "_a30_app_supervisor" "_a30_tun_supervisor"; do
  for pid in $(pgrep -f "$pat" 2>/dev/null || true); do
    _eh_ancestral "$pid" && continue
    kill -TERM "$pid" 2>/dev/null || true
  done
done
sleep 1.2
for pat in "cloudflared" "servidor_a30" "start_a30\\.sh" "subir_tudo_a30\\.sh" "iniciar_a30\\.py" "tsx.*server\\.ts" "node.*server\\.ts" "a30-command-app" "uvicorn" "vite" "_a30_app_supervisor" "_a30_tun_supervisor"; do
  for pid in $(pgrep -f "$pat" 2>/dev/null || true); do
    _eh_ancestral "$pid" && continue
    kill -KILL "$pid" 2>/dev/null || true
  done
done
if command -v fuser >/dev/null 2>&1; then
  fuser -k "\${PORTA_API}/tcp" >/dev/null 2>&1 || true
  fuser -k "\${PORTA_APP}/tcp" >/dev/null 2>&1 || true
fi

preparar_vite_hosts() {
  python3 - "$APP_DIR" <<'PY'
import pathlib, re, shutil, sys

app_dir = pathlib.Path(sys.argv[1])
if not app_dir.exists():
    sys.exit(0)
cfg = app_dir / "vite.config.ts"
bak = app_dir / "vite.config.ts.bak"
if bak.exists():
    txt = bak.read_text(encoding="utf-8")
else:
    if cfg.exists():
        shutil.copy2(cfg, bak)
    txt = cfg.read_text(encoding="utf-8") if cfg.exists() else """import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig(() => ({
  plugins: [react()],
  server: { host: true, allowedHosts: ['.trycloudflare.com'] },
}));
"""
if "allowedHosts:" in txt:
    txt = re.sub(r"allowedHosts\\s*:\\s*(\\[[^\\]]*\\]|true|false)", "allowedHosts: ['.trycloudflare.com']", txt)
elif re.search(r"\\bserver\\s*:\\s*\\{", txt):
    txt = re.sub(r"(\\bserver\\s*:\\s*\\{)", r"\\1\\n      allowedHosts: ['.trycloudflare.com'],", txt, count=1)
cfg.write_text(txt, encoding="utf-8")
PY
}

_http_ok() {
  local url="$1"
  if command -v curl >/dev/null 2>&1; then
    curl -fsS --max-time 2 -o /dev/null "$url" 2>/dev/null
    return $?
  fi
  python3 - "$url" <<'PY' >/dev/null 2>&1
import sys, urllib.request
with urllib.request.urlopen(sys.argv[1], timeout=2) as r:
    sys.exit(0 if 200 <= r.status < 400 else 1)
PY
}

_detectar_versao_app() {
  python3 - "$APP_DIR" <<'PY' 2>/dev/null || true
import pathlib, re, sys
p = pathlib.Path(sys.argv[1]) / "src" / "lib" / "hostScriptTemplate.ts"
if p.is_file():
    m = re.search(r"HOST_SERVER_VERSION\\s*=\\s*([^\\s;]+)", p.read_text(encoding="utf-8", errors="ignore"))
    if m:
        print(m.group(1).strip(chr(39) + chr(34)))
PY
}

APP_SUPERVISOR_STOP=0
APP_PID_FILE="$HOME/.a30_webapp.pid"
APP_PORT_FILE="$HOME/.a30_app_port"
APP_DIR_FILE="$HOME/.a30_app_dir"
APP_READY=0
API_READY=0

_garantir_node_funcional() {
  if node -v >/dev/null 2>&1 && npm --version >/dev/null 2>&1; then
    return 0
  fi
  if [ -d "/data/data/com.termux/files/usr" ] && command -v pkg >/dev/null 2>&1; then
    echo " [FIX] Node.js falhou ao iniciar; tentando reparar libicu + nodejs-lts no Termux..." >> "$LOG_APP"
    DEBIAN_FRONTEND=noninteractive pkg update -y >/dev/null 2>&1 || true
    DEBIAN_FRONTEND=noninteractive pkg install -y -o Dpkg::Options::="--force-confdef" -o Dpkg::Options::="--force-confold" libicu c-ares libuv libc++ openssl libsqlite zlib nodejs-lts >> "$LOG_APP" 2>&1 || true
    if ! node -v >/dev/null 2>&1; then
      DEBIAN_FRONTEND=noninteractive pkg upgrade -y -o Dpkg::Options::="--force-confdef" -o Dpkg::Options::="--force-confold" >> "$LOG_APP" 2>&1 || true
      DEBIAN_FRONTEND=noninteractive pkg install -y -o Dpkg::Options::="--force-confdef" -o Dpkg::Options::="--force-confold" libicu nodejs-lts >> "$LOG_APP" 2>&1 || true
    fi
    if ! node -v >/dev/null 2>&1; then
      DEBIAN_FRONTEND=noninteractive pkg install -y -o Dpkg::Options::="--force-confdef" -o Dpkg::Options::="--force-confold" nodejs >> "$LOG_APP" 2>&1 || true
    fi
  fi
  node -v >/dev/null 2>&1 && npm --version >/dev/null 2>&1
}

_supervisionar_app() {
  local tag="_a30_app_supervisor"
  : "$tag"
  printf '%s' "$PORTA_APP" > "$APP_PORT_FILE" 2>/dev/null || true
  printf '%s' "$APP_DIR" > "$APP_DIR_FILE" 2>/dev/null || true
  if ! _garantir_node_funcional; then
    echo " [ERRO] Node.js/npm nao executou (ex.: falta libicu). Corrija com: pkg upgrade && pkg install libicu nodejs-lts" >> "$LOG_APP"
    return 1
  fi
  if [ ! -d "$APP_DIR/node_modules" ] || [ ! -x "$APP_DIR/node_modules/.bin/tsx" ] || [ ! -d "$APP_DIR/node_modules/express" ]; then
    echo " [SETUP] Instalando dependencias Node do a30-command-app..." >> "$LOG_APP"
    npm --prefix "$APP_DIR" install --legacy-peer-deps --no-audit --no-fund >> "$LOG_APP" 2>&1 || true
  fi
  while [ "$APP_SUPERVISOR_STOP" = "0" ]; do
    if [ "$APP_MODE" != "dev" ] && [ ! -f "$APP_DIR/dist/index.html" ]; then
      echo " [BUILD] Gerando dist/ leve de producao para poupar RAM..." >> "$LOG_APP"
      NODE_OPTIONS="\${NODE_OPTIONS:---max-old-space-size=512}" npm --prefix "$APP_DIR" run build >> "$LOG_APP" 2>&1 || true
    fi

    local TSX_BIN="$APP_DIR/node_modules/.bin/tsx"
    if [ "$APP_MODE" != "dev" ] && [ -f "$APP_DIR/dist/index.html" ] && [ -x "$TSX_BIN" ]; then
      (cd "$APP_DIR" && PORT="$PORTA_APP" NODE_ENV="production" NODE_OPTIONS="\${NODE_OPTIONS:---max-old-space-size=384}" "$TSX_BIN" "$APP_DIR/server.ts") >> "$LOG_APP" 2>&1 &
    elif [ "$APP_MODE" != "dev" ] && [ -f "$APP_DIR/dist/index.html" ]; then
      (cd "$APP_DIR" && PORT="$PORTA_APP" NODE_ENV="production" NODE_OPTIONS="\${NODE_OPTIONS:---max-old-space-size=384}" npx --yes tsx "$APP_DIR/server.ts") >> "$LOG_APP" 2>&1 &
    else
      (cd "$APP_DIR" && PORT="$PORTA_APP" APP_PORT="$PORTA_APP" VITE_PORT="$PORTA_APP" NODE_OPTIONS="\${NODE_OPTIONS:---max-old-space-size=512}" npm run dev) >> "$LOG_APP" 2>&1 &
    fi
    local CHILD_PID=$!
    echo "$CHILD_PID" > "$APP_PID_FILE" 2>/dev/null || true
    proteger_pid_oom "$CHILD_PID"
    wait "$CHILD_PID" 2>/dev/null || true
    [ "$APP_SUPERVISOR_STOP" = "1" ] && break
    if ! node -v >/dev/null 2>&1; then
      echo " [ERRO] Node.js parou por falha de biblioteca compartilhada; interrompendo loop do painel." >> "$LOG_APP"
      break
    fi
    echo " [APP-SUP] App web encerrou; reiniciando automaticamente em 2s na porta $PORTA_APP..." >> "$LOG_APP"
    sleep 2
  done
}

_supervisionar_tunel() {
  local porta="$1"
  local logfile="$2"
  while [ "$APP_SUPERVISOR_STOP" = "0" ]; do
    cloudflared tunnel --no-autoupdate --protocol http2 --ha-connections 1 --url "http://127.0.0.1:\${porta}" >> "$logfile" 2>&1 &
    local TPID=$!
    proteger_pid_oom "$TPID"
    wait "$TPID" 2>/dev/null || true
    [ "$APP_SUPERVISOR_STOP" = "1" ] && break
    sleep 3
  done
}

iniciar_app() {
  printf '%s' "$PORTA_APP" > "$APP_PORT_FILE" 2>/dev/null || true
  printf '%s' "$APP_DIR" > "$APP_DIR_FILE" 2>/dev/null || true
  _supervisionar_app &
  APP_PID=$!
  echo "$APP_PID" > "$HOME/.a30_app_supervisor.pid" 2>/dev/null || true
  proteger_pid_oom "$APP_PID"

  APP_READY=0
  for _ in $(seq 1 60); do
    if _http_ok "http://127.0.0.1:\${PORTA_APP}/"; then
      APP_READY=1
      break
    fi
    sleep 1
  done
}

enviar_tg() {
  local msg="$1"
  if [ -z "$TG_TOKEN" ] || [ -z "$TG_CHAT_ID" ]; then
    return 0
  fi
  curl -s -X POST "https://api.telegram.org/bot\${TG_TOKEN}/sendMessage" \\
    -d "chat_id=\${TG_CHAT_ID}" \\
    --data-urlencode "text=\${msg}" >/dev/null || true
}

SRV_PID=""
TUN_API_PID=""
APP_PID=""
TUN_APP_PID=""

limpar() {
  APP_SUPERVISOR_STOP=1
  [ -n "\${TUN_APP_PID:-}" ] && kill "$TUN_APP_PID" 2>/dev/null || true
  [ -n "\${TUN_API_PID:-}" ] && kill "$TUN_API_PID" 2>/dev/null || true
  [ -n "\${APP_PID:-}" ] && kill "$APP_PID" 2>/dev/null || true
  if [ -f "$APP_PID_FILE" ]; then
    local wp
    wp="$(tr -dc '0-9' < "$APP_PID_FILE" 2>/dev/null || true)"
    [ -n "$wp" ] && kill "$wp" 2>/dev/null || true
    rm -f "$APP_PID_FILE" 2>/dev/null || true
  fi
  [ -n "\${SRV_PID:-}" ] && kill "$SRV_PID" 2>/dev/null || true
  rm -f "$STACK_PID_FILE" "$HOME/.a30_app_supervisor.pid" 2>/dev/null || true
  if [ "$WAKE_HELD" = "1" ] && command -v termux-wake-unlock >/dev/null 2>&1; then
    termux-wake-unlock 2>/dev/null || true
    rm -f "$HOME/.a30_wake_lock_active" 2>/dev/null || true
  fi
}
trap limpar EXIT INT TERM

: > "$LOG_SRV"
: > "$LOG_APP"
: > "$LOG_TUN_API"
: > "$LOG_TUN_APP"

echo " [BOOT]  Iniciando API A30 na porta :\${PORTA_API}..."
"$START_SCRIPT" "$SERVER_SCRIPT" >> "$LOG_SRV" 2>&1 &
SRV_PID=$!
proteger_pid_oom "$SRV_PID"

for _ in $(seq 1 45); do
  if _http_ok "http://127.0.0.1:\${PORTA_API}/health"; then
    API_READY=1
    break
  fi
  sleep 1
done

if [ "$API_READY" = "1" ]; then
  echo " [OK]    API local respondendo em http://127.0.0.1:\${PORTA_API}/health"
  _supervisionar_tunel "$PORTA_API" "$LOG_TUN_API" &
  TUN_API_PID=$!
  proteger_pid_oom "$TUN_API_PID"
else
  echo " [ERRO]  API local NA porta :\${PORTA_API} nao respondeu em 45s! Ultimas linhas de $LOG_SRV:"
  tail -n 12 "$LOG_SRV" 2>/dev/null || true
fi

TEM_APP=0
APP_VERSAO_LOCAL=""
if [ "$A30_TUNEIS" = "2" ]; then
  if [ -f "$APP_DIR/package.json" ]; then
    TEM_APP=1
    APP_VERSAO_LOCAL="$(_detectar_versao_app)"
    echo " [BOOT]  Iniciando Painel Web local ($APP_DIR) na porta :\${PORTA_APP}..."
    preparar_vite_hosts
    iniciar_app

    if [ "$APP_READY" = "1" ]; then
      echo " [OK]    Painel Web respondendo em http://127.0.0.1:\${PORTA_APP}/"
      _supervisionar_tunel "$PORTA_APP" "$LOG_TUN_APP" &
      TUN_APP_PID=$!
      proteger_pid_oom "$TUN_APP_PID"
    else
      echo " [AVISO] Painel Web local na porta :\${PORTA_APP} nao subiu. Ultimas linhas de $LOG_APP:"
      tail -n 12 "$LOG_APP" 2>/dev/null || true
    fi
  else
    echo "Aviso: $APP_DIR/package.json nao encontrado. Subindo somente API Python (1 tunel)."
  fi
else
  echo " [MODO]  1 tunel ativo (API :\${PORTA_API} apenas)."
  echo "         Para subir tambem o painel local com 2 tuneis, use: bash ~/subir_tudo_a30.sh --2-tuneis"
fi

URL_API=""
URL_APP=""
for _ in $(seq 1 35); do
  [ "$API_READY" = "1" ] && [ -z "$URL_API" ] && URL_API="$(grep -oE 'https://[-a-z0-9]+\\.trycloudflare\\.com' "$LOG_TUN_API" 2>/dev/null | grep -vE '^https://(api|www)\\.trycloudflare\\.com$' | head -n1 || true)"
  if [ "$TEM_APP" -eq 1 ] && [ "$APP_READY" = "1" ]; then
    [ -z "$URL_APP" ] && URL_APP="$(grep -oE 'https://[-a-z0-9]+\\.trycloudflare\\.com' "$LOG_TUN_APP" 2>/dev/null | grep -vE '^https://(api|www)\\.trycloudflare\\.com$' | head -n1 || true)"
    { [ "$API_READY" = "0" ] || [ -n "$URL_API" ]; } && [ -n "$URL_APP" ] && break
  else
    [ "$API_READY" = "0" ] && break
    [ -n "$URL_API" ] && break
  fi
  sleep 1
done

HOST_SO="$(uname -s 2>/dev/null || echo Host)"
HOST_NM="$(hostname 2>/dev/null || echo A30)"

if [ -n "$URL_APP" ] && [ -n "$URL_API" ]; then
  MSG="A30 Online! (\${HOST_SO} / \${HOST_NM} · 2 Tuneis · Watchdog Ativo)
App Web (:4173 - abrir no navegador): \${URL_APP}
API Hospedeiro (:8000 - colar em Hospedeiro): \${URL_API}"
elif [ -n "$URL_API" ]; then
  MSG="A30 Online! (\${HOST_SO} / \${HOST_NM} · 1 Tunel API · Watchdog Ativo)
API Hospedeiro (:8000 - colar em Hospedeiro): \${URL_API}"
elif [ -n "$URL_APP" ]; then
  MSG="A30 Online! (\${HOST_SO} / \${HOST_NM} · Painel Web · Watchdog Ativo)
App Web (:4173 - abrir no navegador): \${URL_APP}"
else
  MSG="A30 Status (\${HOST_SO} / \${HOST_NM}): nenhum tunel publico respondeu ainda (veja ~/a30_server.log e ~/a30_tunnel_api.log)."
fi

echo "======================================================="
echo "$MSG"
if [ "$TEM_APP" -eq 1 ] && [ -z "$URL_APP" ]; then
  echo " [AVISO] Painel Web (:\${PORTA_APP}) nao subiu agora (detalhes em $LOG_APP); a API :\${PORTA_API} segue normal."
fi
if [ "$TEM_APP" -eq 1 ] && [ -n "$APP_VERSAO_LOCAL" ] && [ "$APP_VERSAO_LOCAL" != "29.0" ]; then
  echo " [AVISO] ~/a30-command-app esta na versao antiga (v\${APP_VERSAO_LOCAL} != v29.0)."
  echo "         Abra o app atual, conecte na URL API (:8000) e clique em 'Atualizar App no Hospedeiro'!"
fi
if [ -z "$TG_TOKEN" ] || [ -z "$TG_CHAT_ID" ]; then
  echo " [INFO]  Para receber as URLs no Telegram automaticamente, salve em ~/.a30_env:"
  echo '         A30_TELEGRAM_TOKEN="..." e A30_CHAT_ID="..."'
fi
echo "======================================================="
enviar_tg "$MSG"

wait "$SRV_PID"

`;

export const HOST_LAUNCHER_PY = `#!/usr/bin/env python3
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
            m = re.match(r'^\\s*(?:export\\s+)?([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*(.+?)\\s*$', ln)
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
            if re.match(r'^\\s*(?:export\\s+)?(A30_TELEGRAM_TOKEN|A30_CHAT_ID)=', ln):
                continue
            if ln.strip():
                lines.append(ln)
    if tok:
        lines.append(f'A30_TELEGRAM_TOKEN="{tok}"')
    if cid:
        lines.append(f'A30_CHAT_ID="{cid}"')
    ENV_FILE.write_text("\\n".join(lines) + "\\n", encoding="utf-8")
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
        pf = os.environ.get("ProgramFiles", r"C:\\Program Files")
        pf86 = os.environ.get("ProgramFiles(x86)", r"C:\\Program Files (x86)")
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
            r"C:\\Program Files\\**\\cloudflared.exe",
            r"C:\\Program Files (x86)\\**\\cloudflared.exe",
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
        for pat in ("cloudflared", "servidor_a30", r"start_a30\\.sh", r"tsx.*server\\.ts", r"node.*server\\.ts", "a30-command-app", "uvicorn", "vite", "_a30_app_supervisor"):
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
        return "\\n".join(parts[-linhas:])
    except Exception:
        return ""


def _detectar_versao_app(app_dir: pathlib.Path) -> str:
    tpl = app_dir / "src" / "lib" / "hostScriptTemplate.ts"
    if not tpl.is_file():
        return ""
    try:
        m = re.search(r"HOST_SERVER_VERSION\\s*=\\s*([^\\s;]+)", tpl.read_text(encoding="utf-8", errors="ignore"))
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
        txt = re.sub(r"allowedHosts\\s*:\\s*(\\[[^\\]]*\\]|true|false)", "allowedHosts: ['.trycloudflare.com']", txt)
    elif re.search(r"\\bserver\\s*:\\s*\\{", txt):
        txt = re.sub(r"(\\bserver\\s*:\\s*\\{)", r"\\1\\n      allowedHosts: ['.trycloudflare.com'],", txt, count=1)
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
            lf.write(b" [AVISO] Node.js/npm nao encontrado; 2o tunel (Painel web) ignorado.\\n")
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
                lf.write(b" [FIX] Node.js falhou ao iniciar; tentando reparar libicu + nodejs-lts no Termux...\\n")
                subprocess.run(["pkg", "update", "-y"], env=env, stdout=lf, stderr=subprocess.STDOUT, check=False)
                subprocess.run(["pkg", "install", "-y", "libicu", "c-ares", "libuv", "libc++", "openssl", "libsqlite", "zlib", "nodejs-lts"], env=env, stdout=lf, stderr=subprocess.STDOUT, check=False)
                if not _node_funciona(node_bin, npm_bin, env):
                    subprocess.run(["pkg", "upgrade", "-y", "-o", "Dpkg::Options::=--force-confdef", "-o", "Dpkg::Options::=--force-confold"], env=env, stdout=lf, stderr=subprocess.STDOUT, check=False)
                    subprocess.run(["pkg", "install", "-y", "libicu", "nodejs-lts"], env=env, stdout=lf, stderr=subprocess.STDOUT, check=False)
        if not _node_funciona(node_bin, npm_bin, env):
            with open(log_app, "ab") as lf:
                lf.write(b" [ERRO] Node.js nao conseguiu executar (ex.: biblioteca compartilhada libicu ausente). Corrija com: pkg upgrade && pkg install libicu nodejs-lts\\n")
            return

    tsx_local = app_dir / "node_modules" / ".bin" / ("tsx.cmd" if IS_WINDOWS else "tsx")
    express_dir = app_dir / "node_modules" / "express"
    if not tsx_local.is_file() or not express_dir.is_dir():
        with open(log_app, "ab") as lf:
            lf.write(b" [SETUP] Executando npm install...\\n")
            subprocess.run([npm_bin, "install", "--legacy-peer-deps", "--no-audit", "--no-fund"], cwd=str(app_dir), env=env, stdout=lf, stderr=subprocess.STDOUT, check=False)
    _preparar_vite_hosts(app_dir)
    while not STOP_EVENT.is_set():
        dist_index = app_dir / "dist" / "index.html"
        if mode != "dev" and not dist_index.is_file():
            b_env = dict(env)
            b_env.setdefault("NODE_OPTIONS", "--max-old-space-size=512")
            with open(log_app, "ab") as lf:
                lf.write(b" [BUILD] Compilando dist/ de producao...\\n")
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
                lf.write(b" [ERRO] Node.js falhou ao executar; interrompendo reinicio automatico do painel.\\n")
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
    for m in re.finditer(r"https://[-a-z0-9]+\\.trycloudflare\\.com", txt):
        u = m.group(0)
        if not re.match(r"^https://(api|www)\\.trycloudflare\\.com$", u):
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
        print("\\n[A30] Encerrando servidor, app e tuneis...")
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
            f"A30 Online! ({so_lbl} / {host_lbl} · {net_lbl} · Watchdog Ativo)\\n"
            f"App Web (:{port_app} - abrir no navegador): {url_app}\\n"
            f"API Hospedeiro (:{port_api} - colar em Hospedeiro): {url_api}"
        )
    elif url_api:
        msg = (
            f"A30 Online! ({so_lbl} / {host_lbl} · {net_lbl} · Watchdog Ativo)\\n"
            f"API Hospedeiro (:{port_api} - colar em Hospedeiro): {url_api}"
        )
    elif url_app:
        msg = (
            f"A30 Online! ({so_lbl} / {host_lbl} · {net_lbl} · Watchdog Ativo)\\n"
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
`;

export const HOST_WINDOWS_BAT = `@echo off
chcp 65001 >nul 2>&1
title A30 Command - Hospedeiro Windows (2 Tuneis + Telegram)
echo =======================================================
echo  A30 Command - Inicializador Windows (PC / Notebook)
echo =======================================================

set "SCRIPT=%~dp0iniciar_a30.py"
if not exist "%SCRIPT%" (
  if exist "%USERPROFILE%\\iniciar_a30.py" (
    set "SCRIPT=%USERPROFILE%\\iniciar_a30.py"
  )
)

if not exist "%SCRIPT%" (
  echo [ERRO] iniciar_a30.py nao encontrado em %USERPROFILE% nem na pasta atual.
  echo Baixe o arquivo iniciar_a30.py na aba Hospedeiro do A30 Command.
  pause
  exit /b 1
)

where py >nul 2>&1
if %errorlevel%==0 (
  py -3 "%SCRIPT%" %*
  goto :fim
)

where python >nul 2>&1
if %errorlevel%==0 (
  python "%SCRIPT%" %*
  goto :fim
)

echo [ERRO] Python 3 nao encontrado no Windows.
echo Instale com: winget install Python.Python.3.12
pause
exit /b 1

:fim
if not %errorlevel%==0 (
  echo.
  echo [AVISO] O lancador encerrou com codigo %errorlevel%.
  pause
)
`;

export const HOST_WINDOWS_PS1 = `# A30 Command - Inicializador PowerShell (Windows PC / Notebook)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$EnvFile = Join-Path $HOME ".a30_env"
if (Test-Path $EnvFile) {
  Get-Content $EnvFile | ForEach-Object {
    if ($_ -match '^\\s*(?:export\\s+)?([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*(.+)\\s*$') {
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
foreach ($base in @("$env:LOCALAPPDATA\\Programs\\Python", "$env:ProgramFiles\\Python", "$env:ProgramFiles")) {
  if ($base -and (Test-Path $base)) {
    Get-ChildItem -Path $base -Directory -Filter "Python3*" -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object {
      $c = Join-Path $_.FullName "python.exe"
      if (Test-Path $c) { $PyCands += $c }
    }
  }
}
foreach ($cmdName in @("python", "py")) {
  $ci = Get-Command $cmdName -ErrorAction SilentlyContinue
  if ($ci -and $ci.Source -and ($ci.Source -notlike '*\\WindowsApps\\*')) { $PyCands += $ci.Source }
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
`;

