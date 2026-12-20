"""The separation engine with the real Demucs code path.

`test_untrained_htdemucs_pipeline` builds the htdemucs 6-source ARCHITECTURE with
random (untrained) weights. It proves shapes, chunking, normalisation, resampling,
alignment, progress and cancellation work with the real demucs.apply code, and says
NOTHING about separation quality. Quality is measured only by test_real_model.py."""
import numpy as np
import pytest

from app.services.separation_engine import Cancelled, separate
from tests.conftest import STEMS


@pytest.fixture(scope="module")
def untrained():
    torch = pytest.importorskip("torch")
    from demucs.htdemucs import HTDemucs

    torch.manual_seed(0)
    return HTDemucs(sources=list(STEMS), channels=16, depth=4, t_layers=1, segment=4).eval()


def test_untrained_htdemucs_pipeline(untrained):
    sr = 48000
    x = (np.random.default_rng(0).standard_normal((2, int(sr * 9.3))) * 0.1).astype(np.float32)
    prog = []
    r = separate(untrained, x, sr, quality="fast", device="cpu", on_progress=prog.append)
    assert list(r.stems) == list(STEMS)
    assert all(v.shape == x.shape and v.dtype == np.float32 for v in r.stems.values())
    assert prog[-1] == 1.0 and prog == sorted(prog) and len(prog) >= 3
    assert r.params == {"quality": "fast", "shifts": 0, "overlap": 0.1, "model_samplerate": 44100}


def test_mono_and_multichannel(untrained):
    x = (np.random.default_rng(1).standard_normal((1, 44100 * 2)) * 0.1).astype(np.float32)
    r = separate(untrained, x, 44100, quality="fast", device="cpu")
    assert r.stems["guitar"].shape == (1, x.shape[1])
    with pytest.raises(ValueError, match="channel"):
        separate(untrained, np.zeros((6, 44100), np.float32), 44100, quality="fast", device="cpu")


def test_cancellation_stops_inside_apply_model(untrained):
    x = np.zeros((2, 44100 * 10), np.float32)
    calls = {"n": 0}

    def cancelled():
        calls["n"] += 1
        return calls["n"] > 1

    with pytest.raises(Cancelled):
        separate(untrained, x, 44100, quality="fast", device="cpu", is_cancelled=cancelled)


def test_alignment_with_identity_model():
    """With a model that returns its input as every stem, each stem must equal the
    original sample-for-sample after normalisation and two resampling steps."""
    pytest.importorskip("torch")
    pytest.importorskip("demucs")
    import torch

    class Identity:
        sources = list(STEMS)
        samplerate = 44100
        segment = 4

    def apply_identity(model, mix, **k):
        return mix[:, None].repeat(1, len(STEMS), 1, 1) / len(STEMS)

    sr = 48000
    t = np.arange(sr * 3) / sr
    x = np.stack([np.sin(2 * np.pi * 330 * t), 0.5 * np.sin(2 * np.pi * 440 * t)]).astype(np.float32) * 0.5
    x[:, sr: sr + 10] = 0.9  # a click to check timing
    r = separate(Identity(), x, sr, quality="balanced", device="cpu", apply_fn=apply_identity)
    total = sum(r.stems.values())
    assert total.shape == x.shape
    lag = np.argmax(np.correlate(total[0, sr - 200: sr + 200], x[0, sr - 200: sr + 200], "full")) - 399
    assert lag == 0
    err = (total - x)[:, 500:-500]
    away = np.r_[0: sr - 1000, sr + 1000: err.shape[1]]  # resampling rings around the click
    assert np.max(np.abs(err[:, away])) < 2e-3
    assert r.stats["reconstruction_error_db"] < -30
    del torch
