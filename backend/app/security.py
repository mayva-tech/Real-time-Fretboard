"""Request checks for a localhost-only service.

1. Host header must name this machine (blocks DNS-rebinding attacks from web pages).
2. A browser Origin, when sent, must be on the allow-list (blocks other websites).
3. Every /api/v1 route except /health and /session needs the session token.
4. Request bodies over the upload limit are refused before they are read."""
from __future__ import annotations

import secrets

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

from .config import Settings

LOCAL_HOSTS = {"localhost", "127.0.0.1", "[::1]", "::1"}
PUBLIC_PATHS = {"/api/v1/health", "/api/v1/session"}


def _hostname(host_header: str) -> str:
    h = host_header.strip().lower()
    if h.startswith("["):
        return h.split("]")[0] + "]"
    return h.rsplit(":", 1)[0] if ":" in h else h


def _deny(status: int, msg: str) -> JSONResponse:
    return JSONResponse({"detail": msg}, status_code=status)


class SecurityMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, settings: Settings):
        super().__init__(app)
        self.s = settings

    async def dispatch(self, request: Request, call_next):
        host = _hostname(request.headers.get("host", ""))
        if host not in LOCAL_HOSTS and host not in self.s.allowed_hosts:
            return _deny(403, "Host not allowed.")
        origin = request.headers.get("origin")
        if origin is not None and origin not in self.s.allowed_origins:
            return _deny(403, "Origin not allowed. Add it with FRETBOARD_ALLOWED_ORIGINS.")
        if request.method == "OPTIONS":  # CORS preflight, answered by CORSMiddleware
            return await call_next(request)
        path = request.url.path.rstrip("/") or "/"
        if path.startswith("/api/") and path not in PUBLIC_PATHS:
            auth = request.headers.get("authorization", "")
            token = auth[7:] if auth.lower().startswith("bearer ") else ""
            if not token or not secrets.compare_digest(token, self.s.token):
                return _deny(401, "Missing or invalid session token.")
        cl = request.headers.get("content-length")
        if cl is not None:
            try:
                if int(cl) > self.s.max_upload_mb * 1024 * 1024 + 1024 * 1024:
                    return _deny(413, f"The upload is larger than the {self.s.max_upload_mb} MB limit.")
            except ValueError:
                return _deny(400, "Bad Content-Length.")
        return await call_next(request)
