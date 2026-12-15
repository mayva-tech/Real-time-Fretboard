/** Deterministic test-signal generators (no external audio files needed). */

export function rng(seed = 1): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function sine(freq: number, sr: number, n: number, amp = 0.5, phase = 0): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin(phase + (2 * Math.PI * freq * i) / sr);
  return out;
}

/**
 * Guitar-like harmonic tone. Default partial amplitudes have a *weaker*
 * fundamental than the 2nd and 3rd harmonics, as is common with a mic'd guitar.
 */
export function guitarTone(freq: number, sr: number, n: number, opts: { amp?: number; partials?: number[]; decay?: number; inharmonicity?: number; offset?: number } = {}): Float32Array {
  const partials = opts.partials ?? [0.45, 1.0, 0.8, 0.5, 0.35, 0.25, 0.15, 0.1, 0.06, 0.04];
  const amp = opts.amp ?? 0.3;
  const decay = opts.decay ?? 1.5;
  const B = opts.inharmonicity ?? 0.00008;
  const off = opts.offset ?? 0;
  const out = new Float32Array(n);
  const norm = partials.reduce((a, b) => a + b, 0);
  for (let h = 1; h <= partials.length; h++) {
    const fh = freq * h * Math.sqrt(1 + B * h * h);
    if (fh > sr / 2) break;
    const a = (partials[h - 1] / norm) * amp * 2;
    const ph = h * 0.7;
    for (let i = 0; i < n; i++) {
      const t = (i + off) / sr;
      out[i] += a * Math.exp(-t * decay * (1 + h * 0.15)) * Math.sin(ph + 2 * Math.PI * fh * t);
    }
  }
  return out;
}

/** Karplus–Strong plucked string. */
export function pluck(freq: number, sr: number, n: number, amp = 0.5, seed = 7): Float32Array {
  const out = new Float32Array(n);
  const period = sr / freq;
  const N = Math.floor(period);
  const frac = period - N;
  const buf = new Float32Array(N + 1);
  const r = rng(seed);
  for (let i = 0; i < buf.length; i++) buf[i] = (r() * 2 - 1) * amp;
  let idx = 0;
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const cur = buf[idx];
    const next = buf[(idx + 1) % buf.length];
    // fractional-delay all-pass-ish blend for tuning accuracy
    const v = 0.996 * (cur * (1 - frac * 0.5) + next * (0.5 + frac * 0.5) - (frac * 0.5) * prev) ;
    out[i] = cur;
    prev = cur;
    buf[idx] = (cur + next) * 0.5 * 0.998 + (v - v);
    idx = (idx + 1) % buf.length;
  }
  return out;
}

export function noise(n: number, amp: number, seed = 3): Float32Array {
  const r = rng(seed);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (r() * 2 - 1) * amp;
  return out;
}

export function mix(...sigs: Float32Array[]): Float32Array {
  const n = Math.max(...sigs.map((s) => s.length));
  const out = new Float32Array(n);
  for (const s of sigs) for (let i = 0; i < s.length; i++) out[i] += s[i];
  return out;
}

export function concat(...sigs: Float32Array[]): Float32Array {
  const n = sigs.reduce((a, s) => a + s.length, 0);
  const out = new Float32Array(n);
  let o = 0;
  for (const s of sigs) {
    out.set(s, o);
    o += s.length;
  }
  return out;
}

export function silence(n: number): Float32Array {
  return new Float32Array(n);
}
