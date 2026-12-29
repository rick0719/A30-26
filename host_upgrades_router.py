#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
A30 Host Upgrades FastAPI Router
Expoe os modulos de Pilot (cursor, pill, kill-switch), OCR offline do Windows,
App Tracker, Voice ID, STT local (faster-whisper), Tailscale e MCP local
sem alterar nenhuma rota existente do servidor_a30_v27.py.
"""
from __future__ import annotations

import base64
import os
import tempfile
from typing import Any, Dict

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app_tracker import APP_TRACKER
from mcp_bridge import LocalMCPServer
from phone_link_tailscale import start_tailscale_serve, stop_tailscale_serve, tailscale_status
from pilot_cursor import CURSOR_OVERLAY
from pilot_killswitch import PILOT_KILLSWITCH
from pilot_pill import PILOT_PILL
from screen_text import capture_and_ocr, run_local_ocr
from stt_local import stt_status, transcribe_file
from voice_id import clear_profile, enroll_wav, get_status as voice_status, verify_wav


class PilotStartReq(BaseModel):
    step: str = "Piloto ativo"
    color: str = "#10B981"


class PilotMoveReq(BaseModel):
    x: int = 0
    y: int = 0
    label: str = "A30"
    step: str = ""


class OcrReq(BaseModel):
    image_path: str = ""
    image_base64: str = ""


class VoiceReq(BaseModel):
    owner_name: str = "Dono"
    threshold: float = 0.82
    wav_base64: str = ""
    wav_path: str = ""


class SttReq(BaseModel):
    audio_path: str = ""
    audio_base64: str = ""
    model_size: str = ""
    language: str = "pt"


class TailscaleServeReq(BaseModel):
    port: int = 8000
    app_port: int | None = None
    api_port: int | None = None
    funnel: bool = False


def _write_temp_b64(b64: str, suffix: str) -> str:
    cleaned = b64.split(",", 1)[-1].strip()
    data = base64.b64decode(cleaned)
    fd, path = tempfile.mkstemp(suffix=suffix)
    with os.fdopen(fd, "wb") as f:
        f.write(data)
    return path


def build_local_mcp() -> LocalMCPServer:
    srv = LocalMCPServer(name="a30-host-mcp", version="1.0.0")
    srv.register(
        "pilot_status",
        "Retorna status atual do cursor, pilula e kill-switch do Piloto A30.",
        {"type": "object", "properties": {}},
        lambda _a: {
            "cursor": CURSOR_OVERLAY.status(),
            "pill": PILOT_PILL.status(),
            "killswitch": PILOT_KILLSWITCH.status(),
        },
    )
    srv.register(
        "apps_usage_today",
        "Resumo de aplicativos usados hoje no computador hospedeiro.",
        {"type": "object", "properties": {}},
        lambda _a: APP_TRACKER.summary(),
    )
    srv.register(
        "tailscale_status",
        "Status da rede privada Tailscale no hospedeiro.",
        {"type": "object", "properties": {}},
        lambda _a: tailscale_status(),
    )
    srv.register(
        "ocr_image_path",
        "Executa OCR offline nativo em uma imagem local.",
        {"type": "object", "properties": {"image_path": {"type": "string"}}, "required": ["image_path"]},
        lambda a: run_local_ocr(str(a.get("image_path", ""))),
    )
    return srv


HOST_MCP = build_local_mcp()


def create_upgrades_router(auth_dep: Any) -> APIRouter:
    router = APIRouter(dependencies=[Depends(auth_dep)])

    @router.get("/pilot/status")
    async def pilot_status():
        return {
            "ok": True,
            "cursor": CURSOR_OVERLAY.status(),
            "pill": PILOT_PILL.status(),
            "killswitch": PILOT_KILLSWITCH.status(),
        }

    @router.post("/pilot/start")
    async def pilot_start(req: PilotStartReq):
        CURSOR_OVERLAY.set_color(req.color)
        c = CURSOR_OVERLAY.start()
        p = PILOT_PILL.start(req.step)

        def _on_kill(_reason: str) -> None:
            CURSOR_OVERLAY.stop()
            PILOT_PILL.stop()

        k = PILOT_KILLSWITCH.start(on_trigger=_on_kill)
        return {"ok": True, "cursor": c, "pill": p, "killswitch": k}

    @router.post("/pilot/move")
    async def pilot_move(req: PilotMoveReq):
        PILOT_KILLSWITCH.mark_pilot_move(req.x, req.y)
        CURSOR_OVERLAY.move_to(req.x, req.y, req.label)
        if req.step:
            PILOT_PILL.update(req.step)
        return {"ok": True, "cursor": CURSOR_OVERLAY.status()}

    @router.post("/pilot/esc")
    async def pilot_esc():
        triggered = PILOT_KILLSWITCH.register_esc_press()
        if triggered:
            CURSOR_OVERLAY.stop()
            PILOT_PILL.stop()
        return {"ok": True, "triggered": triggered, "killswitch": PILOT_KILLSWITCH.status()}

    @router.post("/pilot/stop")
    async def pilot_stop():
        return {
            "ok": True,
            "cursor": CURSOR_OVERLAY.stop(),
            "pill": PILOT_PILL.stop(),
            "killswitch": PILOT_KILLSWITCH.stop(),
        }

    @router.post("/ocr/screen")
    async def ocr_screen(req: OcrReq):
        if req.image_base64:
            cleaned = req.image_base64.split(",", 1)[-1].strip()
            return capture_and_ocr(base64.b64decode(cleaned))
        return run_local_ocr(req.image_path)

    @router.get("/apps/usage")
    async def apps_usage(day: str = ""):
        return APP_TRACKER.summary(day=day or None)

    @router.post("/apps/usage/start")
    async def apps_usage_start():
        return APP_TRACKER.start()

    @router.post("/apps/usage/stop")
    async def apps_usage_stop():
        return APP_TRACKER.stop()

    @router.get("/voice/status")
    async def voice_get_status():
        return {"ok": True, "voice_id": voice_status(), "stt_local": stt_status()}

    @router.post("/voice/enroll")
    async def voice_enroll(req: VoiceReq):
        if req.wav_base64:
            tmp = _write_temp_b64(req.wav_base64, ".wav")
            try:
                return enroll_wav(tmp, owner_name=req.owner_name, threshold=req.threshold)
            finally:
                try:
                    os.remove(tmp)
                except OSError:
                    pass
        return enroll_wav(req.wav_path, owner_name=req.owner_name, threshold=req.threshold)

    @router.post("/voice/verify")
    async def voice_verify(req: VoiceReq):
        if req.wav_base64:
            tmp = _write_temp_b64(req.wav_base64, ".wav")
            try:
                return verify_wav(tmp)
            finally:
                try:
                    os.remove(tmp)
                except OSError:
                    pass
        return verify_wav(req.wav_path)

    @router.post("/voice/clear")
    async def voice_clear():
        return clear_profile()

    @router.post("/stt/local")
    async def stt_local_run(req: SttReq):
        if req.audio_base64:
            tmp = _write_temp_b64(req.audio_base64, ".wav")
            try:
                return transcribe_file(tmp, model_size=req.model_size, language=req.language)
            finally:
                try:
                    os.remove(tmp)
                except OSError:
                    pass
        return transcribe_file(req.audio_path, model_size=req.model_size, language=req.language)

    @router.get("/tailscale/status")
    async def ts_status():
        return tailscale_status()

    @router.post("/tailscale/serve")
    async def ts_serve(req: TailscaleServeReq):
        return start_tailscale_serve(
            port=req.port,
            app_port=req.app_port,
            api_port=req.api_port,
            funnel=req.funnel,
        )

    @router.post("/tailscale/stop")
    async def ts_stop():
        return stop_tailscale_serve()

    @router.post("/mcp/rpc")
    async def host_mcp_rpc(payload: Dict[str, Any]):
        return HOST_MCP.handle_rpc(payload)

    return router
