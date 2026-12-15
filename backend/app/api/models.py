from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from ..services.device_manager import as_dicts, list_devices
from ..services.model_manager import ModelError

router = APIRouter()


def _mm(request: Request):
    return request.app.state.models


@router.get("/models")
def models(request: Request) -> dict:
    mm = _mm(request)
    return {"models": mm.status(), "disk_free_bytes": mm.disk_free_bytes(), "models_dir": str(mm.dir)}


@router.post("/models/{model_id}/download", status_code=202)
def download(model_id: str, request: Request) -> dict:
    try:
        st = _mm(request).start_download(model_id)
    except ModelError as e:
        raise HTTPException(404, str(e)) from e
    return {"model": model_id, "status": st.status}


@router.delete("/models/{model_id}/download")
def cancel_download(model_id: str, request: Request) -> dict:
    _mm(request).cancel_download(model_id)
    return {"model": model_id, "status": "cancelling"}


@router.delete("/models/{model_id}")
def delete(model_id: str, request: Request) -> dict:
    try:
        _mm(request).delete(model_id)
    except ModelError as e:
        raise HTTPException(404, str(e)) from e
    return {"model": model_id, "deleted": True}


@router.get("/devices")
def devices(request: Request) -> dict:
    s = request.app.state.settings
    return {"devices": as_dicts(list_devices()), "default": s.device}
