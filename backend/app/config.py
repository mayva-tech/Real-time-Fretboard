"""Backend settings. Everything is read from environment variables (prefix FRETBOARD_)
so the launch scripts and tests can change them without code edits."""
from __future__ import annotations

import ipaddress
import os
import secrets
from dataclasses import dataclass, field
from pathlib import Path

API_VERSION = "v1"
APP_VERSION = "3.0.0-alpha.1"

DEFAULT_ORIGINS = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
)


def _env(name: str, default: str) -> str:
    return os.environ.get(f"FRETBOARD_{name}", default)


def is_public_bind(host: str) -> bool:
    """True when the listen address is not loopback (LAN/WAN exposure)."""
    try:
        return not ipaddress.ip_address(host).is_loopback
    except ValueError:
        return host not in ("localhost",)


def is_loopback_client(host: str | None) -> bool:
    """True for this machine (and Starlette's TestClient host name)."""
    if not host:
        return False
    h = host.strip().strip("[]").lower()
    if h in ("localhost", "127.0.0.1", "::1", "testclient"):
        return True
    try:
        return ipaddress.ip_address(h).is_loopback
    except ValueError:
        return False


def _default_data_dir() -> Path:
    base = os.environ.get("XDG_DATA_HOME") or str(Path.home() / ".local" / "share")
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA", base)
    return Path(base) / "fretboard-live"


@dataclass
class Settings:
    host: str = "127.0.0.1"
    port: int = 8765
    data_dir: Path = field(default_factory=_default_data_dir)
    allowed_origins: tuple[str, ...] = DEFAULT_ORIGINS
    #: extra Host header values accepted besides localhost / 127.0.0.1 / [::1]
    allowed_hosts: tuple[str, ...] = ()
    #: session token; generated at start-up when not given
    token: str = field(default_factory=lambda: secrets.token_urlsafe(32))
    #: allow an allowed browser origin to fetch the token (GET /api/v1/session)
    pairing: bool = True
    max_upload_mb: int = 300
    max_duration_s: float = 20 * 60
    #: finished / failed jobs and their files are deleted after this many hours
    job_ttl_hours: float = 24
    max_queued_jobs: int = 4
    #: 'auto' | 'cpu' | 'cuda' | 'mps'
    device: str = "auto"

    def __post_init__(self) -> None:
        # pairing hands the token to whoever can send an Origin header; never on a public bind
        if is_public_bind(self.host):
            object.__setattr__(self, "pairing", False)

    @property
    def jobs_dir(self) -> Path:
        return self.data_dir / "jobs"

    @property
    def models_dir(self) -> Path:
        return self.data_dir / "models"

    @classmethod
    def from_env(cls) -> Settings:
        s = cls()
        s.host = _env("HOST", s.host)
        s.port = int(_env("PORT", str(s.port)))
        s.data_dir = Path(_env("DATA_DIR", str(s.data_dir))).expanduser()
        extra = [o.strip() for o in _env("ALLOWED_ORIGINS", "").split(",") if o.strip()]
        s.allowed_origins = tuple(dict.fromkeys([*s.allowed_origins, *extra]))
        s.allowed_hosts = tuple(h.strip().lower() for h in _env("ALLOWED_HOSTS", "").split(",") if h.strip())
        if tok := os.environ.get("FRETBOARD_TOKEN"):
            s.token = tok
        s.pairing = _env("PAIRING", "1") not in ("0", "false", "no")
        if is_public_bind(s.host):
            s.pairing = False
        s.max_upload_mb = int(_env("MAX_UPLOAD_MB", str(s.max_upload_mb)))
        s.max_duration_s = float(_env("MAX_DURATION_S", str(s.max_duration_s)))
        s.job_ttl_hours = float(_env("JOB_TTL_HOURS", str(s.job_ttl_hours)))
        s.device = _env("DEVICE", s.device)
        return s
