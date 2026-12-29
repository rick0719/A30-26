#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
A30 Pilot Cursor (Windows)
Cursor visual flutuante always-on-top e click-through que acompanha o movimento
do piloto sem roubar foco do usuario. Em Linux/headless opera em modo seguro no-op.
"""
from __future__ import annotations

import platform
import threading
import time
from typing import Dict, Tuple


class PilotCursorOverlay:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._pos: Tuple[int, int] = (0, 0)
        self._active = False
        self._label = "A30"
        self._color = "#10B981"
        self._thread: threading.Thread | None = None
        self._stop_evt = threading.Event()
        self._supported = platform.system().lower() == "windows"

    def move_to(self, x: int, y: int, label: str = "A30") -> None:
        with self._lock:
            self._pos = (int(x), int(y))
            self._label = (label or "A30")[:24]

    def set_color(self, hex_color: str) -> None:
        if hex_color and hex_color.startswith("#") and len(hex_color) in (4, 7):
            with self._lock:
                self._color = hex_color

    def start(self) -> Dict[str, object]:
        with self._lock:
            if self._active:
                return {"ok": True, "active": True, "supported": self._supported}
            self._active = True
            self._stop_evt.clear()
        if self._supported:
            self._thread = threading.Thread(target=self._run_tk_loop, daemon=True)
            self._thread.start()
        return {"ok": True, "active": True, "supported": self._supported}

    def stop(self) -> Dict[str, object]:
        with self._lock:
            self._active = False
            self._stop_evt.set()
        return {"ok": True, "active": False}

    def status(self) -> Dict[str, object]:
        with self._lock:
            return {
                "active": self._active,
                "supported": self._supported,
                "x": self._pos[0],
                "y": self._pos[1],
                "label": self._label,
                "color": self._color,
            }

    def _run_tk_loop(self) -> None:
        try:
            import tkinter as tk
            import ctypes

            root = tk.Tk()
            root.overrideredirect(True)
            root.attributes("-topmost", True)
            bg_key = "#010203"
            root.config(bg=bg_key)
            root.attributes("-transparentcolor", bg_key)

            canvas = tk.Canvas(root, width=120, height=44, bg=bg_key, highlightthickness=0)
            canvas.pack()

            # Torna a janela click-through no Windows (WS_EX_LAYERED | WS_EX_TRANSPARENT)
            try:
                hwnd = ctypes.windll.user32.GetParent(root.winfo_id())
                GWL_EXSTYLE = -20
                WS_EX_LAYERED = 0x00080000
                WS_EX_TRANSPARENT = 0x00000020
                style = ctypes.windll.user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
                ctypes.windll.user32.SetWindowLongW(hwnd, GWL_EXSTYLE, style | WS_EX_LAYERED | WS_EX_TRANSPARENT)
            except Exception:
                pass

            def tick() -> None:
                if self._stop_evt.is_set():
                    root.destroy()
                    return
                with self._lock:
                    x, y = self._pos
                    label = self._label
                    color = self._color
                canvas.delete("all")
                canvas.create_polygon(4, 4, 4, 24, 11, 18, 19, 20, fill=color, outline="#ffffff", width=1.5)
                canvas.create_rectangle(18, 16, 114, 34, fill="#090D16", outline=color, width=1)
                canvas.create_text(24, 25, anchor="w", text=label, fill="#E2E8F0", font=("Segoe UI", 8, "bold"))
                root.geometry(f"+{max(0, x - 4)}+{max(0, y - 4)}")
                root.after(40, tick)

            tick()
            root.mainloop()
        except Exception:
            with self._lock:
                self._supported = False
            while not self._stop_evt.is_set():
                time.sleep(0.25)


CURSOR_OVERLAY = PilotCursorOverlay()
