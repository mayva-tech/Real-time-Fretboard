import { PitchDetector as Pitchy } from 'pitchy';

export type PitchAlgorithm = 'mpm' | 'yin';

export interface PitchResult {
  /** Fundamental frequency in Hz, or 0 when no pitch was found. */
  freq: number;
  /** 0..1 periodicity / clarity score. */
  clarity: number;
  /** True when octave correction changed the raw estimate. */
  octaveCorrected: boolean;
}

export interface PitchDetectorOptions {
  algorithm: PitchAlgorithm;
  bufferSize: number;
  sampleRate: number;
  minFreq?: number;
  maxFreq?: number;
  yinThreshold?: number;
}

/**
 * Monophonic pitch detection.
 *
 * - MPM (McLeod Pitch Method) via the `pitchy` library — default.
 * - YIN (de Cheveigné & Kawahara 2002) — optional alternative.
 *
 * Neither relies on the loudest FFT bin, so strong upper harmonics on a
 * guitar do not fool them. An explicit octave-error check is applied on top.
 */
export class PitchDetector {
  readonly opts: Required<PitchDetectorOptions>;
  private mpm: Pitchy<Float32Array> | null = null;
  private yinBuf: Float32Array;

  constructor(opts: PitchDetectorOptions) {
    this.opts = { minFreq: 60, maxFreq: 1500, yinThreshold: 0.15, ...opts };
    if (opts.algorithm === 'mpm') {
      this.mpm = Pitchy.forFloat32Array(opts.bufferSize);
      this.mpm.minVolumeAbsolute = 0; // gating is done upstream
      // keep pitchy's default MPM peak-picking constant (k ≈ 0.9); lower values invite octave-up errors
    }
    this.yinBuf = new Float32Array(Math.floor(opts.bufferSize / 2));
  }

  detect(frame: Float32Array): PitchResult {
    const { sampleRate, minFreq, maxFreq } = this.opts;
    let freq = 0;
    let clarity = 0;
    if (this.opts.algorithm === 'mpm' && this.mpm) {
      const [p, c] = this.mpm.findPitch(frame, sampleRate);
      freq = p;
      clarity = c;
    } else {
      [freq, clarity] = this.yin(frame);
    }
    if (!(freq > 0) || !Number.isFinite(freq)) return { freq: 0, clarity: 0, octaveCorrected: false };
    if (freq < minFreq) {
      // Several strings ringing together can have a common period far below any single
      // string (D3 + E4 + C5 ≈ 37 Hz). Rescue: the best-correlating sub-period inside the
      // instrument range, if it is clearly periodic on its own.
      const rescued = rescueSubPeriod(frame, sampleRate, freq, minFreq, maxFreq);
      if (!rescued) return { freq: 0, clarity, octaveCorrected: false };
      freq = rescued.freq;
      clarity = Math.min(clarity, rescued.clarity);
    }

    let corrected = false;
    const fixed = correctOctave(frame, sampleRate, freq, minFreq, maxFreq);
    if (fixed !== freq) {
      corrected = true;
      freq = fixed;
    }
    if (freq < minFreq || freq > maxFreq) return { freq: 0, clarity, octaveCorrected: corrected };
    return { freq, clarity, octaveCorrected: corrected };
  }

  private yin(frame: Float32Array): [number, number] {
    const { sampleRate, minFreq, maxFreq, yinThreshold } = this.opts;
    const half = this.yinBuf.length;
    const d = this.yinBuf;
    const tauMin = Math.max(2, Math.floor(sampleRate / maxFreq));
    const tauMax = Math.min(half - 1, Math.ceil(sampleRate / minFreq));
    // Difference function
    d[0] = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      let sum = 0;
      for (let i = 0; i < half; i++) {
        const diff = frame[i] - frame[i + tau];
        sum += diff * diff;
      }
      d[tau] = sum;
    }
    // Cumulative mean normalised difference
    let running = 0;
    d[0] = 1;
    for (let tau = 1; tau <= tauMax; tau++) {
      running += d[tau];
      d[tau] = running > 0 ? (d[tau] * tau) / running : 1;
    }
    // Absolute threshold
    let tauEst = -1;
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (d[tau] < yinThreshold) {
        while (tau + 1 <= tauMax && d[tau + 1] < d[tau]) tau++;
        tauEst = tau;
        break;
      }
    }
    if (tauEst < 0) {
      // fall back to global minimum, low clarity
      let best = tauMin;
      for (let tau = tauMin; tau <= tauMax; tau++) if (d[tau] < d[best]) best = tau;
      if (d[best] > 0.5) return [0, 0];
      tauEst = best;
    }
    // Parabolic interpolation
    let betterTau = tauEst;
    if (tauEst > 0 && tauEst < tauMax) {
      const s0 = d[tauEst - 1], s1 = d[tauEst], s2 = d[tauEst + 1];
      const denom = 2 * (2 * s1 - s2 - s0);
      if (denom !== 0) betterTau = tauEst + (s2 - s0) / denom;
    }
    return [sampleRate / betterTau, Math.max(0, Math.min(1, 1 - d[tauEst]))];
  }
}

/** Normalised square difference at a single (fractional) lag. 1 = perfectly periodic. */
export function nsdfAt(frame: Float32Array, lag: number): number {
  const l = Math.round(lag);
  const n = frame.length - l;
  if (l <= 0 || n <= l) return 0;
  let acf = 0, m = 0;
  for (let i = 0; i < n; i++) {
    const a = frame[i], b = frame[i + l];
    acf += a * b;
    m += a * a + b * b;
  }
  return m > 0 ? (2 * acf) / m : 0;
}

/**
 * Guards against the two classic octave errors:
 *  - reported an octave too high (missed weak fundamental): the signal is at
 *    least as periodic at 2T as at T, *and* clearly not periodic at T.
 *  - reported an octave too low: the signal is already periodic at T/2.
 */
export function correctOctave(frame: Float32Array, sampleRate: number, freq: number, minFreq: number, maxFreq: number): number {
  const T = sampleRate / freq;
  const rT = nsdfAt(frame, T);
  // Too low? (true period is T/2)
  if (freq * 2 <= maxFreq) {
    const rHalf = nsdfAt(frame, T / 2);
    if (rHalf > 0.93 && rHalf >= rT - 0.02) return freq * 2;
  }
  // Too high? (true period is 2T) — only when the 2T window still fits
  if (freq / 2 >= minFreq && 2 * T < frame.length / 2) {
    const r2T = nsdfAt(frame, 2 * T);
    if ((rT < 0.6 && r2T > 0.85) || (r2T > 0.95 && r2T > rT + 0.1)) return freq / 2;
  }
  return freq;
}

/** Best k·f (k = 2…8) inside [minFreq, maxFreq] by normalised autocorrelation, or null. */
export function rescueSubPeriod(frame: Float32Array, sampleRate: number, freq: number, minFreq: number, maxFreq: number): { freq: number; clarity: number } | null {
  let best: { freq: number; clarity: number } | null = null;
  for (let k = 2; k <= 8; k++) {
    const f = freq * k;
    if (f < minFreq) continue;
    if (f > maxFreq) break;
    const r = nsdfAt(frame, sampleRate / f);
    // prefer the lowest k that is nearly as periodic as the best (avoid octave-up picks)
    if (!best || r > best.clarity + 0.05) best = { freq: f, clarity: r };
  }
  return best && best.clarity >= 0.7 ? best : null;
}
