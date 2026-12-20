"""REAL model integration test (needs the downloaded htdemucs_6s weights).

Skipped unless the weights are installed in FRETBOARD_DATA_DIR (or the default data
directory). Run it with:  FRETBOARD_REAL_MODEL=1 python -m pytest tests/test_real_model.py
It uses SYNTHETIC labelled stems (benchmarks/synth.py)."""
import os

import pytest

from app.config import Settings
from app.services.model_manager import ModelManager

mm = ModelManager(Settings.from_env().models_dir)
pytestmark = pytest.mark.skipif(not (os.environ.get("FRETBOARD_REAL_MODEL") and mm.installed("htdemucs_6s")),
                                reason="real model test: set FRETBOARD_REAL_MODEL=1 and download htdemucs_6s")


def test_separation_reduces_interference():
    from benchmarks.separation_bench import run
    from benchmarks.synth import SR, make_song

    model = mm.load("htdemucs_6s", "cpu")
    stems, _ = make_song(10, ("guitar", "bass", "drums", "vocals", "piano"), seed=3)
    row = run([("full_band", stems, SR)], "fast", "cpu", model)[0]
    assert row["si_sdr_stem_db"] > row["si_sdr_mix_db"]
    for k, v in row["leakage_in_guitar_stem_db"].items():
        assert v < row["leakage_in_mix_db"][k], k


def _real_jobs(tmp_path):
    from app.services.job_manager import JobManager

    s = Settings(data_dir=tmp_path / "data", token="t", job_ttl_hours=24)
    return JobManager(s, mm)  # real weights from the user's data dir, jobs in a temp dir


def _wait(jm, jid, cond, timeout):
    import time

    t0 = time.perf_counter()
    while time.perf_counter() - t0 < timeout:
        job = jm.get(jid)
        if cond(job):
            return job
        time.sleep(0.05)
    raise AssertionError(f"timed out; last state {jm.get(jid)['status']} {jm.get(jid).get('progress')}")


def test_cancel_during_real_separation_stops_promptly_and_leaves_no_files(tmp_path):
    import io
    import time

    import soundfile as sf

    from benchmarks.synth import SR, make_song

    jm = _real_jobs(tmp_path)
    try:
        stems, _ = make_song(60, ("guitar", "bass", "drums", "vocals", "piano"), seed=7)
        buf = io.BytesIO()
        sf.write(buf, sum(stems.values()).T, SR, format="WAV", subtype="PCM_16")
        buf.seek(0)
        job = jm.create(buf, "song.wav", model="htdemucs_6s", quality="balanced", device="cpu")
        _wait(jm, job["id"], lambda j: j["status"] == "separating" and (j.get("progress") or 0) > 0.05, 180)
        t0 = time.perf_counter()
        jm.cancel_or_delete(job["id"])
        _wait(jm, job["id"], lambda j: j["status"] == "cancelled", 60)
        latency = time.perf_counter() - t0
        print(f"cancel latency {latency:.2f} s")
        # Demucs checks between segments (~7.8 s of audio each): stopping must not wait for the whole song
        assert latency < 15
        left = sorted(p.name for p in (jm.root / job["id"]).iterdir())
        assert left == ["job.json"], left
    finally:
        jm.shutdown()


def test_real_job_writes_stems_in_sync_with_the_input(tmp_path):
    import io

    import numpy as np
    import soundfile as sf

    from benchmarks.separation_bench import lag_samples
    from benchmarks.synth import SR, make_song

    jm = _real_jobs(tmp_path)
    try:
        stems, _ = make_song(20, ("guitar", "drums", "vocals"), seed=8)
        mix = sum(stems.values())
        buf = io.BytesIO()
        sf.write(buf, mix.T, SR, format="WAV", subtype="FLOAT")
        buf.seek(0)
        job = jm.create(buf, "song.wav", model="htdemucs_6s", quality="fast", device="cpu")
        done = _wait(jm, job["id"], lambda j: j["status"] in ("done", "failed", "cancelled"), 300)
        assert done["status"] == "done", done.get("error")
        d = jm.root / job["id"]
        for s in done["stems"]:
            x, sr = sf.read(d / "stems" / f"{s['name']}.wav", dtype="float32", always_2d=True)
            assert (sr, x.shape[1], x.shape[0]) == (SR, 2, mix.shape[1]), s["name"]
        g, _ = sf.read(d / "stems" / "guitar.wav", dtype="float32", always_2d=True)
        assert lag_samples(g.T, stems["guitar"]) == 0
        assert np.isfinite(g).all()
        assert not list(d.glob("*.part"))
    finally:
        jm.shutdown()


def test_song_without_guitar_is_not_called_guitar():
    from benchmarks.separation_bench import run
    from benchmarks.synth import SR, make_song

    model = mm.load("htdemucs_6s", "cpu")
    stems, _ = make_song(10, ("bass", "drums", "vocals", "piano"), seed=4)
    row = run([("no_guitar", stems, SR)], "fast", "cpu", model)[0]
    assert row["guitar_presence"] != "present"
