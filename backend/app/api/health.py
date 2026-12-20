from __future__ import annotations

import platform

from fastapi import APIRouter, HTTPException, Request

from ..config import API_VERSION, APP_VERSION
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
    """Hands the token to an allowed browser origin. The Origin header cannot be set by
    a web page, so other sites cannot read it; disable with FRETBOARD_PAIRING=0."""
    s = request.app.state.settings
    origin = request.headers.get("origin")
    if not s.pairing:
        raise HTTPException(403, "Pairing is disabled; paste the token printed by the backend.")
    if origin is None or origin not in s.allowed_origins:
        raise HTTPException(403, "Pairing needs a browser request from an allowed origin.")
    return {"token": s.token}
