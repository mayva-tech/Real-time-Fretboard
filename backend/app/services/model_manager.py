"""Model registry, download, integrity check, local cache and deletion.

Weights are never stored in the repository. They are downloaded on request from
the publisher's own URL into the local data directory. Each registered model pins
the full SHA-256 of the published file; a prefix-only match is not enough. HTTPS
redirects that leave the publisher's host are refused. The recorded digest is
checked again on every later load, so a file that changes on disk is refused."""
from __future__ import annotations

import hashlib
import json
import shutil
import threading
import time
import urllib.request
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from pathlib import Path
from urllib.parse import urlparse

DEMUCS_ROOT = "https://dl.fbaipublicfiles.com/demucs/"


@dataclass(frozen=True)
class ModelSpec:
    id: str
    name: str
    family: str
    version: str
    url: str
    filename: str
    sha256_prefix: str
    stems: tuple[str, ...]
    has_guitar_stem: bool
    license: str
    license_url: str
    source_url: str
    samplerate: int
    notes: str
    quality_modes: tuple[str, ...] = ("fast", "balanced", "high")
    #: full SHA-256 of the published weights (hex). When set, a prefix-only match is not enough.
    sha256: str | None = None


# Only models whose weights and stems were verified against the publisher's repository.
# htdemucs (4 stems) is NOT listed: it has no guitar stem, so it cannot isolate guitar.
REGISTRY: dict[str, ModelSpec] = {
    "htdemucs_6s": ModelSpec(
        id="htdemucs_6s",
        name="Hybrid Transformer Demucs, 6 sources",
        family="demucs",
        version="demucs 4 / signature 5c90dfd2",
        url=DEMUCS_ROOT + "hybrid_transformer/5c90dfd2-34c22ccb.th",
        filename="5c90dfd2-34c22ccb.th",
        sha256_prefix="34c22ccb",
        sha256="34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd",
        stems=("drums", "bass", "other", "vocals", "guitar", "piano"),
        has_guitar_stem=True,
        license="Code MIT; weights likely CC BY-NC (non-commercial)",
        license_url="https://github.com/adefossez/demucs#license",
        source_url="https://github.com/adefossez/demucs",
        samplerate=44100,
        notes=(
            "Experimental 6-source model from the Demucs authors. They report that the piano "
            "stem has a lot of bleeding and artifacts; the guitar stem is usable but not clean. "
            "All guitars in the song end up in one guitar stem. Weights licence: the author states it is "
            "not clear and likely CC BY-NC (trained on Meta internal data): personal, non-commercial use only."
        ),
    ),
}

# Real separation parameters of demucs.apply.apply_model for each quality mode.
QUALITY: dict[str, dict] = {
    "fast": {"shifts": 0, "overlap": 0.1, "label": "Fast", "detail": "no random shifts, 10% segment overlap"},
    "balanced": {"shifts": 1, "overlap": 0.25, "label": "Balanced", "detail": "1 random shift, 25% overlap (Demucs defaults)"},
    "high": {"shifts": 4, "overlap": 0.5, "label": "High quality", "detail": "4 random shifts averaged, 50% overlap (about 4-8x slower)"},
}


class ModelError(Exception):
    pass


class RestrictedRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Refuse HTTPS redirects that leave the publisher's host (KI-17)."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        dest = urlparse(newurl)
        allowed = urlparse(DEMUCS_ROOT)
        if dest.scheme != "https" or dest.hostname != allowed.hostname:
            raise ModelError("The download redirected off the publisher's site and was refused.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _default_opener(url: str):
    return urllib.request.build_opener(RestrictedRedirectHandler()).open(url, timeout=60)


@dataclass
class DownloadState:
    model_id: str
    status: str = "idle"  # idle | downloading | done | error | cancelled
    received: int = 0
    total: int | None = None
    error: str | None = None
    cancel: threading.Event = field(default_factory=threading.Event, repr=False)


class ModelManager:
    def __init__(self, models_dir: Path, opener: Callable[[str], object] | None = None):
        self.dir = models_dir
        self.dir.mkdir(parents=True, exist_ok=True)
        self._opener = opener or _default_opener
        self._downloads: dict[str, DownloadState] = {}
        self._loaded: dict[tuple[str, str], object] = {}
        self._lock = threading.Lock()

    # ---------- registry / status ----------
    def spec(self, model_id: str) -> ModelSpec:
        if model_id not in REGISTRY:
            raise ModelError(f"Unknown model '{model_id}'.")
        return REGISTRY[model_id]

    def path(self, model_id: str) -> Path:
        return self.dir / self.spec(model_id).filename

    def _manifest_path(self) -> Path:
        return self.dir / "manifest.json"

    def _manifest(self) -> dict:
        try:
            return json.loads(self._manifest_path().read_text())
        except (OSError, ValueError):
            return {}

    def _write_manifest(self, m: dict) -> None:
        tmp = self._manifest_path().with_suffix(".tmp")
        tmp.write_text(json.dumps(m, indent=2))
        tmp.replace(self._manifest_path())

    def installed(self, model_id: str) -> bool:
        return self.path(model_id).is_file() and model_id in self._manifest()

    def status(self) -> list[dict]:
        out = []
        man = self._manifest()
        for spec in REGISTRY.values():
            d = self._downloads.get(spec.id)
            p = self.path(spec.id)
            out.append({
                **{k: v for k, v in asdict(spec).items() if k not in ("filename",)},
                "installed": self.installed(spec.id),
                "size_bytes": p.stat().st_size if p.is_file() else man.get(spec.id, {}).get("size"),
                "sha256": man.get(spec.id, {}).get("sha256"),
                "downloaded_at": man.get(spec.id, {}).get("downloaded_at"),
                "download": None if d is None else {"status": d.status, "received": d.received, "total": d.total, "error": d.error},
                "quality": {k: {"label": v["label"], "detail": v["detail"]} for k, v in QUALITY.items() if k in spec.quality_modes},
            })
        return out

    def disk_free_bytes(self) -> int:
        return shutil.disk_usage(self.dir).free

    # ---------- download ----------
    def start_download(self, model_id: str) -> DownloadState:
        self.spec(model_id)
        with self._lock:
            cur = self._downloads.get(model_id)
            if cur and cur.status == "downloading":
                return cur
            st = DownloadState(model_id, "downloading")
            self._downloads[model_id] = st
        threading.Thread(target=self._download, args=(st,), daemon=True, name=f"download-{model_id}").start()
        return st

    def download_sync(self, model_id: str) -> DownloadState:
        st = DownloadState(model_id, "downloading")
        self._downloads[model_id] = st
        self._download(st)
        return st

    def cancel_download(self, model_id: str) -> None:
        d = self._downloads.get(model_id)
        if d:
            d.cancel.set()

    def _download(self, st: DownloadState) -> None:
        spec = self.spec(st.model_id)
        final = self.path(spec.id)
        part = final.with_suffix(".part")
        sha = hashlib.sha256()
        try:
            resp = self._opener(spec.url)
            length = getattr(resp, "headers", {}).get("Content-Length") if hasattr(resp, "headers") else None
            st.total = int(length) if length else None
            if st.total and st.total * 1.2 > self.disk_free_bytes():
                raise ModelError("Not enough free disk space for this model.")
            with open(part, "wb") as f:
                while True:
                    if st.cancel.is_set():
                        st.status = "cancelled"
                        return
                    buf = resp.read(1 << 20)
                    if not buf:
                        break
                    f.write(buf)
                    sha.update(buf)
                    st.received += len(buf)
            digest = sha.hexdigest()
            if spec.sha256:
                if digest != spec.sha256:
                    raise ModelError(f"Checksum mismatch: expected SHA-256 {spec.sha256[:8]}…, got {digest[:8]}.")
            elif not digest.startswith(spec.sha256_prefix):
                raise ModelError(f"Checksum mismatch: expected a SHA-256 starting {spec.sha256_prefix}, got {digest[:8]}.")
            part.replace(final)
            man = self._manifest()
            man[spec.id] = {"sha256": digest, "size": final.stat().st_size, "url": spec.url,
                            "downloaded_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
            self._write_manifest(man)
            st.status = "done"
        except Exception as e:  # noqa: BLE001 - reported to the client
            st.status = "error"
            st.error = str(e) or e.__class__.__name__
        finally:
            if st.status != "done":
                part.unlink(missing_ok=True)

    # ---------- delete / load ----------
    def delete(self, model_id: str) -> None:
        spec = self.spec(model_id)
        with self._lock:
            for key in [k for k in self._loaded if k[0] == model_id]:
                del self._loaded[key]
        self.path(spec.id).unlink(missing_ok=True)
        man = self._manifest()
        man.pop(model_id, None)
        self._write_manifest(man)

    def verify(self, model_id: str) -> None:
        p = self.path(model_id)
        rec = self._manifest().get(model_id)
        if not p.is_file() or not rec:
            raise ModelError(f"Model '{model_id}' is not downloaded. Download it from the model manager first.")
        sha = hashlib.sha256()
        with open(p, "rb") as f:
            for buf in iter(lambda: f.read(1 << 20), b""):
                sha.update(buf)
        digest = sha.hexdigest()
        if digest != rec["sha256"]:
            raise ModelError(f"Model file '{p.name}' changed on disk since it was downloaded. Delete and download it again.")
        spec = self.spec(model_id)
        if spec.sha256 and digest != spec.sha256:
            raise ModelError(f"Model file '{p.name}' does not match the published checksum. Delete and download it again.")

    def load(self, model_id: str, device: str):
        """Load (and cache) a verified model on a device. Returns the torch module."""
        key = (model_id, device)
        with self._lock:
            if key in self._loaded:
                return self._loaded[key]
        self.verify(model_id)
        spec = self.spec(model_id)
        if spec.family != "demucs":  # pragma: no cover - only demucs is registered
            raise ModelError(f"No loader for model family {spec.family}.")
        import torch
        from demucs.states import load_model

        # Demucs checkpoints are a pickled model, not a tensor-only file. Load only after
        # verify() matched the published SHA-256 (KI-17). weights_only=True cannot load them.
        pkg = torch.load(self.path(model_id), map_location="cpu", weights_only=False)  # noqa: S614 - hash-pinned file
        model = load_model(pkg)
        model.eval()
        if tuple(model.sources) != spec.stems:
            raise ModelError(f"Model stems {model.sources} do not match the registry {spec.stems}.")
        model.to(device)
        with self._lock:
            self._loaded.clear()  # keep one model in memory at a time
            self._loaded[key] = model
        return model
