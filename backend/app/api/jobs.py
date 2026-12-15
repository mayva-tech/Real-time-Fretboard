from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, StreamingResponse

from ..services.job_manager import ACTIVE, JobError
from ..services.model_manager import ModelError

router = APIRouter()

MEDIA = {"wav": "audio/wav", "flac": "audio/flac", "ogg": "audio/ogg", "aiff": "audio/aiff", "mp3": "audio/mpeg",
         "m4a": "audio/mp4", "aac": "audio/aac"}


def _jm(request: Request):
    return request.app.state.jobs


def _err(e: Exception):
    if isinstance(e, JobError):
        return HTTPException(e.status, str(e))
    return HTTPException(400, str(e))


@router.post("/jobs", status_code=201)
def create_job(request: Request, file: UploadFile = File(...), model: str = Form("htdemucs_6s"),
               quality: str = Form("balanced"), device: str = Form("auto")) -> dict:
    try:
        return _jm(request).create(file.file, file.filename or "song", model=model, quality=quality, device=device)
    except (JobError, ModelError) as e:
        raise _err(e) from e
    finally:
        file.file.close()


@router.get("/jobs")
def list_jobs(request: Request) -> dict:
    return {"jobs": _jm(request).list()}


@router.get("/jobs/{job_id}")
def get_job(job_id: str, request: Request) -> dict:
    try:
        return _jm(request).get(job_id)
    except JobError as e:
        raise _err(e) from e


@router.delete("/jobs/{job_id}")
def delete_job(job_id: str, request: Request) -> dict:
    """Cancels a running job, or deletes a finished one with all its files."""
    try:
        return _jm(request).cancel_or_delete(job_id)
    except JobError as e:
        raise _err(e) from e


@router.get("/jobs/{job_id}/events")
async def job_events(job_id: str, request: Request):
    """Server-Sent Events: a `job` event whenever the job changes, until it ends."""
    jm = _jm(request)
    try:
        jm.get(job_id)
    except JobError as e:
        raise _err(e) from e

    async def gen():
        last = None
        idle = 0
        while True:
            if await request.is_disconnected():
                return
            try:
                job = jm.get(job_id)
            except JobError:
                yield "event: gone\ndata: {}\n\n"
                return
            snap = json.dumps(job)
            if snap != last:
                last = snap
                idle = 0
                yield f"event: job\ndata: {snap}\n\n"
            else:
                idle += 1
                if idle % 30 == 0:
                    yield ": keep-alive\n\n"
            if job["status"] not in ACTIVE:
                return
            await asyncio.sleep(0.5)

    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-store"})


@router.get("/jobs/{job_id}/stems")
def stems(job_id: str, request: Request) -> dict:
    try:
        job = _jm(request).get(job_id)
    except JobError as e:
        raise _err(e) from e
    return {"job": job_id, "status": job["status"], "stems": job["stems"], "original": {"format": job["format"]}}


@router.get("/jobs/{job_id}/stems/{name}")
def stem_file(job_id: str, name: str, request: Request):
    jm = _jm(request)
    try:
        p = jm.stem_path(job_id, name)
        job = jm.get(job_id)
    except JobError as e:
        raise _err(e) from e
    if not p.is_file():
        raise HTTPException(404, "Stem file is missing.")
    base = job["filename"].rsplit(".", 1)[0]
    if name == "original":
        return FileResponse(p, media_type=MEDIA.get(job["format"], "application/octet-stream"), filename=job["filename"])
    return FileResponse(p, media_type="audio/wav", filename=f"{base} - {name} (AI estimate).wav")


@router.get("/jobs/{job_id}/stems/{name}/view")
def stem_view(job_id: str, name: str, request: Request) -> dict:
    try:
        return _jm(request).view(job_id, name)
    except JobError as e:
        raise _err(e) from e
