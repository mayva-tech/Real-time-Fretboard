"""Separation benchmark: guitar-stem quality against known reference stems.

Usage (from backend/):
    python -m benchmarks.separation_bench                 # synthetic cases
    python -m benchmarks.separation_bench --dataset DIR   # real multitracks
    options: --quality fast|balanced|high --device auto|cpu|cuda --out ../bench-results

A real multitrack is a folder with guitar.wav plus any of vocals/drums/bass/piano/other.wav
(same rate and length); the mix is their sum. Needs the htdemucs_6s weights
(download them in the app or with `python -m app.cli models download htdemucs_6s`)."""
from __future__ import annotations

import argparse
import json
import platform
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf

from app.config import Settings
from app.services.device_manager import resolve
from app.services.model_manager import ModelManager
from app.services.separation_engine import separate

from .synth import SR, interference, make_song, si_sdr

CASES = {
    "guitar_only": ("guitar",),
    "guitar_bass": ("guitar", "bass"),
    "guitar_drums": ("guitar", "drums"),
    "guitar_vocals": ("guitar", "vocals"),
    "guitar_piano": ("guitar", "piano"),
    "full_band": ("guitar", "bass", "drums", "vocals", "piano"),
    "full_band_distorted": ("guitar", "bass", "drums", "vocals", "piano"),
    "no_guitar": ("bass", "drums", "vocals", "piano"),
}


def synthetic_cases(seconds: float):
    for i, (name, parts) in enumerate(CASES.items()):
        stems, _ = make_song(seconds, parts, seed=i, distorted="distorted" in name)
        yield name, stems, SR


def dataset_cases(root: Path):
    for d in sorted(p for p in root.iterdir() if p.is_dir()):
        stems = {}
        sr = None
        for f in d.glob("*.wav"):
            x, sr = sf.read(f, dtype="float32", always_2d=True)
            stems[f.stem] = x.T
        if stems:
            n = min(v.shape[1] for v in stems.values())
            yield d.name, {k: v[:, :n] for k, v in stems.items()}, sr


def peak_rss_mb() -> float | None:
    """Peak resident memory of this process so far (MB), or None where it cannot be read."""
    try:
        if sys.platform == "win32":
            import ctypes
            from ctypes import wintypes

            class PMC(ctypes.Structure):
                _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD), ("PeakWorkingSetSize", ctypes.c_size_t),
                            ("WorkingSetSize", ctypes.c_size_t), ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                            ("QuotaPagedPoolUsage", ctypes.c_size_t), ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                            ("QuotaNonPagedPoolUsage", ctypes.c_size_t), ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t)]
            k32 = ctypes.WinDLL("kernel32")
            psapi = ctypes.WinDLL("psapi")
            k32.GetCurrentProcess.restype = wintypes.HANDLE
            psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(PMC), wintypes.DWORD]
            c = PMC()
            c.cb = ctypes.sizeof(PMC)
            if not psapi.GetProcessMemoryInfo(k32.GetCurrentProcess(), ctypes.byref(c), c.cb):
                return None
            return round(c.PeakWorkingSetSize / 2**20, 1)
        import resource

        kb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return round(kb / (2**20 if sys.platform == "darwin" else 2**10), 1)  # macOS reports bytes
    except Exception:  # noqa: BLE001 - diagnostics only
        return None


def lag_samples(est: np.ndarray, ref: np.ndarray, max_lag: int = 2048) -> int:
    """Offset (samples) that best aligns the estimate with the reference (0 = in sync); mono sums, FFT cross-correlation."""
    e, r = est.mean(axis=0).astype(np.float64), ref.mean(axis=0).astype(np.float64)
    n = 1 << int(np.ceil(np.log2(e.size + r.size)))
    xc = np.fft.irfft(np.fft.rfft(e, n) * np.conj(np.fft.rfft(r, n)), n)
    lags = np.concatenate([xc[: max_lag + 1], xc[-max_lag:]])
    k = int(np.argmax(lags))
    return k if k <= max_lag else k - 2 * max_lag - 1


def lr_balance_db(x: np.ndarray) -> float:
    """Right minus left channel level (dB)."""
    e = (x.astype(np.float64) ** 2).mean(axis=1) + 1e-12
    return round(float(10 * np.log10(e[-1] / e[0])), 2)


def run(cases, quality: str, device: str, model) -> list[dict]:
    rows = []
    for name, stems, sr in cases:
        mix = sum(stems.values())
        t0 = time.perf_counter()
        res = separate(model, mix, sr, quality=quality, device=device)
        secs = time.perf_counter() - t0
        g = res.stems["guitar"]
        row = {"case": name, "seconds": round(mix.shape[1] / sr, 2), "runtime_s": round(secs, 2),
               "realtime_factor": round(secs / (mix.shape[1] / sr), 3), "guitar_presence": res.stats["guitar_presence"],
               "guitar_relative_db": res.stats["stems"]["guitar"]["relative_db"],
               "stems_shape_ok": all(v.shape == mix.shape for v in res.stems.values()),
               "reconstruction_error_db": res.stats["reconstruction_error_db"], "peak_rss_mb": peak_rss_mb()}
        others = {k: v for k, v in stems.items() if k != "guitar"}
        if "guitar" in stems:
            ref = stems["guitar"]
            row["si_sdr_mix_db"] = round(si_sdr(mix, ref), 2)  # doing nothing: the mix as the guitar estimate
            row["si_sdr_stem_db"] = round(si_sdr(g, ref), 2)
            row["improvement_db"] = round(row["si_sdr_stem_db"] - row["si_sdr_mix_db"], 2)
            row["guitar_lag_samples"] = lag_samples(g, ref)
            row["guitar_lr_db"] = {"stem": lr_balance_db(g), "reference": lr_balance_db(ref)}
        row["leakage_in_guitar_stem_db"] = interference(g, others)
        row["leakage_in_mix_db"] = interference(mix, others) if "guitar" in stems else None
        rows.append(row)
        print(json.dumps(row))
    return rows


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", type=Path)
    ap.add_argument("--quality", default="balanced")
    ap.add_argument("--device", default="auto")
    ap.add_argument("--seconds", type=float, default=12.0)
    ap.add_argument("--out", type=Path, default=Path("../bench-results"))
    ap.add_argument("--cases", help="comma-separated synthetic case names (default: all)")
    ap.add_argument("--label", default="", help="suffix for the output file name")
    a = ap.parse_args()
    s = Settings.from_env()
    mm = ModelManager(s.models_dir)
    dev = resolve(a.device)
    rss_before_model = peak_rss_mb()
    t0 = time.perf_counter()
    model = mm.load("htdemucs_6s", dev)
    load_s = round(time.perf_counter() - t0, 2)
    cases = dataset_cases(a.dataset) if a.dataset else synthetic_cases(a.seconds)
    if a.cases:
        keep = set(a.cases.split(","))
        cases = [c for c in cases if c[0] in keep]
    rows = run(cases, a.quality, dev, model)
    a.out.mkdir(parents=True, exist_ok=True)
    import torch

    meta = {"model": "htdemucs_6s", "quality": a.quality, "device": dev, "machine": platform.platform(),
            "processor": platform.processor(), "python": platform.python_version(), "torch": torch.__version__,
            "torch_threads": torch.get_num_threads(), "model_load_s": load_s, "peak_rss_mb_before_model": rss_before_model,
            "data": str(a.dataset) if a.dataset else "SYNTHETIC (benchmarks/synth.py)", "rows": rows}
    out = a.out / f"separation{'-' + a.label if a.label else ''}.json"
    out.write_text(json.dumps(meta, indent=1))
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
