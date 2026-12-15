"""Shared fixtures. Tests that do not need the real Demucs weights use FAKE separators,
named as such; they check the plumbing (upload, jobs, files, security), never quality."""
from __future__ import annotations

import io
import time
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.services.job_manager import JobManager
from app.services.model_manager import ModelManager
from app.services.separation_engine import SeparationResult, stem_stats

STEMS = ("drums", "bass", "other", "vocals", "guitar", "piano")
ORIGIN = "http://localhost:5173"


def wav_bytes(x: np.ndarray, sr: int, subtype: str = "PCM_16") -> bytes:
    b = io.BytesIO()
    sf.write(b, x.T, sr, format="WAV", subtype=subtype)
    return b.getvalue()


def tone(sr: int = 44100, seconds: float = 2.0, channels: int = 2, f: float = 220.0) -> np.ndarray:
    t = np.arange(int(sr * seconds)) / sr
    x = 0.3 * np.sin(2 * np.pi * f * t).astype(np.float32)
    return np.stack([x * (1 - 0.3 * c) for c in range(channels)])


def fake_separate(model, audio, sr, *, quality, device, on_progress=None, is_cancelled=None):
    """FAKE separator: splits the mix into fixed fractions. Exercises the job plumbing only."""
    fr = [0.1, 0.2, 0.1, 0.2, 0.3, 0.1]
    for i in range(5):
        if is_cancelled and is_cancelled():
            from app.services.separation_engine import Cancelled

            raise Cancelled()
        if on_progress:
            on_progress(i / 5)
        if getattr(model, "slow", False):
            time.sleep(0.2)
    stems = {n: (audio * k).astype(np.float32) for n, k in zip(STEMS, fr)}
    return SeparationResult(stems, sr, 0.01, device, {"quality": quality, "fake": True}, stem_stats(audio, stems))


class FakeModel:
    sources = list(STEMS)
    samplerate = 44100
    slow = False


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(data_dir=tmp_path / "data", token="test-token", job_ttl_hours=24)


def install_fake_weights(mm: ModelManager, model_id: str = "htdemucs_6s") -> None:
    """Pretend the model is downloaded (file + manifest), without real weights."""
    import json

    mm.path(model_id).write_bytes(b"not real weights")
    (mm.dir / "manifest.json").write_text(json.dumps({model_id: {"sha256": "x", "size": 16}}))


@pytest.fixture
def stack(settings):
    mm = ModelManager(settings.models_dir)
    install_fake_weights(mm)
    model = FakeModel()
    jm = JobManager(settings, mm, separate_fn=fake_separate, load_fn=lambda m, d: model, start_worker=False)
    app = create_app(settings, jobs_manager=jm, model_manager=mm)
    client = TestClient(app, base_url="http://127.0.0.1:8765")
    client.headers.update({"Authorization": "Bearer test-token"})
    return client, jm, mm, model
