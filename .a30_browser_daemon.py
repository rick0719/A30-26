#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
A30 Auto-Discovery Browser Daemon v2.7-hybrid (porta local 127.0.0.1:9516)
Descobre automaticamente Chrome/Edge/Chromium/ChromeDriver no Windows, macOS, Linux e Android/Termux.
Suporta Perfis Isolados sob Demanda (~/agente_a30/browser_profiles/<id>) com 1 instancia ativa por vez,
Flags Low-RAM e limpeza previa de zumbis/cache portavel em todos os SOs,
Stealth anti-bot/WAF (remove HeadlessChrome do UA, mascara navigator.webdriver e idiomas pt-BR),
Extrator de Aulas/Legendas/PDFs (extract_study), Modo Tor endurecido e acoes v27.
"""
import base64
import ctypes
import glob
import hashlib
import http.server
import io
import json
import os
import platform
import shutil
import socketserver
import subprocess
import sys
import tempfile
import time
import re
from threading import Lock

try:
    from PIL import Image  # type: ignore
except Exception:
    Image = None  # type: ignore

DAEMON_VERSION = "2.7-hybrid"
IS_WINDOWS = os.name == "nt"
IS_MACOS = platform.system().lower() == "darwin"
PORT = 9516
VIEWPORT_W = int(os.environ.get("A30_VIEWPORT_W", "1080"))
VIEWPORT_H = int(os.environ.get("A30_VIEWPORT_H", "1440"))
TOR_VIEWPORT_W = 1280
TOR_VIEWPORT_H = 960
TOR_SOCKS = "socks5://127.0.0.1:9050"
FRAME_FORMAT = os.environ.get("A30_FRAME_FORMAT", "jpeg").strip().lower()
FRAME_QUALITY = max(25, min(95, int(os.environ.get("A30_FRAME_QUALITY", "62"))))
PROFILES_BASE_DIR = os.path.expanduser("~/agente_a30/browser_profiles")
BROWSER_TMP_DIR = os.path.expanduser("~/agente_a30/.tmp_browser")

lock = Lock()
_driver = None
_engine_info = {}
_tor_mode = False
_tor_profile_dir = None
_profile_mode = "shared"
_profile_id = "default"
_orig_tz = os.environ.get("TZ")
_viewport_override = None
_ultimo_hash = ""
_seq_counter = 0


def _sanitizar_profile_id(raw_id) -> str:
    clean = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(raw_id or "")).strip("_")[:48]
    return clean or "default"


def _limpar_locks_perfil(prof_dir: str) -> None:
    for lock_name in ("SingletonLock", "SingletonSocket", "SingletonCookie"):
        lp = os.path.join(prof_dir, lock_name)
        if os.path.lexists(lp):
            try:
                os.unlink(lp)
            except Exception:
                pass


def _is_exec(p: str) -> bool:
    return bool(p) and os.path.isfile(p) and (IS_WINDOWS or os.access(p, os.X_OK))


def descobrir_binarios() -> dict:
    prefix = os.environ.get("PREFIX", "/data/data/com.termux/files/usr")
    home = os.path.expanduser("~")
    if IS_WINDOWS:
        pf = os.environ.get("ProgramFiles", r"C:\Program Files")
        pf86 = os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")
        lad = os.environ.get("LocalAppData", os.path.join(home, "AppData", "Local"))
        chrome_candidates = [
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
            shutil.which("chrome.exe"),
            shutil.which("msedge.exe"),
            shutil.which("chromium.exe"),
            shutil.which("brave.exe"),
        ]
        driver_candidates = [
            os.environ.get("A30_CHROMEDRIVER_BIN", ""),
            os.environ.get("CHROMEDRIVER_PATH", ""),
            os.environ.get("SE_CHROMEDRIVER", ""),
            os.path.join(home, "chromedriver.exe"),
            os.path.join(pf, "chromedriver", "chromedriver.exe"),
            shutil.which("chromedriver.exe"),
            shutil.which("chromedriver"),
            shutil.which("msedgedriver.exe"),
        ]
        driver_candidates.extend(glob.glob(os.path.join(home, ".wdm", "drivers", "**", "*driver.exe"), recursive=True))
    elif IS_MACOS:
        chrome_candidates = [
            os.environ.get("A30_CHROME_BIN", ""),
            os.environ.get("CHROME_BIN", ""),
            os.environ.get("CHROMIUM_BIN", ""),
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
            os.path.join(home, "Applications", "Google Chrome.app", "Contents", "MacOS", "Google Chrome"),
            "/opt/homebrew/bin/chromium",
            "/usr/local/bin/chromium",
            shutil.which("google-chrome"),
            shutil.which("chromium"),
        ]
        driver_candidates = [
            os.environ.get("A30_CHROMEDRIVER_BIN", ""),
            os.environ.get("CHROMEDRIVER_PATH", ""),
            os.environ.get("SE_CHROMEDRIVER", ""),
            "/opt/homebrew/bin/chromedriver",
            "/usr/local/bin/chromedriver",
            shutil.which("chromedriver"),
        ]
    else:
        chrome_candidates = [
            os.environ.get("A30_CHROME_BIN", ""),
            os.environ.get("CHROME_BIN", ""),
            os.environ.get("CHROMIUM_BIN", ""),
            "/data/data/com.termux/files/usr/bin/chromium-browser",
            "/data/data/com.termux/files/usr/bin/chromium",
            f"{prefix}/bin/chromium-browser",
            f"{prefix}/bin/chromium",
            f"{prefix}/lib/chromium/chrome",
            f"{prefix}/lib/chromium/chromium-launcher.sh",
            "/usr/bin/chromium-browser",
            "/usr/bin/chromium",
            "/usr/local/bin/chromium",
            "/usr/local/bin/chromium-browser",
            "/usr/bin/google-chrome",
            "/snap/bin/chromium",
            shutil.which("chromium-browser"),
            shutil.which("chromium"),
            shutil.which("google-chrome"),
            shutil.which("chrome"),
        ]
        chrome_candidates.extend(glob.glob(f"{prefix}/lib/chromium*/chrome"))
        chrome_candidates.extend(glob.glob(f"{prefix}/lib/chromium*/chromium*"))

        driver_candidates = [
            os.environ.get("A30_CHROMEDRIVER_BIN", ""),
            os.environ.get("CHROMEDRIVER_PATH", ""),
            os.environ.get("SE_CHROMEDRIVER", ""),
            "/data/data/com.termux/files/usr/bin/chromedriver",
            f"{prefix}/bin/chromedriver",
            f"{prefix}/lib/chromium/chromedriver",
            "/usr/bin/chromedriver",
            "/usr/lib/chromium/chromedriver",
            "/usr/local/bin/chromedriver",
            shutil.which("chromedriver"),
        ]
        driver_candidates.extend(glob.glob(f"{prefix}/lib/chromium*/chromedriver"))

    chrome_bin = next((p for p in chrome_candidates if _is_exec(p or "")), "")
    driver_bin = next((p for p in driver_candidates if _is_exec(p or "")), "")

    if not IS_WINDOWS:
        roots = [prefix, "/usr/bin", "/usr/lib", "/usr/local", "/usr/local/bin"]
        if IS_MACOS:
            roots.extend(["/opt/homebrew/bin", "/Applications", os.path.join(home, "Applications")])
        search_roots = [r for r in roots if os.path.exists(r)]
        if not chrome_bin:
            for root in search_roots:
                try:
                    r = subprocess.run(
                        ["find", root, "-maxdepth", "4", "(", "-type", "f", "-o", "-type", "l", ")", "(", "-name", "chromium-browser", "-o", "-name", "chromium", "-o", "-name", "google-chrome", ")"],
                        capture_output=True, text=True, timeout=4
                    )
                    for line in (r.stdout or "").splitlines():
                        if _is_exec(line.strip()):
                            chrome_bin = line.strip()
                            break
                    if chrome_bin:
                        break
                except Exception:
                    pass

        if not driver_bin:
            for root in search_roots:
                try:
                    r = subprocess.run(
                        ["find", root, "-maxdepth", "4", "(", "-type", "f", "-o", "-type", "l", ")", "-name", "chromedriver"],
                        capture_output=True, text=True, timeout=4
                    )
                    for line in (r.stdout or "").splitlines():
                        if _is_exec(line.strip()):
                            driver_bin = line.strip()
                            break
                    if driver_bin:
                        break
                except Exception:
                    pass

    return {"chrome": chrome_bin, "driver": driver_bin, "prefix": prefix}


def atualizar_ambiente_webdriver() -> dict:
    bins = descobrir_binarios()
    path_parts = [p for p in os.environ.get("PATH", "").split(os.pathsep) if p]
    if bins["chrome"]:
        os.environ["A30_CHROME_BIN"] = bins["chrome"]
        os.environ["CHROME_BIN"] = bins["chrome"]
        os.environ["CHROMIUM_BIN"] = bins["chrome"]
        os.environ["GOOGLE_CHROME_BIN"] = bins["chrome"]
        c_dir = os.path.dirname(bins["chrome"])
        if c_dir and c_dir not in path_parts:
            path_parts.insert(0, c_dir)
    if bins["driver"]:
        os.environ["A30_CHROMEDRIVER_BIN"] = bins["driver"]
        os.environ["CHROMEDRIVER_PATH"] = bins["driver"]
        os.environ["SE_CHROMEDRIVER"] = bins["driver"]
        d_dir = os.path.dirname(bins["driver"])
        if d_dir and d_dir not in path_parts:
            path_parts.insert(0, d_dir)
    if path_parts:
        os.environ["PATH"] = os.pathsep.join(path_parts)
    return bins


def reset_driver():
    global _driver, _tor_profile_dir, _ultimo_hash
    if _driver is not None:
        try:
            _driver.quit()
        except Exception:
            pass
        _driver = None
    if _tor_profile_dir and os.path.exists(_tor_profile_dir):
        try:
            shutil.rmtree(_tor_profile_dir, ignore_errors=True)
        except Exception:
            pass
    _tor_profile_dir = None
    _ultimo_hash = ""


def _aplicar_stealth_cdp(driver, tor_mode: bool) -> None:
    try:
        if not tor_mode:
            raw_ua = ""
            try:
                ver = driver.execute_cdp_cmd("Browser.getVersion", {}) or {}
                raw_ua = str(ver.get("userAgent") or "")
            except Exception:
                raw_ua = ""
            if not raw_ua:
                try:
                    raw_ua = str(driver.execute_script("return navigator.userAgent || ''") or "")
                except Exception:
                    raw_ua = ""
            default_ua = (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                if IS_WINDOWS else
                ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                 if IS_MACOS else
                 "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
            )
            clean_ua = raw_ua.replace("HeadlessChrome/", "Chrome/") if raw_ua else default_ua
            if "HeadlessChrome" in clean_ua:
                clean_ua = clean_ua.replace("HeadlessChrome", "Chrome")
            try:
                driver.execute_cdp_cmd(
                    "Network.setUserAgentOverride",
                    {
                        "userAgent": clean_ua,
                        "acceptLanguage": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
                    },
                )
            except Exception:
                pass

        stealth_js = """
        try {
          Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        } catch (e) {}
        try {
          window.chrome = window.chrome || {
            runtime: {},
            loadTimes: function() { return {}; },
            csi: function() { return {}; },
            app: { isInstalled: false }
          };
        } catch (e) {}
        """
        if not tor_mode:
            stealth_js += """
            try {
              Object.defineProperty(navigator, 'languages', { get: () => ['pt-BR', 'pt', 'en-US', 'en'] });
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
            try {
              if (window.navigator.permissions && window.navigator.permissions.query) {
                const origQuery = window.navigator.permissions.query.bind(window.navigator.permissions);
                window.navigator.permissions.query = (params) => (
                  params && params.name === 'notifications'
                    ? Promise.resolve({ state: Notification.permission })
                    : origQuery(params)
                );
              }
            } catch (e) {}
            """
        try:
            driver.execute_cdp_cmd("Page.addScriptToEvaluateOnNewDocument", {"source": stealth_js})
        except Exception:
            try:
                driver.execute_script(stealth_js)
            except Exception:
                pass
    except Exception:
        pass


def _ram_status_daemon() -> dict:
    total_kb = 0
    avail_kb = 0
    if IS_WINDOWS:
        try:
            class _MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]
            st = _MEMORYSTATUSEX()
            st.dwLength = ctypes.sizeof(_MEMORYSTATUSEX)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):  # type: ignore[attr-defined]
                total_kb = int(st.ullTotalPhys // 1024)
                avail_kb = int(st.ullAvailPhys // 1024)
        except Exception:
            pass
    elif IS_MACOS:
        try:
            tot = subprocess.run(["sysctl", "-n", "hw.memsize"], capture_output=True, text=True, timeout=2)
            if tot.returncode == 0 and tot.stdout.strip().isdigit():
                total_kb = int(tot.stdout.strip()) // 1024
            vm = subprocess.run(["vm_stat"], capture_output=True, text=True, timeout=2)
            if vm.returncode == 0:
                pg = 4096
                m_pg = re.search(r"page size of (\d+) bytes", vm.stdout or "")
                if m_pg:
                    pg = int(m_pg.group(1))
                free_p = 0
                for k in ("Pages free", "Pages inactive", "Pages speculative"):
                    m_k = re.search(rf"{k}:\s+(\d+)\.", vm.stdout or "")
                    if m_k:
                        free_p += int(m_k.group(1))
                avail_kb = (free_p * pg) // 1024
        except Exception:
            pass
    else:
        try:
            with open("/proc/meminfo", "r", errors="ignore") as f:
                for ln in f:
                    if ln.startswith("MemTotal:"):
                        total_kb = int(ln.split()[1])
                    elif ln.startswith("MemAvailable:"):
                        avail_kb = int(ln.split()[1])
                    elif avail_kb == 0 and ln.startswith("MemFree:"):
                        avail_kb = int(ln.split()[1])
        except Exception:
            pass
    pct = round(((total_kb - avail_kb) / total_kb) * 100.0, 1) if total_kb > 0 else 0.0
    return {
        "total_mb": total_kb // 1024,
        "avail_mb": avail_kb // 1024,
        "used_pct": pct,
    }


def _garantir_tmpdir_browser() -> str:
    os.makedirs(BROWSER_TMP_DIR, exist_ok=True)
    cur_tmp = os.environ.get("TMPDIR", "").strip()
    if not cur_tmp or not os.path.isdir(cur_tmp) or not os.access(cur_tmp, os.W_OK):
        os.environ["TMPDIR"] = BROWSER_TMP_DIR
        tempfile.tempdir = BROWSER_TMP_DIR
    return os.environ.get("TMPDIR", BROWSER_TMP_DIR)


def _preparar_ram_e_zumbis(forcar_limpeza: bool = False) -> dict:
    _garantir_tmpdir_browser()
    if os.path.isdir(PROFILES_BASE_DIR):
        _limpar_locks_perfil(PROFILES_BASE_DIR)
        try:
            for d in os.listdir(PROFILES_BASE_DIR):
                p = os.path.join(PROFILES_BASE_DIR, d)
                if os.path.isdir(p):
                    _limpar_locks_perfil(p)
        except Exception:
            pass
    ram = _ram_status_daemon()
    # Encerra processos orfaos chromedriver/chromium zumbis antes de subir um novo
    if forcar_limpeza or ram["used_pct"] >= 74.0:
        if IS_WINDOWS:
            for img in ("chromedriver.exe", "msedgedriver.exe"):
                try:
                    subprocess.run(["taskkill", "/F", "/IM", img, "/T"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=4)
                except Exception:
                    pass
        else:
            try:
                subprocess.run(["pkill", "-9", "-f", "chromedriver"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=4)
            except Exception:
                pass
            try:
                subprocess.run(["pkill", "-9", "-f", "chromium.*--headless"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=4)
            except Exception:
                pass
            if (forcar_limpeza or ram["used_pct"] >= 80.0) and shutil.which("su") and os.path.isdir("/data/data/com.termux/files/usr"):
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
        ram = _ram_status_daemon()
    return ram


def _criar_chrome_options(low_ram_minimal: bool = False):
    global _tor_profile_dir
    from selenium.webdriver.chrome.options import Options

    opts = Options()
    opts.add_argument("--headless=new")
    opts.add_argument("--no-sandbox")
    opts.add_argument("--disable-dev-shm-usage")
    opts.add_argument("--disable-gpu")
    opts.add_argument("--disable-gpu-sandbox")
    opts.add_argument("--disable-software-rasterizer")
    opts.add_argument("--hide-scrollbars")
    opts.add_argument("--mute-audio")
    opts.add_argument("--disable-extensions")
    opts.add_argument("--disable-component-update")
    opts.add_argument("--disable-background-networking")
    opts.add_argument("--disable-background-timer-throttling")
    opts.add_argument("--disable-renderer-backgrounding")
    opts.add_argument("--disable-sync")
    opts.add_argument("--metrics-recording-only")
    opts.add_argument("--renderer-process-limit=1")
    opts.add_argument("--disable-site-isolation-trials")
    opts.add_argument("--js-flags=--max-old-space-size=160")
    opts.add_argument("--disk-cache-size=16777216")
    opts.add_argument("--media-cache-size=8388608")
    opts.add_argument("--disable-blink-features=AutomationControlled")
    if low_ram_minimal:
        opts.add_argument("--no-zygote")
        opts.add_argument("--disable-ipc-flooding-protection")
    try:
        opts.add_experimental_option("excludeSwitches", ["enable-automation"])
        opts.add_experimental_option("useAutomationExtension", False)
    except Exception:
        pass

    base_disabled_feats = "Translate,OptimizationHints,MediaRouter,BackForwardCache,AcceptCHFrame,HeavyAdIntervention,IsolateOrigins,site-per-process"
    if _tor_mode:
        os.environ["TZ"] = "UTC"
        if not _tor_profile_dir or not os.path.isdir(_tor_profile_dir):
            _tor_profile_dir = tempfile.mkdtemp(prefix="a30_tor_prof_", dir=_garantir_tmpdir_browser())
        _limpar_locks_perfil(_tor_profile_dir)
        w, h = _viewport_override or (TOR_VIEWPORT_W, TOR_VIEWPORT_H)
        opts.add_argument(f"--user-data-dir={_tor_profile_dir}")
        opts.add_argument(f"--window-size={w},{h}")
        opts.add_argument(f"--proxy-server={TOR_SOCKS}")
        opts.add_argument("--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1")
        opts.add_argument("--force-webrtc-ip-handling-policy=disable_non_proxied_udp")
        opts.add_argument("--lang=en-US")
        opts.add_argument("--no-pings")
        opts.add_argument("--no-first-run")
        opts.add_argument("--disable-default-apps")
        opts.add_argument(f"--disable-features={base_disabled_feats},PrivacySandboxSettings4,InterestCohortAPI,WebRtcHideLocalIpsWithMdns")
        opts.add_argument("--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36")
        opts.add_experimental_option("prefs", {
            "webrtc.ip_handling_policy": "disable_non_proxied_udp",
            "webrtc.multiple_routes_enabled": False,
            "webrtc.nonproxied_udp_enabled": False,
            "profile.default_content_setting_values.geolocation": 2,
            "profile.default_content_setting_values.notifications": 2,
            "profile.default_content_setting_values.media_stream_mic": 2,
            "profile.default_content_setting_values.media_stream_camera": 2,
            "intl.accept_languages": "en-US,en",
        })
    else:
        if _orig_tz is not None:
            os.environ["TZ"] = _orig_tz
        elif "TZ" in os.environ:
            del os.environ["TZ"]
        w, h = _viewport_override or (VIEWPORT_W, VIEWPORT_H)
        opts.add_argument("--lang=pt-BR")
        opts.add_argument("--no-first-run")
        opts.add_argument("--no-default-browser-check")
        opts.add_argument("--password-store=basic")
        opts.add_argument(f"--disable-features={base_disabled_feats}")
        if _profile_mode == "isolated":
            prof_dir = os.path.join(PROFILES_BASE_DIR, _sanitizar_profile_id(_profile_id))
            os.makedirs(prof_dir, exist_ok=True)
            _limpar_locks_perfil(prof_dir)
            opts.add_argument(f"--user-data-dir={prof_dir}")
        opts.add_argument(f"--window-size={w},{h}")
        opts.add_experimental_option("prefs", {
            "intl.accept_languages": "pt-BR,pt,en-US,en",
            "profile.default_content_setting_values.notifications": 2,
            "credentials_enable_service": False,
        })
    return opts, w, h


def obter_driver():
    global _driver, _engine_info, _tor_profile_dir
    if _driver is not None:
        try:
            _ = _driver.current_url
            return _driver
        except Exception:
            reset_driver()

    bins = atualizar_ambiente_webdriver()
    _engine_info = bins
    if not bins["chrome"] or not bins["driver"]:
        raise RuntimeError(f"Binarios nao encontrados automaticamente: {json.dumps(bins)}")

    from selenium import webdriver
    from selenium.webdriver.chrome.service import Service

    ram = _preparar_ram_e_zumbis(forcar_limpeza=False)
    last_exc = None
    for tentativa in range(2):
        opts, w, h = _criar_chrome_options(low_ram_minimal=(tentativa == 1))
        opts.binary_location = os.environ.get("CHROME_BIN", bins["chrome"])
        driver_exec = os.environ.get("SE_CHROMEDRIVER", bins["driver"])
        try:
            driver = webdriver.Chrome(service=Service(driver_exec), options=opts)
            _aplicar_stealth_cdp(driver, _tor_mode)
            driver.set_window_size(w, h)
            driver.set_page_load_timeout(42 if _tor_mode else 24)
            _driver = driver
            return driver
        except Exception as exc:
            last_exc = exc
            reset_driver()
            ram = _preparar_ram_e_zumbis(forcar_limpeza=True)
            time.sleep(0.6)

    raise RuntimeError(
        f"Chromium falhou ao iniciar mesmo em modo Low-RAM (RAM livre: {ram['avail_mb']} MB / {ram['total_mb']} MB, uso {ram['used_pct']}%). "
        f"Se houve Signal 9 por falta de RAM, execute a limpeza de processos ou Modo Enxuto na aba Painel. Detalhe: {last_exc}"
    )


def _esperar_pronto(driver, teto: float = 8.0) -> None:
    limite = time.time() + teto
    try:
        while time.time() < limite:
            if driver.execute_script("return document.readyState") == "complete":
                break
            time.sleep(0.15)
    except Exception:
        pass
    time.sleep(0.25)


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


def capturar_frame(driver) -> dict:
    global _ultimo_hash, _seq_counter
    png_bytes = driver.get_screenshot_as_png()
    imagem, mime = _comprimir_frame(png_bytes)
    digest = hashlib.md5(imagem).hexdigest()
    mudou = digest != _ultimo_hash
    _ultimo_hash = digest
    _seq_counter += 1
    img_b64 = base64.b64encode(imagem).decode("ascii")
    dom_info = driver.execute_script("""
        const els = [];
        const nodes = document.querySelectorAll('a, button, input, textarea, select, [role="button"], [onclick]');
        let idx = 0;
        for (const el of nodes) {
            const rect = el.getBoundingClientRect();
            if (rect.width < 4 || rect.height < 4) continue;
            if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
            const text = (el.innerText || el.value || el.getAttribute('aria-label') || el.placeholder || '').trim().slice(0, 80);
            const tag = el.tagName.toLowerCase();
            let selector = tag;
            if (el.id) selector = '#' + el.id;
            else if (el.name) selector = tag + '[name="' + el.name.replace(/"/g, '') + '"]';
            els.push({
                index: idx++,
                tag: tag,
                text: text || tag,
                placeholder: el.placeholder || '',
                href: el.href || '',
                type: el.type || '',
                selector: selector,
                x: Math.round(rect.left + rect.width / 2),
                y: Math.round(rect.top + rect.height / 2),
                width: Math.round(rect.width),
                height: Math.round(rect.height)
            });
            if (els.length >= 60) break;
        }
        const campos = [];
        for (const el of document.querySelectorAll('input, textarea, select')) {
            const rect = el.getBoundingClientRect();
            if (rect.width < 4 || rect.height < 4) continue;
            campos.push({
                nome: el.name || '',
                tipo: el.type || el.tagName.toLowerCase(),
                valor: (el.value || '').slice(0, 120),
                placeholder: el.placeholder || '',
                rotulo: (el.labels && el.labels[0] ? el.labels[0].innerText : '').slice(0, 60)
            });
        }
        const bodyText = (document.body && document.body.innerText ? document.body.innerText : '').replace(/\\s+/g, ' ').trim().slice(0, 4000);
        return {
            url: window.location.href,
            title: document.title || '',
            textSnippet: bodyText,
            elements: els,
            formFields: campos.slice(0, 40),
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            scrollY: Math.round(window.scrollY),
            docHeight: Math.round(document.body ? document.body.scrollHeight : 0)
        };
    """)
    try:
        tabs_count = len(driver.window_handles)
    except Exception:
        tabs_count = 1
    default_w = TOR_VIEWPORT_W if _tor_mode else VIEWPORT_W
    default_h = TOR_VIEWPORT_H if _tor_mode else VIEWPORT_H
    return {
        "url": dom_info.get("url", ""),
        "title": dom_info.get("title", ""),
        "imageBase64": img_b64,
        "imageMime": mime,
        "imageBytes": len(imagem),
        "textSnippet": dom_info.get("textSnippet", ""),
        "elements": dom_info.get("elements", []),
        "formFields": dom_info.get("formFields", []),
        "viewportWidth": dom_info.get("viewportWidth", default_w),
        "viewportHeight": dom_info.get("viewportHeight", default_h),
        "scrollY": dom_info.get("scrollY", 0),
        "docHeight": dom_info.get("docHeight", 0),
        "tabsCount": tabs_count,
        "seq": _seq_counter,
        "mudou": mudou,
        "torMode": _tor_mode,
        "profileId": _profile_id,
        "profileMode": _profile_mode,
        "engine": f"a30-v27:{'tor:' if _tor_mode else (_profile_mode + ':' + _profile_id + ':')}{_engine_info.get('chrome', '')}",
        "timestamp": int(time.time() * 1000),
    }


_JS_EXTRACT_STUDY = """
const done = arguments[arguments.length - 1];
(async () => {
  const cleanSpaces = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
  const parseVttOrSrt = (raw) => {
    const lines = String(raw || '').split(/\\r?\\n/);
    const out = [];
    for (const line of lines) {
      const t = line.trim();
      if (!t || t === 'WEBVTT' || t.startsWith('NOTE') || /^\\d+$/.test(t) || t.includes('-->')) continue;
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
      try {
        if (ifr.contentDocument && ifr.contentDocument.body) docs.push(ifr.contentDocument);
      } catch (e) {}
    }
  } catch (e) {}

  const headings = [];
  const textBlocks = [];
  const videos = [];
  const materials = [];
  const seenUrls = new Set();
  const captionChunks = [];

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
        if (!vSrc) {
          const sEl = v.querySelector('source');
          if (sEl) vSrc = sEl.src || '';
        }
        let trackTranscript = '';
        for (const tr of v.querySelectorAll('track')) {
          const tSrc = tr.src || '';
          const tInfo = {
            label: tr.label || 'Legenda',
            lang: tr.srclang || '',
            src: tSrc,
            kind: tr.kind || 'captions'
          };
          tracks.push(tInfo);
          if (tSrc && !trackTranscript) {
            try {
              const resp = await fetch(tSrc, { credentials: 'include' });
              if (resp.ok) {
                const raw = await resp.text();
                trackTranscript = parseVttOrSrt(raw);
              }
            } catch (e) {}
          }
        }
        if (trackTranscript) captionChunks.push(trackTranscript);
        videos.push({
          kind: 'video',
          title: v.getAttribute('title') || v.getAttribute('aria-label') || 'Player de Vídeo HTML5',
          src: vSrc || '(stream incorporado)',
          platform: 'HTML5 Video',
          tracks,
          transcriptText: trackTranscript
        });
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
        videos.push({
          kind: 'iframe',
          title: ifr.title || ('Vídeo ' + platform),
          src,
          platform,
          tracks: [],
          transcriptText: ''
        });
      }

      for (const a of doc.querySelectorAll('a[href]')) {
        const href = a.href || '';
        if (!href || href.startsWith('javascript:') || seenUrls.has(href)) continue;
        const label = cleanSpaces(a.innerText || a.getAttribute('title') || a.getAttribute('aria-label') || '');
        const lowHref = href.toLowerCase();
        const lowLbl = label.toLowerCase();
        let kind = '';
        if (lowHref.includes('.pdf') || lowLbl.includes('pdf') || lowLbl.includes('apostila') || lowLbl.includes('ebook')) kind = 'pdf';
        else if (lowHref.includes('.ppt') || lowLbl.includes('slide')) kind = 'slides';
        else if (lowHref.includes('.doc') || lowLbl.includes('atividade') || lowLbl.includes('ementa') || lowLbl.includes('roteiro')) kind = 'doc';
        else if (lowLbl.includes('material') || lowLbl.includes('baixar') || lowLbl.includes('download') || lowLbl.includes('complementar')) kind = 'link';
        if (kind) {
          seenUrls.add(href);
          materials.push({ title: label || href.split('/').pop() || 'Material', url: href, kind });
          if (materials.length >= 40) break;
        }
      }
    } catch (e) {}
  }

  const fullText = textBlocks.join('\\n\\n').slice(0, 24000);
  const words = fullText ? fullText.split(/\\s+/).filter(Boolean).length : 0;
  done({
    url: window.location.href,
    title: document.title || '',
    extractedAt: Date.now(),
    wordCount: words,
    headings,
    fullText,
    videos: videos.slice(0, 20),
    captionsText: captionChunks.join('\\n\\n').slice(0, 16000),
    materials,
    iframeCount
  });
})().catch((err) => done({ error: String(err) }));
"""


def _normalize_nav_url(raw_url: str) -> str:
    u = str(raw_url or "").strip()
    if not u:
        return u
    if u.startswith("http://") or u.startswith("https://") or u.startswith("about:"):
        return u
    host_part = u.split("/")[0].split(":")[0].lower()
    if host_part.endswith(".onion"):
        return "http://" + u
    return "https://" + u


class DaemonHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/health":
            self._json(200, {
                "ok": True,
                "version": DAEMON_VERSION,
                "torMode": _tor_mode,
                "profileId": _profile_id,
                "profileMode": _profile_mode,
                "bins": descobrir_binarios(),
            })
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        global _tor_mode, _viewport_override, _profile_mode, _profile_id
        length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(length) if length else b"{}"
        try:
            dados = json.loads(raw.decode("utf-8"))
        except Exception:
            self._json(400, {"status": "erro", "saida": "JSON invalido"})
            return

        try:
            from selenium.webdriver.common.by import By
            from selenium.webdriver.common.keys import Keys
            from selenium.webdriver.common.action_chains import ActionChains

            with lock:
                acao = str(dados.get("acao", "observe")).lower()

                req_pmode = str(dados.get("profileMode") or "").strip().lower()
                req_pid = dados.get("profileId")
                if req_pmode in ("isolated", "shared") or req_pid:
                    next_pmode = "isolated" if (req_pmode == "isolated" or (req_pmode != "shared" and bool(req_pid))) else "shared"
                    next_pid = _sanitizar_profile_id(req_pid) if next_pmode == "isolated" else "default"
                    if next_pmode != _profile_mode or (next_pmode == "isolated" and next_pid != _profile_id):
                        _profile_mode = next_pmode
                        _profile_id = next_pid
                        if not _tor_mode:
                            reset_driver()

                if acao == "set_tor":
                    next_tor = bool(dados.get("enabled", True))
                    if _tor_mode != next_tor or next_tor:
                        _tor_mode = next_tor
                        reset_driver()
                    if not next_tor:
                        driver = obter_driver()
                        if dados.get("url"):
                            try:
                                driver.get(_normalize_nav_url(dados["url"]))
                                _esperar_pronto(driver, 5.0)
                            except Exception:
                                pass
                        frame = capturar_frame(driver)
                        self._json(200, {"status": "sucesso", "torMode": _tor_mode, "profileId": _profile_id, "profileMode": _profile_mode, "frame": frame})
                        return
                    driver = obter_driver()
                    raw_start = str(dados.get("url") or "").strip()
                    if raw_start:
                        target = _normalize_nav_url(raw_start)
                        try:
                            driver.get(target)
                            _esperar_pronto(driver, 6.0)
                        except Exception:
                            pass
                    frame = capturar_frame(driver)
                    self._json(200, {"status": "sucesso", "torMode": _tor_mode, "profileId": _profile_id, "profileMode": _profile_mode, "frame": frame})
                    return

                if "torMode" in dados and bool(dados["torMode"]) != _tor_mode:
                    _tor_mode = bool(dados["torMode"])
                    reset_driver()

                if acao in ("reset", "switch_profile"):
                    if acao == "reset":
                        reset_driver()
                    driver = obter_driver()
                    target_url = str(dados.get("url") or "").strip()
                    if target_url and target_url != "about:blank":
                        try:
                            driver.get(_normalize_nav_url(target_url))
                            _esperar_pronto(driver, 9.0 if _tor_mode else 6.0)
                        except Exception:
                            pass
                    self._json(200, {
                        "status": "sucesso",
                        "torMode": _tor_mode,
                        "profileId": _profile_id,
                        "profileMode": _profile_mode,
                        "frame": capturar_frame(driver),
                    })
                    return

                driver = obter_driver()

                if acao in ("goto", "observe") and dados.get("url"):
                    driver.get(_normalize_nav_url(dados["url"]))
                    _esperar_pronto(driver, 10.0 if _tor_mode else 7.0)
                elif acao == "back":
                    driver.back()
                    _esperar_pronto(driver, 5.0)
                elif acao == "forward":
                    driver.forward()
                    _esperar_pronto(driver, 5.0)
                elif acao == "reload":
                    driver.refresh()
                    _esperar_pronto(driver, 8.0)
                elif acao == "scroll":
                    delta = int(dados.get("deltaY") or 480)
                    driver.execute_script(f"window.scrollBy(0, {delta});")
                    time.sleep(0.35)
                elif acao == "scroll_to":
                    seletor = str(dados.get("seletor") or "").strip()
                    if seletor:
                        driver.execute_script(
                            "arguments[0].scrollIntoView({block:'center'});",
                            driver.find_element(By.CSS_SELECTOR, seletor),
                        )
                        time.sleep(0.3)
                elif acao == "click":
                    handles_antes = list(driver.window_handles)
                    seletor = str(dados.get("seletor") or "").strip()
                    if seletor:
                        alvo = driver.find_element(By.CSS_SELECTOR, seletor)
                        try:
                            driver.execute_script("arguments[0].scrollIntoView({block:'center',inline:'nearest'});", alvo)
                        except Exception:
                            pass
                        try:
                            alvo.click()
                        except Exception:
                            driver.execute_script("arguments[0].click();", alvo)
                    else:
                        x = int(dados.get("x") or 0)
                        y = int(dados.get("y") or 0)
                        driver.execute_script(
                            "const el = document.elementFromPoint(arguments[0], arguments[1]); if (el) { el.focus(); el.click(); }",
                            x, y,
                        )
                    time.sleep(0.5)
                    handles_depois = list(driver.window_handles)
                    if len(handles_depois) > len(handles_antes):
                        novas = [h for h in handles_depois if h not in handles_antes]
                        driver.switch_to.window(novas[-1] if novas else handles_depois[-1])
                    _esperar_pronto(driver, 4.0)
                elif acao == "type":
                    texto = str(dados.get("texto") or "")
                    seletor = str(dados.get("seletor") or "").strip()
                    if seletor:
                        el = driver.find_element(By.CSS_SELECTOR, seletor)
                        el.click()
                        el.clear()
                        el.send_keys(texto)
                        if dados.get("submit"):
                            el.send_keys(Keys.RETURN)
                    else:
                        actions = ActionChains(driver)
                        actions.send_keys(texto)
                        if dados.get("submit"):
                            actions.send_keys(Keys.RETURN)
                        actions.perform()
                    time.sleep(0.8)
                elif acao == "hover":
                    seletor = str(dados.get("seletor") or "").strip()
                    if seletor:
                        ActionChains(driver).move_to_element(
                            driver.find_element(By.CSS_SELECTOR, seletor)
                        ).perform()
                        time.sleep(0.3)
                elif acao == "key":
                    codigo = str(dados.get("codigo") or dados.get("key") or "")
                    tecla = getattr(Keys, codigo.upper(), None) or codigo
                    driver.switch_to.active_element.send_keys(tecla)
                    time.sleep(0.4)
                elif acao == "new_tab":
                    driver.execute_script("window.open('about:blank','_blank');")
                    driver.switch_to.window(driver.window_handles[-1])
                    nova_url = str(dados.get("url") or "").strip()
                    if nova_url and nova_url != "about:blank":
                        driver.get(_normalize_nav_url(nova_url))
                        _esperar_pronto(driver, 8.0 if _tor_mode else 5.0)
                elif acao == "switch_tab":
                    indice = int(dados.get("indice") or 0)
                    abas = driver.window_handles
                    if 0 <= indice < len(abas):
                        driver.switch_to.window(abas[indice])
                        _esperar_pronto(driver, 4.0)
                elif acao == "close_tab":
                    if len(driver.window_handles) > 1:
                        driver.close()
                        driver.switch_to.window(driver.window_handles[0])
                        _esperar_pronto(driver, 4.0)
                    else:
                        driver.get("about:blank")
                elif acao == "viewport":
                    largura = int(dados.get("largura") or VIEWPORT_W)
                    altura = int(dados.get("altura") or VIEWPORT_H)
                    _viewport_override = (largura, altura)
                    driver.set_window_size(largura, altura)
                elif acao == "pdf":
                    dados_pdf = driver.execute_cdp_cmd("Page.printToPDF", {"printBackground": True})
                    self._json(200, {"status": "sucesso", "torMode": _tor_mode, "pdf": dados_pdf.get("data", "")})
                    return
                elif acao == "execute":
                    script = str(dados.get("script") or "")
                    resultado = driver.execute_script(script)
                    self._json(200, {"status": "sucesso", "torMode": _tor_mode, "resultado": resultado})
                    return
                elif acao == "extract_study":
                    driver.set_script_timeout(12)
                    study_data = driver.execute_async_script(_JS_EXTRACT_STUDY)
                    self._json(200, {
                        "status": "sucesso",
                        "torMode": _tor_mode,
                        "profileId": _profile_id,
                        "profileMode": _profile_mode,
                        "study": study_data,
                    })
                    return
                elif acao == "axtree":
                    try:
                        _bd_dir = os.path.dirname(os.path.abspath(__file__))
                        if _bd_dir not in sys.path:
                            sys.path.insert(0, _bd_dir)
                        from browser_axtree import extract_axtree
                        max_nodes = int(dados.get("maxNodes") or 180)
                        interactive_only = bool(dados.get("interactiveOnly", True))
                        prefer_js = bool(dados.get("preferJsCoords", True))
                        ax = extract_axtree(
                            driver,
                            max_nodes=max_nodes,
                            interactive_only=interactive_only,
                            prefer_js_coords=prefer_js,
                        )
                        self._json(200, {"status": "sucesso" if ax.get("ok") else "erro", "torMode": _tor_mode, "axtree": ax})
                    except Exception as ax_exc:
                        self._json(200, {"status": "erro", "torMode": _tor_mode, "saida": f"AXTree indisponivel: {ax_exc}"})
                    return
                elif acao == "click_axref":
                    try:
                        _bd_dir = os.path.dirname(os.path.abspath(__file__))
                        if _bd_dir not in sys.path:
                            sys.path.insert(0, _bd_dir)
                        from browser_axtree import click_axref
                        res = click_axref(driver, str(dados.get("ref") or ""))
                        frame = capturar_frame(driver)
                        self._json(200, {"status": "sucesso" if res.get("ok") else "erro", "torMode": _tor_mode, "click": res, "frame": frame})
                    except Exception as ax_exc:
                        self._json(200, {"status": "erro", "torMode": _tor_mode, "saida": f"click_axref erro: {ax_exc}"})
                    return

                frame = capturar_frame(driver)
                self._json(200, {"status": "sucesso", "torMode": _tor_mode, "frame": frame})
        except Exception as e:
            self._json(200, {"status": "erro", "torMode": _tor_mode, "saida": str(e)})

    def _json(self, code: int, payload: dict):
        b = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def log_message(self, format, *args):
        pass


class ThreadedServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    with ThreadedServer(("127.0.0.1", PORT), DaemonHandler) as srv:
        srv.serve_forever()
