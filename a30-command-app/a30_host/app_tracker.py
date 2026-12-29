#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
A30 App Usage Tracker (Windows / Cross-Platform)
Registra em background qual aplicativo esta em foco a cada 5s (ignorando tempo
ocioso) e salva um resumo diario em ~/.a30/app_usage.json.
"""
from __future__ import annotations

import json
import pathlib
import platform
import threading
import time
from datetime import datetime
from typing import Dict, List


USAGE_FILE = pathlib.Path.home() / ".a30" / "app_usage.json"


def _get_foreground_app_windows() -> tuple[str, str]:
    try:
        import ctypes
        user32 = ctypes.windll.user32
        hwnd = user32.GetForegroundWindow()
        if not hwnd:
            return "", ""
        length = user32.GetWindowTextLengthW(hwnd)
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        title = buf.value.strip()
        pid = ctypes.c_ulong()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        app_name = title.split(" - ")[-1].strip() if " - " in title else (title[:40] or f"pid:{pid.value}")
        return app_name[:60], title[:120]
    except Exception:
        return "", ""


def _get_idle_seconds_windows() -> float:
    try:
        import ctypes

        class LASTINPUTINFO(ctypes.Structure):
            _fields_ = [("cbSize", ctypes.c_uint), ("dwTime", ctypes.c_uint)]

        lii = LASTINPUTINFO()
        lii.cbSize = ctypes.sizeof(LASTINPUTINFO)
        if ctypes.windll.user32.GetLastInputInfo(ctypes.byref(lii)):
            millis = ctypes.windll.kernel32.GetTickCount() - lii.dwTime
            return max(0.0, millis / 1000.0)
    except Exception:
        pass
    return 0.0


class AppUsageTracker:
    def __init__(self, interval_s: float = 5.0, idle_limit_s: float = 120.0) -> None:
        self._lock = threading.Lock()
        self.interval_s = interval_s
        self.idle_limit_s = idle_limit_s
        self._running = False
        self._stop_evt = threading.Event()
        self._data: Dict[str, Dict[str, float]] = self._load()

    def _today(self) -> str:
        return datetime.now().strftime("%Y-%m-%d")

    def _load(self) -> Dict[str, Dict[str, float]]:
        try:
            if USAGE_FILE.exists():
                raw = json.loads(USAGE_FILE.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    return raw
        except Exception:
            pass
        return {}

    def _save(self) -> None:
        try:
            USAGE_FILE.parent.mkdir(parents=True, exist_ok=True)
            USAGE_FILE.write_text(json.dumps(self._data, indent=2, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass

    def start(self) -> Dict[str, object]:
        with self._lock:
            if self._running:
                return {"ok": True, "running": True}
            self._running = True
            self._stop_evt.clear()
        threading.Thread(target=self._loop, daemon=True).start()
        return {"ok": True, "running": True, "supported": platform.system().lower() == "windows"}

    def stop(self) -> Dict[str, object]:
        with self._lock:
            self._running = False
            self._stop_evt.set()
            self._save()
        return {"ok": True, "running": False}

    def record(self, app_name: str, seconds: float) -> None:
        if not app_name:
            return
        day = self._today()
        with self._lock:
            bucket = self._data.setdefault(day, {})
            bucket[app_name] = round(bucket.get(app_name, 0.0) + seconds, 1)

    def summary(self, day: str | None = None, limit: int = 12) -> Dict[str, object]:
        target_day = day or self._today()
        with self._lock:
            bucket = dict(self._data.get(target_day, {}))
        items: List[Dict[str, object]] = [
            {"app": k, "seconds": v, "minutes": round(v / 60.0, 1)}
            for k, v in sorted(bucket.items(), key=lambda kv: kv[1], reverse=True)[:limit]
        ]
        total_s = round(sum(bucket.values()), 1)
        return {
            "ok": True,
            "day": target_day,
            "running": self._running,
            "total_seconds": total_s,
            "total_minutes": round(total_s / 60.0, 1),
            "apps": items,
        }

    def _loop(self) -> None:
        is_win = platform.system().lower() == "windows"
        ticks = 0
        while not self._stop_evt.is_set():
            if is_win and _get_idle_seconds_windows() < self.idle_limit_s:
                app, _ = _get_foreground_app_windows()
                if app:
                    self.record(app, self.interval_s)
            ticks += 1
            if ticks % 12 == 0:
                self._save()
            self._stop_evt.wait(self.interval_s)


APP_TRACKER = AppUsageTracker()
