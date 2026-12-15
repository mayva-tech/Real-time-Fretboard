"""Fretboard Live local AI backend (optional).

Run:  python -m app            (binds 127.0.0.1:8765 by default)
The browser app works without it; with it, the AI Song Studio can separate songs."""
from __future__ import annotations

import asyncio
import contextlib

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .api import health, jobs, models
from .config import API_VERSION, APP_VERSION, Settings
from .security import SecurityMiddleware
from .services.job_manager import JobManager
from .services.model_manager import ModelManager


def create_app(settings: Settings | None = None, *, jobs_manager: JobManager | None = None,
               model_manager: ModelManager | None = None) -> FastAPI:
    s = settings or Settings.from_env()
    s.data_dir.mkdir(parents=True, exist_ok=True)
    mm = model_manager or ModelManager(s.models_dir)
    jm = jobs_manager or JobManager(s, mm)

    @contextlib.asynccontextmanager
    async def lifespan(app: FastAPI):
        async def janitor():
            while True:
                await asyncio.sleep(600)
                jm.cleanup()

        task = asyncio.create_task(janitor())
        yield
        task.cancel()
        jm.shutdown()

    app = FastAPI(title="Fretboard Live AI backend", version=APP_VERSION, lifespan=lifespan,
                  docs_url=f"/api/{API_VERSION}/docs", openapi_url=f"/api/{API_VERSION}/openapi.json", redoc_url=None)
    app.state.settings = s
    app.state.models = mm
    app.state.jobs = jm
    # order: the last added middleware runs first -> CORS headers are added even to denials
    app.add_middleware(SecurityMiddleware, settings=s)
    app.add_middleware(CORSMiddleware, allow_origins=list(s.allowed_origins), allow_credentials=False,
                       allow_methods=["GET", "POST", "DELETE"], allow_headers=["Authorization", "Content-Type"])
    prefix = f"/api/{API_VERSION}"
    app.include_router(health.router, prefix=prefix, tags=["health"])
    app.include_router(models.router, prefix=prefix, tags=["models"])
    app.include_router(jobs.router, prefix=prefix, tags=["jobs"])
    return app
