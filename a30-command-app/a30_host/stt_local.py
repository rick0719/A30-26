#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
A30 Local STT (faster-whisper opcional)
Transcreve audio offline usando faster-whisper (CTranslate2) quando instalado,
mantendo a Web Speech API e o Gemini Live intactos como opcoes principais.
"""
from __future__ import annotations

import os
from typing import Dict


_MODEL_CACHE: dict = {}


def stt_status() -> Dict[str, object]:
    try:
        import faster_whisper  # noqa: F401
        return {
            "available": True,
            "engine": "faster-whisper",
            "default_model": os.environ.get("A30_WHISPER_MODEL", "base"),
            "language": os.environ.get("A30_WHISPER_LANG", "pt"),
        }
    except ImportError:
        return {
            "available": False,
            "engine": "faster-whisper",
            "install_hint": "pip install faster-whisper",
            "default_model": os.environ.get("A30_WHISPER_MODEL", "base"),
        }


def transcribe_file(audio_path: str, model_size: str = "", language: str = "pt") -> Dict[str, object]:
    if not audio_path or not os.path.exists(audio_path):
        return {"ok": False, "text": "", "error": "Arquivo de audio nao encontrado."}
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        return {
            "ok": False,
            "text": "",
            "error": "faster-whisper nao instalado. Execute: pip install faster-whisper",
        }

    chosen = (model_size or os.environ.get("A30_WHISPER_MODEL", "base")).strip()
    device = os.environ.get("A30_WHISPER_DEVICE", "cpu")
    compute = os.environ.get("A30_WHISPER_COMPUTE", "int8")
    try:
        if chosen not in _MODEL_CACHE:
            _MODEL_CACHE[chosen] = WhisperModel(chosen, device=device, compute_type=compute)
        model = _MODEL_CACHE[chosen]
        segments, info = model.transcribe(audio_path, language=language or None, vad_filter=True)
        text = " ".join(seg.text.strip() for seg in segments).strip()
        return {
            "ok": True,
            "engine": "faster-whisper",
            "model": chosen,
            "language": getattr(info, "language", language),
            "duration": round(float(getattr(info, "duration", 0.0)), 2),
            "text": text,
        }
    except Exception as exc:
        return {"ok": False, "text": "", "error": str(exc)}
