#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
A30 Pilot Status Pill (Windows)
Capsula flutuante discreta no topo da tela mostrando o passo atual do Piloto,
tempo decorrido e lembrete de parada (Esc 2x ou mover o mouse).
"""
from __future__ import annotations

import platform
import threading
import time
from typing import Dict


class PilotStatusPill:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._active = False
        self._step_text = "Aguardando..."
        self._started_at = 0.0
        self._stop_evt = threading.Event()
        self._supported = platform.system().lower() == "windows"
        self._thread: threading.Thread | None = None

    def update(self, step_text: str) -> None:
        with self._lock:
            self._step_text = (step_text or "Executando...").strip()[:64]

    def start(self, initial_step: str = "Piloto ativo") -> Dict[str, object]:
        with self._lock:
            self._step_text = initial_step[:64]
            self._started_at = time.time()
            if self._active:
                return {"ok": True, "active": True, "supported": self._supported}
            self._active = True
            self._stop_evt.clear()
        if self._supported:
            self._thread = threading.Thread(target=self._run_loop, daemon=True)
            self._thread.start()
        return {"ok": True, "active": True, "supported": self._supported}

    def stop(self) -> Dict[str, object]:
        with self._lock:
            self._active = False
            self._stop_evt.set()
        return {"ok": True, "active": False}

    def status(self) -> Dict[str, object]:
        with self._lock:
            elapsed = round(max(0.0, time.time() - self._started_at), 1) if self._active and self._started_at else 0.0
            return {
                "active": self._active,
                "supported": self._supported,
                "step": self._step_text,
                "elapsed_s": elapsed,
            }

    def _run_loop(self) -> None:
        try:
            import tkinter as tk

            root = tk.Tk()
            root.overrideredirect(True)
            root.attributes("-topmost", True)
            root.configure(bg="#090D16")
            sw = root.winfo_screenwidth()
            w, h = 420, 38
            root.geometry(f"{w}x{h}+{(sw - w) // 2}+14")

            canvas = tk.Canvas(root, width=w, height=h, bg="#090D16", highlightthickness=1, highlightbackground="#10B981")
            canvas.pack()

            def tick() -> None:
                if self._stop_evt.is_set():
                    root.destroy()
                    return
                with self._lock:
                    step = self._step_text
                    elapsed = int(max(0, time.time() - self._started_at))
                canvas.delete("all")
                canvas.create_oval(12, 13, 24, 25, fill="#10B981", outline="")
                canvas.create_text(34, 19, anchor="w", text=f"A30 PILOT · {step}", fill="#F1F5F9", font=("Segoe UI", 9, "bold"))
                canvas.create_text(w - 14, 19, anchor="e", text=f"{elapsed}s | Esc 2x para parar", fill="#94A3B8", font=("Segoe UI", 8))
                root.after(150, tick)

            tick()
            root.mainloop()
        except Exception:
            with self._lock:
                self._supported = False
            while not self._stop_evt.is_set():
                time.sleep(0.25)


PILOT_PILL = PilotStatusPill()
