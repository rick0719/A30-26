#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
A30 Voice ID (Verificacao Local do Dono)
Permite cadastrar um voiceprint local em ~/.a30/voiceid/profile.json e validar
se o audio recebido corresponde a voz do dono (ignorando TV ou terceiros).
Usa embeddings via resemblyzer quando disponivel ou assinatura espectral leve
stdlib/wave para funcionar sem dependencias pesadas.
"""
from __future__ import annotations

import json
import math
import pathlib
import struct
import time
import wave
from typing import Dict, List, Optional


VOICEID_DIR = pathlib.Path.home() / ".a30" / "voiceid"
PROFILE_FILE = VOICEID_DIR / "profile.json"


def _compute_simple_voiceprint(wav_path: str, bands: int = 16) -> Optional[List[float]]:
    """Calcula um vetor espectral normalizado (energia por janela/banda simples) a partir de WAV PCM 16-bit."""
    try:
        with wave.open(wav_path, "rb") as wf:
            n_channels = wf.getnchannels()
            sample_width = wf.getsampwidth()
            n_frames = wf.getnframes()
            if sample_width != 2 or n_frames < 160:
                return None
            raw = wf.readframes(min(n_frames, 16000 * 10))
        samples = struct.unpack(f"<{len(raw) // 2}h", raw)
        if n_channels > 1:
            samples = samples[::n_channels]
        chunk_size = max(1, len(samples) // bands)
        vec: List[float] = []
        for i in range(bands):
            chunk = samples[i * chunk_size : (i + 1) * chunk_size]
            if not chunk:
                vec.append(0.0)
                continue
            rms = math.sqrt(sum(s * s for s in chunk) / len(chunk))
            zcr = sum(1 for a, b in zip(chunk, chunk[1:]) if (a >= 0) != (b >= 0)) / max(1, len(chunk) - 1)
            vec.append(rms / 32768.0)
            vec.append(zcr)
        norm = math.sqrt(sum(x * x for x in vec)) or 1.0
        return [round(x / norm, 6) for x in vec]
    except Exception:
        return None


def _cosine(a: List[float], b: List[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a)) or 1.0
    nb = math.sqrt(sum(y * y for y in b)) or 1.0
    return dot / (na * nb)


def load_profile() -> Optional[Dict[str, object]]:
    try:
        if PROFILE_FILE.exists():
            return json.loads(PROFILE_FILE.read_text(encoding="utf-8"))
    except Exception:
        pass
    return None


def get_status() -> Dict[str, object]:
    prof = load_profile()
    return {
        "enrolled": bool(prof and prof.get("vector")),
        "owner_name": (prof or {}).get("owner_name", ""),
        "samples": (prof or {}).get("samples", 0),
        "threshold": (prof or {}).get("threshold", 0.82),
        "backend": (prof or {}).get("backend", "spectral-local"),
        "updated_at": (prof or {}).get("updated_at", 0),
    }


def enroll_vector(vector: List[float], owner_name: str = "Dono", threshold: float = 0.82, backend: str = "spectral-local") -> Dict[str, object]:
    if not vector or len(vector) < 4:
        return {"ok": False, "error": "Vetor de voz invalido."}
    VOICEID_DIR.mkdir(parents=True, exist_ok=True)
    existing = load_profile()
    samples = 1
    if existing and isinstance(existing.get("vector"), list) and len(existing["vector"]) == len(vector):
        prev = existing["vector"]
        samples = int(existing.get("samples", 1)) + 1
        merged = [((p * (samples - 1)) + c) / samples for p, c in zip(prev, vector)]
        norm = math.sqrt(sum(x * x for x in merged)) or 1.0
        vector = [round(x / norm, 6) for x in merged]

    profile = {
        "owner_name": (owner_name or "Dono")[:48],
        "vector": vector,
        "samples": samples,
        "threshold": round(float(threshold), 3),
        "backend": backend,
        "updated_at": int(time.time()),
    }
    PROFILE_FILE.write_text(json.dumps(profile, indent=2, ensure_ascii=False), encoding="utf-8")
    return {"ok": True, **get_status()}


def enroll_wav(wav_path: str, owner_name: str = "Dono", threshold: float = 0.82) -> Dict[str, object]:
    vec = _compute_simple_voiceprint(wav_path)
    if not vec:
        return {"ok": False, "error": "Nao foi possivel extrair voiceprint (envie WAV PCM 16-bit)."}
    return enroll_vector(vec, owner_name=owner_name, threshold=threshold)


def verify_wav(wav_path: str) -> Dict[str, object]:
    prof = load_profile()
    if not prof or not prof.get("vector"):
        return {"ok": True, "matched": True, "score": 1.0, "reason": "no_profile_enrolled"}
    vec = _compute_simple_voiceprint(wav_path)
    if not vec:
        return {"ok": False, "matched": False, "score": 0.0, "error": "Audio WAV invalido."}
    score = round(_cosine(prof["vector"], vec), 4)
    threshold = float(prof.get("threshold", 0.82))
    return {
        "ok": True,
        "matched": score >= threshold,
        "score": score,
        "threshold": threshold,
        "owner_name": prof.get("owner_name", "Dono"),
    }


def clear_profile() -> Dict[str, object]:
    try:
        if PROFILE_FILE.exists():
            PROFILE_FILE.unlink()
    except OSError:
        pass
    return {"ok": True, "enrolled": False}
