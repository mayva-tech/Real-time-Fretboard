"""Audio validation, decoding, resampling and writing.

Decoding keeps every channel and the full length (no mono mix-down). Files are
identified by their content (magic bytes), not by name. FFmpeg, when needed, is
run without a shell, with the demuxer forced to the sniffed format and only the
`file` protocol allowed, so playlists or concat lists inside an upload cannot make
it read other files or URLs."""
from __future__ import annotations

import io
import shutil
import subprocess
import time
from dataclasses import asdict, dataclass
from math import gcd
from pathlib import Path

import numpy as np
import soundfile as sf

# format id -> (ffmpeg demuxer, decodable by libsndfile)
FORMATS: dict[str, tuple[str, bool]] = {
    "wav": ("wav", True),
    "flac": ("flac", True),
    "ogg": ("ogg", True),
    "aiff": ("aiff", True),
    "mp3": ("mp3", True),  # libsndfile >= 1.1 reads MP3; ffmpeg is the fallback
    "m4a": ("mov", False),
    "aac": ("aac", False),
}
EXTENSIONS = {".wav": "wav", ".wave": "wav", ".flac": "flac", ".ogg": "ogg", ".oga": "ogg", ".opus": "ogg",
              ".aif": "aiff", ".aiff": "aiff", ".aifc": "aiff", ".mp3": "mp3", ".m4a": "m4a", ".mp4": "m4a", ".aac": "aac"}


class AudioError(Exception):
    pass


MAX_SAMPLERATE = 192_000
MAX_CHANNELS = 2


@dataclass
class AudioInfo:
    format: str
    samplerate: int
    channels: int
    frames: int
    duration: float
    size_bytes: int
    decoder: str

    def as_dict(self) -> dict:
        return asdict(self)


def sniff(head: bytes) -> str | None:
    """Identify an audio container from its first bytes."""
    if len(head) < 12:
        return None
    if head[:4] in (b"RIFF", b"RF64", b"BW64") and head[8:12] == b"WAVE":
        return "wav"
    if head[:4] == b"fLaC":
        return "flac"
    if head[:4] == b"OggS":
        return "ogg"
    if head[:4] == b"FORM" and head[8:12] in (b"AIFF", b"AIFC"):
        return "aiff"
    if head[4:8] == b"ftyp":
        return "m4a"
    if head[:3] == b"ID3":
        # an ID3 tag can precede MP3 or ADTS AAC; look past it
        size = (head[6] & 0x7F) << 21 | (head[7] & 0x7F) << 14 | (head[8] & 0x7F) << 7 | (head[9] & 0x7F)
        rest = head[10 + size: 10 + size + 4]
        if len(rest) >= 2 and rest[0] == 0xFF and (rest[1] & 0xF6) == 0xF0:
            return "aac"
        return "mp3"
    if head[0] == 0xFF and (head[1] & 0xF6) == 0xF0:
        return "aac"  # ADTS
    if head[0] == 0xFF and (head[1] & 0xE0) == 0xE0:
        return "mp3"  # MPEG audio frame sync
    return None


def ffmpeg_path() -> str | None:
    return shutil.which("ffmpeg")


def _reject_layout(samplerate: int, channels: int, duration: float, max_duration_s: float | None) -> None:
    if samplerate > MAX_SAMPLERATE:
        raise AudioError(f"Sample rate {samplerate} Hz is above the {MAX_SAMPLERATE} Hz limit.")
    if channels > MAX_CHANNELS:
        raise AudioError(f"This file has {channels} channels; only mono or stereo is accepted.")
    if max_duration_s and duration > max_duration_s:
        raise AudioError(f"The song is {duration / 60:.1f} min long; the limit is {max_duration_s / 60:.0f} min.")


def _decode_ffmpeg(path: Path, fmt: str, max_duration_s: float | None = None) -> tuple[np.ndarray, int]:
    exe = ffmpeg_path()
    if not exe:
        raise AudioError(f"Decoding {fmt.upper()} needs FFmpeg, which was not found. Install FFmpeg (see backend/README.md) or convert the file to WAV or FLAC.")
    demuxer = FORMATS[fmt][0]
    limit_s = float(max_duration_s) if max_duration_s else 20 * 60
    cmd = [exe, "-hide_banner", "-loglevel", "error", "-nostdin", "-protocol_whitelist", "file",
           "-f", demuxer, "-i", str(path), "-t", str(limit_s), "-vn", "-sn", "-dn",
           "-ac", "2", "-f", "wav", "-acodec", "pcm_f32le", "pipe:1"]
    # stereo float32 at 192 kHz for limit_s, plus a WAV header
    cap = int((limit_s + 1) * MAX_SAMPLERATE * MAX_CHANNELS * 4) + 1_048_576
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)  # noqa: S603 - fixed argv, no shell
    except OSError as e:
        raise AudioError("FFmpeg could not be started.") from e
    out = bytearray()
    err = b""
    rc = -1
    try:
        assert proc.stdout is not None
        deadline = time.monotonic() + 600
        while True:
            if time.monotonic() > deadline:
                raise AudioError("FFmpeg took too long to decode this file.")
            chunk = proc.stdout.read(1 << 20)
            if not chunk:
                break
            out.extend(chunk)
            if len(out) > cap:
                raise AudioError("Decoded audio is larger than the size limit.")
        err = proc.stderr.read() if proc.stderr else b""
        rc = proc.wait(timeout=30)
    except subprocess.TimeoutExpired as e:
        raise AudioError("FFmpeg took too long to decode this file.") from e
    finally:
        if proc.poll() is None:
            proc.kill()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                pass
    if rc != 0 or not out:
        msg = err.decode(errors="replace").strip().splitlines()[-1:] or ["unknown error"]
        raise AudioError(f"FFmpeg could not decode this file: {msg[0]}")
    data, sr = sf.read(io.BytesIO(bytes(out)), dtype="float32", always_2d=True)
    return data.T.copy(), sr


