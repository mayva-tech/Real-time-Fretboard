"""AI source separation with Demucs.

The engine takes the decoded song [channels, frames] at its own sample rate and
returns one array per stem with the SAME sample rate, channel count and number of
frames as the input, so every stem lines up sample-for-sample with the original."""
from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Protocol

import numpy as np

from .audio_processor import fit_length, resample
from .model_manager import QUALITY


class Cancelled(Exception):
    """Raised from the progress callback to abort a running separation."""


class Separator(Protocol):
    sources: list[str]
    samplerate: int
    audio_channels: int


@dataclass
class SeparationResult:
    stems: dict[str, np.ndarray]
    samplerate: int
    seconds: float
    device: str
    params: dict
    stats: dict = field(default_factory=dict)


def _apply(model, mix, *, device: str, shifts: int, overlap: float, callback):
    """Indirection so tests can substitute the model call."""
    from demucs.apply import apply_model

    return apply_model(model, mix, shifts=shifts, split=True, overlap=overlap, progress=False,
                       device=device, num_workers=0, callback=callback,
                       callback_arg={"audio_length": int(mix.shape[-1])})


def separate(model, audio: np.ndarray, sr: int, *, quality: str, device: str,
             on_progress: Callable[[float], None] | None = None,
             is_cancelled: Callable[[], bool] | None = None,
             apply_fn=None, seed: int = 0) -> SeparationResult:
    import torch

    if quality not in QUALITY:
        raise ValueError(f"Unknown quality '{quality}'.")
    q = QUALITY[quality]
    channels, frames = audio.shape
    if channels > 2:
        raise ValueError(f"{channels}-channel audio is not supported; export a stereo or mono mix first.")
    t0 = time.perf_counter()
    msr = int(model.samplerate)
    x = resample(audio, sr, msr)
    if x.shape[0] == 1:
        x = np.repeat(x, 2, axis=0)  # the model needs stereo; duplicated mono is folded back below
    wav = torch.from_numpy(np.ascontiguousarray(x))
    # the same normalisation as the Demucs command line tool
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std()
    std = std if std > 1e-8 else torch.tensor(1.0)
    wav = (wav - mean) / std

    n_passes = max(1, q["shifts"])

    def cb(d: dict) -> None:
        if is_cancelled and is_cancelled():
            raise Cancelled()
        if on_progress and d.get("state") == "end":
            models = max(1, d.get("models", 1))
            seg = int(getattr(model, "segment", 10) * model.samplerate)
            frac = min(1.0, (d.get("segment_offset", 0) + seg) / max(1, d.get("audio_length", 1)))
            done = d.get("model_idx_in_bag", 0) * n_passes + d.get("shift_idx", 0) + frac
            on_progress(min(0.999, done / (models * n_passes)))

    torch.manual_seed(seed)  # shifts are random; fixed seed makes runs repeatable
    out = (apply_fn or _apply)(model, wav[None], device=device, shifts=q["shifts"], overlap=q["overlap"], callback=cb)
    out = (out[0] * std + mean).cpu().numpy()  # [sources, 2, frames@msr]
    stems: dict[str, np.ndarray] = {}
    for i, name in enumerate(model.sources):
        s = out[i]
        if channels == 1:
            s = s.mean(axis=0, keepdims=True)
        s = fit_length(resample(s.astype(np.float32), msr, sr), frames)
        stems[name] = s
    secs = time.perf_counter() - t0
    if on_progress:
        on_progress(1.0)
    return SeparationResult(stems, sr, secs, device, {"quality": quality, "shifts": q["shifts"], "overlap": q["overlap"], "model_samplerate": msr},
                            stem_stats(audio, stems))


def _db(e: float) -> float:
    return round(10 * np.log10(e + 1e-12), 1)


def stem_stats(mix: np.ndarray, stems: dict[str, np.ndarray]) -> dict:
    """Level of each stem relative to the mix, and how well the stems add back up to it.

    These are heuristics for display, NOT separation-quality measurements: purity can
    only be measured against reference stems (see benchmarks/)."""
    e_mix = float(np.mean(mix.astype(np.float64) ** 2))
    total = sum(stems.values())
    resid = float(np.mean((mix - total).astype(np.float64) ** 2))
    per = {k: {"rms_db": _db(float(np.mean(v.astype(np.float64) ** 2))),
               "relative_db": round(_db(float(np.mean(v.astype(np.float64) ** 2))) - _db(e_mix), 1)} for k, v in stems.items()}
    g = per.get("guitar", {}).get("relative_db")
    return {
        "mix_rms_db": _db(e_mix),
        "stems": per,
        "reconstruction_error_db": round(_db(resid) - _db(e_mix), 1),
        # heuristic threshold, see docs/SOURCE_SEPARATION.md
        "guitar_presence": None if g is None else ("absent" if g < -30 else "weak" if g < -20 else "present"),
    }
