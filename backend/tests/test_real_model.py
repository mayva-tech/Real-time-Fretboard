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


def test_song_without_guitar_is_not_called_guitar():
    from benchmarks.separation_bench import run
    from benchmarks.synth import SR, make_song

    model = mm.load("htdemucs_6s", "cpu")
    stems, _ = make_song(10, ("bass", "drums", "vocals", "piano"), seed=4)
    row = run([("no_guitar", stems, SR)], "fast", "cpu", model)[0]
    assert row["guitar_presence"] != "present"
