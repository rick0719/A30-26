#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
A30 Pilot Physical Kill-Switch
Interrompe imediatamente o modo Piloto quando o usuario:
- Pressiona Esc duas vezes em menos de 1.2s, OU
- Move o mouse abruptamente (> threshold px) fora de uma acao do proprio Piloto.
"""
from __future__ import annotations

import platform
import threading
import time
from typing import Callable, Dict, Optional, Tuple


class PilotKillSwitch:
    def __init__(self, mouse_threshold_px: int = 85, double_esc_window_s: float = 1.2) -> None:
        self._lock = threading.Lock()
        self.mouse_threshold_px = mouse_threshold_px
        self.double_esc_window_s = double_esc_window_s
        self._running = False
        self._triggered = False
        self._trigger_reason = ""
        self._last_esc_ts = 0.0
        self._last_pilot_move_ts = 0.0
        self._expected_pos: Optional[Tuple[int, int]] = None
        self._on_trigger: Optional[Callable[[str], None]] = None
        self._stop_evt = threading.Event()
        self._thread: threading.Thread | None = None

    def mark_pilot_move(self, x: int, y: int) -> None:
        with self._lock:
            self._expected_pos = (int(x), int(y))
            self._last_pilot_move_ts = time.time()

    def register_esc_press(self) -> bool:
        """Pode ser chamado pela UI/daemon ou pelo listener de teclado."""
        now = time.time()
        with self._lock:
            if now - self._last_esc_ts <= self.double_esc_window_s:
                self._fire("double_esc")
                return True
            self._last_esc_ts = now
            return False

    def _fire(self, reason: str) -> None:
        if self._triggered:
            return
        self._triggered = True
        self._trigger_reason = reason
        self._running = False
        self._stop_evt.set()
        cb = self._on_trigger
        if cb:
            try:
                cb(reason)
            except Exception:
                pass

    def start(self, on_trigger: Optional[Callable[[str], None]] = None) -> Dict[str, object]:
        with self._lock:
            self._on_trigger = on_trigger
            self._triggered = False
            self._trigger_reason = ""
            self._last_esc_ts = 0.0
            self._running = True
            self._stop_evt.clear()
        if platform.system().lower() == "windows":
            self._thread = threading.Thread(target=self._watch_windows, daemon=True)
            self._thread.start()
        return {"ok": True, "watching": True}

    def stop(self) -> Dict[str, object]:
        with self._lock:
            self._running = False
            self._stop_evt.set()
        return {"ok": True, "watching": False}

    def status(self) -> Dict[str, object]:
        with self._lock:
            return {
                "watching": self._running,
                "triggered": self._triggered,
                "reason": self._trigger_reason,
                "mouse_threshold_px": self.mouse_threshold_px,
            }

    def _watch_windows(self) -> None:
        try:
            import ctypes
            from ctypes import wintypes

            user32 = ctypes.windll.user32
            VK_ESCAPE = 0x1B
            prev_esc_down = False
            pt = wintypes.POINT()
            user32.GetCursorPos(ctypes.byref(pt))
            baseline = (pt.x, pt.y)

            while not self._stop_evt.is_set():
                # 1. Detecta duplo Esc
                esc_down = bool(user32.GetAsyncKeyState(VK_ESCAPE) & 0x8000)
                if esc_down and not prev_esc_down:
                    if self.register_esc_press():
                        return
                prev_esc_down = esc_down

                # 2. Detecta movimento humano abrupto do mouse
                user32.GetCursorPos(ctypes.byref(pt))
                cur = (pt.x, pt.y)
                with self._lock:
                    grace = (time.time() - self._last_pilot_move_ts) < 0.6
                    exp = self._expected_pos
                if grace and exp is not None:
                    baseline = cur
                else:
                    dx = abs(cur[0] - baseline[0])
                    dy = abs(cur[1] - baseline[1])
                    if dx >= self.mouse_threshold_px or dy >= self.mouse_threshold_px:
                        with self._lock:
                            self._fire("mouse_moved")
                        return
                time.sleep(0.05)
        except Exception:
            pass


PILOT_KILLSWITCH = PilotKillSwitch()
