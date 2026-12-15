/**
 * String-timbre features (Phase 3, §16 — EXPERIMENTAL).
 *
 * The same pitch played on a thicker string higher up the neck usually sounds
 * darker: its upper harmonics are weaker relative to the fundamental. These
 * features describe the harmonic balance of a note's attack window. They are
 * only *supporting* evidence for the position estimate: pickup choice, picking
 * position and tone settings change them as much as the string does.
 *
 * Feature vector (all relative, so loudness does not matter):
 *   0: log(a2 / a1)   1: log(a3 / a1)   2: log(a4 / a1)
 *   3: harmonic centroid Σk·a_k / Σa_k (harmonics 1–8)
 *   4: log(odd / even) energy of harmonics 2–8
 */
export const TIMBRE_FEATURES = 5;
const HARMONICS = 8;
const EPS = 1e-9;

/** Amplitude of frequency `f` in `x` (Hann-windowed Goertzel). */
function goertzel(x: Float32Array, f: number, sampleRate: number, win: Float32Array): number {
  const w = (2 * Math.PI * f) / sampleRate;
  const c = 2 * Math.cos(w);
  let s1 = 0, s2 = 0;
  for (let i = 0; i < x.length; i++) {
    const s0 = x[i] * win[i] + c * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2)) / x.length;
}

const windows = new Map<number, Float32Array>();
function hann(n: number): Float32Array {
  let w = windows.get(n);
  if (!w) {
    w = new Float32Array(n);
    for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    windows.set(n, w);
  }
  return w;
}

/** Timbre features of one analysis frame with fundamental `f0`, or null if the note is too weak or harmonics exceed Nyquist. */
export function timbreFeatures(frame: Float32Array, f0: number, sampleRate: number): number[] | null {
  if (!(f0 > 0) || f0 * 4 >= sampleRate / 2) return null;
  const win = hann(frame.length);
  const a: number[] = [];
  for (let k = 1; k <= HARMONICS; k++) a.push(k * f0 < sampleRate / 2 ? goertzel(frame, k * f0, sampleRate, win) : 0);
  if (a[0] < 1e-6) return null;
  const sum = a.reduce((x, y) => x + y, 0);
  const centroid = a.reduce((acc, v, i) => acc + (i + 1) * v, 0) / (sum + EPS);
  let odd = 0, even = 0;
  for (let k = 2; k <= HARMONICS; k++) {
    if (k % 2) odd += a[k - 1] ** 2;
    else even += a[k - 1] ** 2;
  }
  return [Math.log((a[1] + EPS) / a[0]), Math.log((a[2] + EPS) / a[0]), Math.log((a[3] + EPS) / a[0]), centroid, Math.log((odd + EPS) / (even + EPS))];
}
