"""SYNTHETIC labelled multitrack mixes for separation tests.

Each instrument is generated separately, so the true stems are known exactly.
These are NOT real recordings: a model trained on real music can behave
differently on them. They exist so the pipeline can be measured reproducibly
without shipping copyrighted audio; real multitracks go through --dataset."""
from __future__ import annotations

import numpy as np

SR = 44100


def _ks(f0: float, dur: float, sr: int, rng, bright: float = 0.5, decay: float = 0.996) -> np.ndarray:
    """Karplus-Strong plucked string."""
    n = int(dur * sr)
    p = max(2, int(round(sr / f0)))
    buf = rng.uniform(-1, 1, p)
    buf = np.convolve(buf, [bright, 1 - bright], "same")
    out = np.empty(n)
    for i in range(n):
        v = buf[i % p]
        out[i] = v
        buf[i % p] = decay * 0.5 * (v + buf[(i + 1) % p])
    return out


def _place(track: np.ndarray, x: np.ndarray, t: float, sr: int) -> None:
    i = int(t * sr)
    j = min(track.shape[-1], i + x.shape[-1])
    track[..., i:j] += x[..., : j - i]


def midi_hz(m: float) -> float:
    return 440.0 * 2 ** ((m - 69) / 12)


def make_song(seconds: float = 12.0, parts=("guitar", "bass", "drums", "vocals", "piano"), seed: int = 0,
              distorted: bool = False):
    """Returns (stems: dict name -> [2, n] float32, guitar_notes: list of (start, end, midi))."""
    rng = np.random.default_rng(seed)
    n = int(seconds * SR)
    stems = {}
    notes: list[tuple[float, float, int]] = []
    beat = 0.5  # 120 BPM
    progression = [57, 53, 48, 55]  # Am F C G roots (A3 F3 C3 G3)
    if "guitar" in parts:
        g = np.zeros(n)
        scale = [57, 60, 62, 64, 67, 69, 72, 74, 76]  # A minor pentatonic, A3..E5
        t = 0.0
        while t < seconds - 0.5:
            m = int(rng.choice(scale))
            d = float(rng.choice([0.25, 0.5, 0.5, 1.0]))
            x = _ks(midi_hz(m), d + 0.3, SR, rng, decay=0.997)
            env = np.ones_like(x)
            env[int(d * SR):] = np.linspace(1, 0, x.shape[0] - int(d * SR))
            x = x * env
            if distorted:
                x = np.tanh(4 * x) * 0.6
            _place(g, x * 0.5, t, SR)
            notes.append((t, t + d, m))
            t += d
        stems["guitar"] = np.stack([g * 0.8, g * 1.0])  # panned right
    if "bass" in parts:
        b = np.zeros(n)
        for k in range(int(seconds / (beat * 2))):
            root = progression[(k // 2) % 4] - 24
            _place(b, _ks(midi_hz(root), beat * 2, SR, rng, bright=0.9, decay=0.999) * 0.6, k * beat * 2, SR)
        stems["bass"] = np.stack([b, b])
    if "drums" in parts:
        d = np.zeros(n)
        tt = np.arange(int(0.15 * SR)) / SR
        kick = np.sin(2 * np.pi * (50 + 80 * np.exp(-tt * 30)) * tt) * np.exp(-tt * 20)
        snare = rng.standard_normal(int(0.12 * SR)) * np.exp(-np.arange(int(0.12 * SR)) / SR * 30) * 0.4
        hat = rng.standard_normal(int(0.03 * SR)) * np.exp(-np.arange(int(0.03 * SR)) / SR * 150) * 0.15
        hat = np.diff(hat, prepend=0)
        for k in range(int(seconds / beat)):
            _place(d, kick if k % 2 == 0 else snare, k * beat, SR)
            _place(d, hat, k * beat + beat / 2, SR)
        stems["drums"] = np.stack([d, d])
    if "vocals" in parts:
        v = np.zeros(n)
        melody = [69, 72, 71, 67, 69, 64, 65, 67]
        for k, m in enumerate(melody * int(np.ceil(seconds / 8))):
            if k * 1.0 >= seconds:
                break
            tt = np.arange(int(0.95 * SR)) / SR
            f = midi_hz(m + 12) * (1 + 0.006 * np.sin(2 * np.pi * 5.5 * tt))
            ph = 2 * np.pi * np.cumsum(f) / SR
            x = sum((1 / h) * np.sin(h * ph) * (1.5 if 3 <= h <= 5 else 1) for h in range(1, 12))
            x *= np.minimum(1, tt * 20) * np.minimum(1, (0.95 - tt) * 20)
            _place(v, x * 0.12, k * 1.0, SR)
        stems["vocals"] = np.stack([v, v])
    if "piano" in parts:
        p = np.zeros(n)
        for k in range(int(seconds / 2)):
            root = progression[k % 4] + 12
            third = 3 if k % 4 == 0 else 4
            for m in (root, root + third, root + 7):
                tt = np.arange(int(2 * SR)) / SR
                x = sum((0.6 ** h) * np.sin(2 * np.pi * midi_hz(m) * (h + 1) * tt) for h in range(6)) * np.exp(-tt * 2)
                _place(p, x * 0.08, k * 2.0, SR)
        stems["piano"] = np.stack([p * 1.0, p * 0.7])
    return {k: v.astype(np.float32) for k, v in stems.items()}, notes


def si_sdr(est: np.ndarray, ref: np.ndarray) -> float:
    """Scale-invariant SDR (dB), channels concatenated."""
    e, r = est.reshape(-1).astype(np.float64), ref.reshape(-1).astype(np.float64)
    if np.dot(r, r) < 1e-12:
        return float("nan")
    a = np.dot(e, r) / np.dot(r, r)
    t = a * r
    return float(10 * np.log10(np.dot(t, t) / max(1e-12, np.dot(e - t, e - t))))


def interference(est: np.ndarray, refs: dict[str, np.ndarray]) -> dict[str, float]:
    """Energy of each reference source's least-squares projection inside the estimate,
    relative to the estimate's energy (dB). Lower = less leakage of that instrument."""
    e = est.reshape(-1).astype(np.float64)
    ee = max(1e-12, np.dot(e, e))
    out = {}
    for k, r in refs.items():
        rr = r.reshape(-1).astype(np.float64)
        if np.dot(rr, rr) < 1e-12:
            continue
        a = np.dot(e, rr) / np.dot(rr, rr)
        out[k] = round(float(10 * np.log10(max(1e-12, a * a * np.dot(rr, rr)) / ee)), 1)
    return out
