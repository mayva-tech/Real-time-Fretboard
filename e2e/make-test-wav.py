"""Generates the guitar-like test recording used as Chrome's fake microphone in e2e tests.

Plucked-string (Karplus-Strong) notes separated by silence:
E2 (open low E), A2 (open A), E4 (open high E), E5 (high E, 12th fret), A3.
"""
import sys, wave, struct, random

SR = 48000

def pluck(freq, seconds, amp=0.5, seed=1):
    random.seed(seed)
    period = SR / freq
    n = int(period)
    frac = period - n
    buf = [random.uniform(-1, 1) for _ in range(n)]
    m = sum(buf) / n
    buf = [b - m for b in buf]
    pk = max(abs(b) for b in buf) or 1
    buf = [b / pk * amp for b in buf]
    out = []
    idx = 0
    last = buf[-1]
    for _ in range(int(seconds * SR)):
        x = buf[idx]
        y = 0.5 * (x + last) * 0.9985
        last = x
        buf[idx] = y
        out.append(x)
        idx = (idx + 1) % n
    fade = int(0.02 * SR)
    for i in range(fade):
        out[-1 - i] *= i / fade
    return out

def silence(s):
    return [0.0] * int(s * SR)

def midi(m):
    return 440 * 2 ** ((m - 69) / 12)

seq = silence(0.6)
for i, m in enumerate([40, 45, 64, 76, 57]):
    seq += pluck(midi(m), 1.3, 0.45, seed=i + 3) + silence(0.9)

path = sys.argv[1]
with wave.open(path, 'wb') as w:
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(b''.join(struct.pack('<h', int(max(-1, min(1, v)) * 32000)) for v in seq))
print(f'wrote {path} ({len(seq) / SR:.1f} s)')
