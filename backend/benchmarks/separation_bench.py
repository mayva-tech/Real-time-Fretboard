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
import time
from pathlib import Path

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
               "guitar_relative_db": res.stats["stems"]["guitar"]["relative_db"]}
        others = {k: v for k, v in stems.items() if k != "guitar"}
        if "guitar" in stems:
            ref = stems["guitar"]
            row["si_sdr_mix_db"] = round(si_sdr(mix, ref), 2)  # doing nothing: the mix as the guitar estimate
            row["si_sdr_stem_db"] = round(si_sdr(g, ref), 2)
            row["improvement_db"] = round(row["si_sdr_stem_db"] - row["si_sdr_mix_db"], 2)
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
    a = ap.parse_args()
    s = Settings.from_env()
    mm = ModelManager(s.models_dir)
    dev = resolve(a.device)
    model = mm.load("htdemucs_6s", dev)
    cases = dataset_cases(a.dataset) if a.dataset else synthetic_cases(a.seconds)
    rows = run(cases, a.quality, dev, model)
    a.out.mkdir(parents=True, exist_ok=True)
    meta = {"model": "htdemucs_6s", "quality": a.quality, "device": dev, "machine": platform.platform(),
            "data": str(a.dataset) if a.dataset else "SYNTHETIC (benchmarks/synth.py)", "rows": rows}
    (a.out / "separation.json").write_text(json.dumps(meta, indent=1))
    print(f"wrote {a.out / 'separation.json'}")


if __name__ == "__main__":
    main()
