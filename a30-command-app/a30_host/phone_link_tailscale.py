#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
A30 Tailscale Link (Modo preferencial para uso diario com URL fixa HTTPS)
- Private Serve: acesso direto e criptografado entre seus dispositivos Tailscale
  (App Web em https://<maquina>.ts.net e API em https://<maquina>.ts.net:8443)
- Funnel (opcional): URL HTTPS publica fixa para o preview na nuvem conectar sem
  precisar trocar trycloudflare.com toda vez que reiniciar.
O tunel cloudflared permanece intacto como fallback automatico.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from typing import Dict, Optional


def find_tailscale_exe() -> Optional[str]:
    exe = shutil.which("tailscale") or shutil.which("tailscale.exe")
    if exe:
        return exe
    candidates = [
        r"C:\Program Files\Tailscale\tailscale.exe",
        r"C:\Program Files (x86)\Tailscale\tailscale.exe",
        "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
        "/usr/bin/tailscale",
        "/usr/local/bin/tailscale",
    ]
    for path in candidates:
        if os.path.isfile(path):
            return path
    return None


def _parse_serve_flags(exe: str) -> Dict[str, object]:
    info: Dict[str, object] = {"serve_active": False, "funnel_active": False, "routes": {}}
    try:
        proc = subprocess.run([exe, "serve", "status", "--json"], capture_output=True, text=True, timeout=8)
        if proc.returncode != 0 or not proc.stdout.strip():
            return info
        data = json.loads(proc.stdout)
        web = data.get("Web") or {}
        allow_funnel = data.get("AllowFunnel") or {}
        if web:
            info["serve_active"] = True
            routes = {}
            for host_port, cfg in web.items():
                handlers = (cfg or {}).get("Handlers") or {}
                for route_path, hcfg in handlers.items():
                    proxy = (hcfg or {}).get("Proxy")
                    if proxy:
                        routes[f"{host_port}{route_path}"] = proxy
            info["routes"] = routes
        if any(bool(v) for v in allow_funnel.values()):
            info["funnel_active"] = True
    except Exception:
        pass
    return info


def tailscale_status() -> Dict[str, object]:
    exe = find_tailscale_exe()
    if not exe:
        return {
            "installed": False,
            "connected": False,
            "dns_name": "",
            "tailscale_ips": [],
            "serve_url": "",
            "api_serve_url": "",
            "serve_active": False,
            "funnel_active": False,
            "hint": "Instale o Tailscale (winget install Tailscale.Tailscale) para usar URL fixa privada.",
        }
    try:
        proc = subprocess.run([exe, "status", "--json"], capture_output=True, text=True, timeout=8)
        if proc.returncode != 0:
            return {
                "installed": True,
                "connected": False,
                "serve_url": "",
                "api_serve_url": "",
                "error": (proc.stderr or proc.stdout).strip()[:250],
            }
        data = json.loads(proc.stdout or "{}")
        self_node = data.get("Self") or {}
        dns_name = str(self_node.get("DNSName") or "").rstrip(".")
        ips = self_node.get("TailscaleIPs") or []
        connected = data.get("BackendState") == "Running"
        serve_info = _parse_serve_flags(exe) if connected else {}
        return {
            "installed": True,
            "connected": connected,
            "backend_state": data.get("BackendState", "unknown"),
            "dns_name": dns_name,
            "tailscale_ips": ips,
            "serve_url": f"https://{dns_name}" if dns_name else "",
            "api_serve_url": f"https://{dns_name}:8443" if dns_name else "",
            "serve_active": bool(serve_info.get("serve_active")),
            "funnel_active": bool(serve_info.get("funnel_active")),
            "routes": serve_info.get("routes") or {},
        }
    except Exception as exc:
        return {"installed": True, "connected": False, "error": str(exc)}


def start_tailscale_serve(
    port: int = 8000,
    app_port: Optional[int] = None,
    api_port: Optional[int] = None,
    funnel: bool = False,
) -> Dict[str, object]:
    exe = find_tailscale_exe()
    if not exe:
        return {"ok": False, "error": "Tailscale nao encontrado no sistema."}
    mode_cmd = "funnel" if funnel else "serve"
    outputs = []
    try:
        # Quando app_port e api_port forem informados, publica o App Web em :443 e a API em :8443
        if app_port and api_port:
            cmd_app = [exe, mode_cmd, "--bg", "--https=443", f"http://127.0.0.1:{int(app_port)}"]
            p_app = subprocess.run(cmd_app, capture_output=True, text=True, timeout=20)
            if p_app.returncode != 0:
                return {"ok": False, "error": (p_app.stderr or p_app.stdout).strip()[:400]}
            outputs.append(p_app.stdout.strip())

            cmd_api = [exe, mode_cmd, "--bg", "--https=8443", f"http://127.0.0.1:{int(api_port)}"]
            p_api = subprocess.run(cmd_api, capture_output=True, text=True, timeout=20)
            if p_api.returncode != 0:
                return {"ok": False, "error": (p_api.stderr or p_api.stdout).strip()[:400]}
            outputs.append(p_api.stdout.strip())
        else:
            target_port = int(api_port or port)
            cmd = [exe, mode_cmd, "--bg", "--https=443", f"http://127.0.0.1:{target_port}"]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
            if proc.returncode != 0:
                return {"ok": False, "error": (proc.stderr or proc.stdout).strip()[:400]}
            outputs.append(proc.stdout.strip())

        st = tailscale_status()
        return {
            "ok": True,
            "mode": "funnel" if funnel else "serve",
            "port": int(api_port or port),
            "app_port": int(app_port) if app_port else None,
            "api_port": int(api_port) if api_port else int(port),
            "output": "\n".join(x for x in outputs if x)[:400],
            **st,
        }
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def stop_tailscale_serve() -> Dict[str, object]:
    exe = find_tailscale_exe()
    if not exe:
        return {"ok": False, "error": "Tailscale nao encontrado no sistema."}
    try:
        p1 = subprocess.run([exe, "serve", "reset"], capture_output=True, text=True, timeout=10)
        subprocess.run([exe, "funnel", "reset"], capture_output=True, text=True, timeout=10)
        return {
            "ok": p1.returncode == 0,
            "output": (p1.stdout or p1.stderr).strip()[:300],
            **tailscale_status(),
        }
    except Exception as exc:
        return {"ok": False, "error": str(exc)}
