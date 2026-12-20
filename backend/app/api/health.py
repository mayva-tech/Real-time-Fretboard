from __future__ import annotations

import platform

from fastapi import APIRouter, HTTPException, Request

from ..config import API_VERSION, APP_VERSION, is_loopback_client
from ..services.audio_processor import ffmpeg_path

router = APIRouter()


@router.get("/health")
def health(request: Request) -> dict:
    st = request.app.state
    try:
        import torch

        torch_version = torch.__version__
    except ImportError:  # pragma: no cover
        torch_version = None
    return {
        "status": "ok", "app": "fretboard-live-backend", "version": APP_VERSION, "api": API_VERSION,
        "python": platform.python_version(), "torch": torch_version, "ffmpeg": ffmpeg_path() is not None,
        "pairing": st.settings.pairing,
        "worker_alive": st.jobs.worker_alive(),
        "capabilities": {"separation": True, "transcription": False},
    }


@router.get("/session")
def session(request: Request) -> dict:
    """Hands the token to an allowed browser origin on this computer. The Origin header
    cannot be set by a web page, but any local process can send it, so the client
    address must also be loopback. Disable with FRETBOARD_PAIRING=0. Pairing is always
    off when the backend is bound off loopback."""
    s = request.app.state.settings
    origin = request.headers.get("origin")
    client = request.client.host if request.client else ""
    if not s.pairing:
        raise HTTPException(403, "Pairing is disabled; paste the token printed by the backend.")
    if not is_loopback_client(client):
        raise HTTPException(403, "Pairing is only allowed from this computer.")
    if origin is None or origin not in s.allowed_origins:
        raise HTTPException(403, "Pairing needs a browser request from an allowed origin.")
    return {"token": s.token}
