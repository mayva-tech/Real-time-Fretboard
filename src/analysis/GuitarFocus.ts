import { FFT } from '../utils/FFT';

/**
 * Guitar focus for recordings of a full band, without machine-learning separation.
 * In most stereo mixes the vocal, bass, kick and snare sit in the centre and the
 * guitars are panned to a side. Pan focus finds the side position where most pitched
 * notes start (the prominent guitar) and keeps only what sits there. It cannot
 * separate a guitar that shares the centre with the vocal, or a mono recording.
 */

export type FocusChannel = 'mid' | 'side' | 'left' | 'right';

export function pickChannel(left: Float32Array, right: Float32Array | null, ch: FocusChannel): Float32Array {
  if (!right) return left;
  const out = new Float32Array(left.length);
  for (let i = 0; i < out.length; i++) {
    const l = left[i], r = right[i];
    out[i] = ch === 'left' ? l : ch === 'right' ? r : ch === 'side' ? (l - r) * 0.5 : (l + r) * 0.5;
  }
  return out;
}

/**
 * Pan focus (azimuth masking, after Avendano 2003 / Barry et al. 2004): every
 * time-frequency bin of a stereo mix has a pan position (|R|−|L|)/(|R|+|L|); parts of
 * one instrument share it. The guitar's pan is taken as the pan with the most new
 * (onset) energy in the guitar's band (150 Hz–4 kHz): plucked notes start often,
 * sustained parts and the bass do not. Bins near that pan are kept, the rest faded
 * out, and the result is resynthesised as mono.
 */
export async function panFocus(left: Float32Array, right: Float32Array, sr: number, o: { width?: number; pan?: number | null; yieldEvery?: () => Promise<void>; onProgress?: (p: number) => void } = {}): Promise<{ signal: Float32Array; pan: number; histogram: number[] }> {
  const N = sr > 32000 ? 4096 : 2048, hop = N / 4;
  const fft = new FFT(N);
  const win = new Float64Array(N).map((_, i) => Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)));
  const len = left.length, frames = Math.max(1, Math.ceil((len + N) / hop)), bins = N / 2 + 1;
  const b0 = Math.floor((150 * N) / sr), b1 = Math.ceil((4000 * N) / sr);
  const HB = 41; // pan histogram: -1 … 1 in steps of 0.05
  const hist = new Array(HB).fill(0);
  const Lr = new Float64Array(N), Li = new Float64Array(N), Rr = new Float64Array(N), Ri = new Float64Array(N);
  const spec = (x: Float32Array, s0: number, re: Float64Array, im: Float64Array) => {
    for (let i = 0; i < N; i++) { const k = s0 + i; re[i] = k >= 0 && k < len ? x[k] * win[i] : 0; im[i] = 0; }
    fft.transform(re, im);
  };
  // pass 1: pan histogram weighted by onset energy
  let prev = new Float32Array(bins);
  for (let f = 0; f < frames; f++) {
    const s0 = f * hop - N;
    spec(left, s0, Lr, Li); spec(right, s0, Rr, Ri);
    const cur = new Float32Array(bins);
    for (let b = 0; b < bins; b++) cur[b] = Math.hypot(Lr[b], Li[b]) + Math.hypot(Rr[b], Ri[b]);
    for (let b = b0; b <= b1; b++) {
      const l = Math.hypot(Lr[b], Li[b]), r = Math.hypot(Rr[b], Ri[b]);
      const rise = cur[b] - 1.5 * prev[b]; // clearly new energy in this bin
      if (rise <= 0) continue;
      // a tonal peak (a partial of a pitched note), not broadband noise from drums
      let nb = 0;
      for (let k = b - 4; k <= b + 4; k++) if (k !== b) nb += cur[k];
      if (cur[b] < 3 * (nb / 8) || cur[b] < cur[b - 1] || cur[b] < cur[b + 1]) continue;
      const p = (r - l) / (l + r + 1e-12);
      hist[Math.round((p + 1) * 20)] += rise;
    }
    prev = cur;
    if (o.yieldEvery && f % 300 === 299) { o.onProgress?.(0.4 * f / frames); await o.yieldEvery(); }
  }
  // the centre holds the vocal, bass, kick and snare in most mixes: a panned group of onsets
  // (|pan| ≥ 0.15) with at least a fifth of the centre's onset energy is taken as the guitar
  const at = (p: number) => Math.round((p + 1) * 20);
  let centre = 0;
  for (let i = at(-0.05); i <= at(0.05); i++) centre += hist[i];
  let best = -1, bestMass = 0;
  for (let c = 0; c < HB; c++) {
    if (Math.abs(c / 20 - 1) < 0.25) continue;
    let m = 0;
    for (let i = c - 2; i <= c + 2; i++) if (i >= 0 && i < HB && Math.abs(i / 20 - 1) >= 0.15) m += hist[i];
    if (m > bestMass) { bestMass = m; best = c; }
  }
  let auto = 0;
  if (best >= 0 && bestMass >= 0.2 * centre) {
    let w = 0, sp = 0;
    for (let i = best - 2; i <= best + 2; i++) if (i >= 0 && i < HB && Math.abs(i / 20 - 1) >= 0.15) { w += hist[i]; sp += hist[i] * (i / 20 - 1); }
    auto = sp / w;
  }
  const pan = o.pan ?? auto;
  const width = o.width ?? 0.1;
  // pass 2: mask and resynthesise
  const out = new Float32Array(len);
  for (let f = 0; f < frames; f++) {
    const s0 = f * hop - N;
    spec(left, s0, Lr, Li); spec(right, s0, Rr, Ri);
    for (let b = 0; b < bins; b++) {
      const l = Math.hypot(Lr[b], Li[b]), r = Math.hypot(Rr[b], Ri[b]);
      const p = (r - l) / (l + r + 1e-12);
      const d = Math.abs(p - pan);
      const g = d <= width ? 1 : d >= 2 * width ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * (d - width)) / width);
      Lr[b] = (Lr[b] + Rr[b]) * 0.5 * g; Li[b] = (Li[b] + Ri[b]) * 0.5 * g;
      if (b > 0 && b < bins - 1) { Lr[N - b] = Lr[b]; Li[N - b] = -Li[b]; }
    }
    for (let i = 0; i < N; i++) Li[i] = -Li[i];
    fft.transform(Lr, Li);
    for (let i = 0; i < N; i++) { const k = s0 + i; if (k >= 0 && k < len) out[k] += (Lr[i] / N) * win[i] * 0.5; }
    if (o.yieldEvery && f % 300 === 299) { o.onProgress?.(0.4 + 0.6 * f / frames); await o.yieldEvery(); }
  }
  const tot = hist.reduce((a, b) => a + b, 0) || 1;
  return { signal: out, pan, histogram: hist.map((v) => v / tot) };
}