def decode(path: Path, max_duration_s: float | None = None) -> tuple[np.ndarray, AudioInfo]:
    """Decode to float32 [channels, frames] at the file's own sample rate."""
    with open(path, "rb") as f:
        head = f.read(4096)
    fmt = sniff(head)
    if fmt is None:
        raise AudioError("This file is not a recognised audio format (WAV, FLAC, OGG, AIFF, MP3, M4A or AAC).")
    data: np.ndarray | None = None
    decoder = ""
    if FORMATS[fmt][1]:
        try:
            info = sf.info(str(path))
            _reject_layout(int(info.samplerate), int(info.channels), float(info.duration), max_duration_s)
            d, sr = sf.read(str(path), dtype="float32", always_2d=True)
            data, decoder = d.T.copy(), "libsndfile"
        except sf.LibsndfileError:
            data = None
    if data is None:
        data, sr = _decode_ffmpeg(path, fmt, max_duration_s)
        decoder = "ffmpeg"
    if data.size == 0 or data.shape[1] == 0:
        raise AudioError("The file decoded to zero samples.")
    if not np.isfinite(data).all():
        raise AudioError("The file contains invalid (NaN/inf) samples.")
    duration = data.shape[1] / sr
    _reject_layout(int(sr), int(data.shape[0]), duration, max_duration_s)
    return data, AudioInfo(fmt, int(sr), int(data.shape[0]), int(data.shape[1]), duration, path.stat().st_size, decoder)


def resample(x: np.ndarray, sr_in: int, sr_out: int) -> np.ndarray:
    """Polyphase resampling along the last axis (keeps channels)."""
    if sr_in == sr_out:
        return x
    from scipy.signal import resample_poly

    g = gcd(sr_in, sr_out)
    return resample_poly(x, sr_out // g, sr_in // g, axis=-1).astype(np.float32)


def fit_length(x: np.ndarray, n: int) -> np.ndarray:
    """Trim or zero-pad the last axis to exactly n samples."""
    if x.shape[-1] == n:
        return x
    if x.shape[-1] > n:
        return x[..., :n]
    pad = np.zeros((*x.shape[:-1], n - x.shape[-1]), dtype=x.dtype)
    return np.concatenate([x, pad], axis=-1)


def write_wav(path: Path, x: np.ndarray, sr: int) -> dict:
    """Write [channels, frames]. 16-bit PCM unless the signal would clip, then 32-bit float
    (so separation peaks above full scale are kept rather than clipped)."""
    peak = float(np.max(np.abs(x))) if x.size else 0.0
    subtype = "FLOAT" if peak > 0.9999 else "PCM_16"
    sf.write(str(path), x.T, sr, subtype=subtype, format="WAV")
    return {"peak": round(peak, 4), "subtype": subtype}


def peaks(x: np.ndarray, columns: int = 1200) -> list[float]:
    """min/max pairs per column of the channel mean, for waveform drawing."""
    m = x.mean(axis=0) if x.ndim == 2 else x
    n = m.shape[0]
    per = max(1, n // columns)
    cols = min(columns, max(1, n // per))
    trimmed = m[: cols * per].reshape(cols, per)
    out = np.empty(cols * 2, dtype=np.float32)
    out[0::2] = trimmed.min(axis=1)
    out[1::2] = trimmed.max(axis=1)
    return [round(float(v), 4) for v in out]


def spectrogram(x: np.ndarray, sr: int, frames: int = 600, bins: int = 128, fmin: float = 40.0, fmax: float = 8000.0) -> dict:
    """Log-frequency magnitude spectrogram (dB, 0..255) of the channel mean, sampled at
    `frames` evenly spaced points, for display only."""
    m = x.mean(axis=0) if x.ndim == 2 else x
    n_fft = 4096
    win = np.hanning(n_fft).astype(np.float32)
    starts = np.linspace(0, max(0, m.shape[0] - n_fft), frames).astype(int)
    freqs = np.fft.rfftfreq(n_fft, 1 / sr)
    edges = np.geomspace(fmin, min(fmax, sr / 2 - 1), bins + 1)
    idx = np.searchsorted(freqs, edges)
    out = np.zeros((frames, bins), dtype=np.float32)
    for i, s in enumerate(starts):
        seg = m[s: s + n_fft]
        if seg.shape[0] < n_fft:
            seg = np.pad(seg, (0, n_fft - seg.shape[0]))
        mag = np.abs(np.fft.rfft(seg * win))
        for b in range(bins):
            lo, hi = idx[b], max(idx[b] + 1, idx[b + 1])
            out[i, b] = mag[lo:hi].max()
    db = 20 * np.log10(out + 1e-9)
    top = db.max() if db.size else 0
    scaled = np.clip((db - (top - 80)) / 80 * 255, 0, 255).astype(np.uint8)
    return {"frames": frames, "bins": bins, "fmin": fmin, "fmax": float(edges[-1]), "db_range": 80,
            "data": scaled.flatten().tolist()}
