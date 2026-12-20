import shutil
import subprocess

import numpy as np
import pytest
import soundfile as sf

from app.services import audio_processor as ap
from tests.conftest import tone


@pytest.mark.parametrize("head,fmt", [
    (b"RIFF\0\0\0\0WAVEfmt ", "wav"), (b"fLaC" + b"\0" * 12, "flac"), (b"OggS" + b"\0" * 12, "ogg"),
    (b"FORM\0\0\0\0AIFF" + b"\0" * 4, "aiff"), (b"\0\0\0\x20ftypM4A " + b"\0" * 4, "m4a"),
    (b"ID3\x04\0\0\0\0\0\0" + b"\xff\xfb\x90\x00" + b"\0" * 4, "mp3"), (b"\xff\xf1\x50\x80" + b"\0" * 12, "aac"),
    (b"\xff\xfb\x90\x00" + b"\0" * 12, "mp3"), (b"<html><body>" + b"\0" * 4, None), (b"MZ\x90\0" + b"\0" * 12, None),
])
def test_sniff(head, fmt):
    assert ap.sniff(head) == fmt


def test_decode_wav_keeps_channels_rate_length(tmp_path):
    x = tone(sr=48000, seconds=1.0)
    p = tmp_path / "a.wav"
    sf.write(p, x.T, 48000, subtype="FLOAT")
    y, info = ap.decode(p)
    assert y.shape == x.shape and info.samplerate == 48000 and info.channels == 2
    assert np.allclose(y, x)


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg not installed")
@pytest.mark.parametrize("ext,codec", [("m4a", "aac"), ("mp3", "libmp3lame")])
def test_decode_compressed_via_ffmpeg_or_sndfile(tmp_path, ext, codec):
    src = tmp_path / "a.wav"
    sf.write(src, tone(sr=44100, seconds=1.0).T, 44100)
    out = tmp_path / f"a.{ext}"
    r = subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(src), "-c:a", codec, str(out)], capture_output=True)
    if r.returncode != 0:
        pytest.skip(f"ffmpeg cannot encode {codec} here")
    y, info = ap.decode(out)
    assert info.channels == 2 and info.samplerate == 44100
    assert abs(info.duration - 1.0) < 0.1  # encoders add priming / padding


def test_garbage_rejected(tmp_path):
    p = tmp_path / "x.wav"
    p.write_bytes(b"hello world, definitely not audio")
    with pytest.raises(ap.AudioError):
        ap.decode(p)


def test_disguised_playlist_not_followed(tmp_path):
    # an HLS playlist named .mp3 must not make ffmpeg open other files/URLs
    secret = tmp_path / "secret.wav"
    sf.write(secret, tone().T, 44100)
    p = tmp_path / "song.mp3"
    p.write_text(f"#EXTM3U\n#EXTINF:1,\n{secret}\n")
    with pytest.raises(ap.AudioError):
        ap.decode(p)


def test_resample_and_fit_length():
    x = tone(sr=48000, seconds=1.0)
    y = ap.resample(x, 48000, 44100)
    assert y.shape == (2, 44100)
    z = ap.fit_length(ap.resample(y, 44100, 48000), 48000)
    assert z.shape == x.shape
    mid = slice(1000, -1000)
    assert np.max(np.abs(z[:, mid] - x[:, mid])) < 1e-2


def test_high_rate_multichannel_rejected_before_read(tmp_path, monkeypatch):
    p = tmp_path / "wide.flac"
    p.write_bytes(b"fLaC" + b"\0" * 64)

    class Info:
        samplerate = 384_000
        channels = 8
        duration = 1.0

    monkeypatch.setattr(ap.sf, "info", lambda path: Info())
    monkeypatch.setattr(ap.sf, "read", lambda *a, **k: (_ for _ in ()).throw(AssertionError("sf.read must not run")))
    with pytest.raises(ap.AudioError, match="(channels|Sample rate)"):
        ap.decode(p)


def test_ffmpeg_stdout_capped(tmp_path, monkeypatch):
    p = tmp_path / "song.m4a"
    p.write_bytes(b"\0\0\0\x20ftypM4A " + b"\0" * 8)

    class Endless:
        def __init__(self):
            self.stdout = self
            self.stderr = __import__("io").BytesIO(b"")
        def read(self, n):
            return b"x" * n
        def kill(self):
            pass
        def wait(self, timeout=None):
            return 0
        def poll(self):
            return 0

    monkeypatch.setattr(ap, "ffmpeg_path", lambda: "ffmpeg")
    monkeypatch.setattr(ap.subprocess, "Popen", lambda *a, **k: Endless())
    with pytest.raises(ap.AudioError, match="size limit"):
        ap.decode(p, max_duration_s=0.05)


def test_write_wav_switches_to_float_when_clipping(tmp_path):
    x = tone() * 5
    w = ap.write_wav(tmp_path / "a.wav", x, 44100)
    assert w["subtype"] == "FLOAT"
    y, _ = sf.read(tmp_path / "a.wav", always_2d=True)
    assert np.max(np.abs(y)) > 1.0
    assert ap.write_wav(tmp_path / "b.wav", tone(), 44100)["subtype"] == "PCM_16"
