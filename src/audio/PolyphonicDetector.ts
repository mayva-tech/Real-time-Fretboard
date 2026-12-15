import { FFT } from '../utils/FFT';
import { midiToFreq } from '../utils/FrequencyUtils';

export interface PolyNote {
  midi: number;
  /** salience relative to the strongest note in the same analysis (0..1). Not a probability. */
  salience: number;
  /** harmonic-summation strength above the noise floor, in normalised-spectrum units (comparable across frames) */
  strength: number;
  /** how many of the last (up to 3) analyses contained this note — temporal persistence */
  support: number;
}

export interface PolyOptions {
  sampleRate: number;
  windowSize?: number; // analysis window (samples)
  minMidi?: number;
  maxMidi?: number;
  maxPolyphony?: number;
  a4?: number;
  /** relative salience (vs strongest) needed to accept an additional note */
  relThreshold?: number;
  /** look for octave / 12th / two-octave doublings by spectral smoothness (Phase 4) */
  doublings?: boolean;
  /** how far above the smooth-envelope prediction a partial must be to count as a doubling */
  doublingMargin?: number;
  /** drop octave-up notes that the lower note's smooth envelope explains (Phase 4) */
  verifyOctaves?: boolean;
  verifyMargin?: number;
}

/**
 * EXPERIMENTAL multi-pitch estimator.
 *
 * Harmonic-summation salience with iterative estimation and spectral-smoothness
 * cancellation (after Klapuri, 2006). Runs locally and needs no model download,
 * but needs a long window (~170 ms at 48 kHz) to separate low guitar notes, so it
 * is noticeably slower than the monophonic path. A neural model such as Spotify
 * Basic Pitch can be plugged in behind the same `detect()` interface later.
 */
export class PolyphonicDetector {
  opts: Required<PolyOptions>;
  private fft: FFT;
  private re: Float64Array;
  private im: Float64Array;
  private mag: Float64Array;
  private win: Float64Array;
  private history: Set<number>[] = [];

  constructor(opts: PolyOptions) {
    this.opts = {
      windowSize: 8192, minMidi: 40, maxMidi: 88, maxPolyphony: 6, a4: 440, relThreshold: 0.22, doublings: false, doublingMargin: 2.0, verifyOctaves: false, verifyMargin: 1.0, ...opts,
    };
    // NOTE: the 40–88 defaults only apply when no range is given; the live pipeline always
    // passes the range of the configured instrument (see InstrumentRange.rangeFor).
    const n = this.opts.windowSize * 2; // zero padding ×2
    this.fft = new FFT(n);
    this.re = new Float64Array(n);
    this.im = new Float64Array(n);
    this.mag = new Float64Array(n / 2);
    this.win = new Float64Array(this.opts.windowSize);
    for (let i = 0; i < this.win.length; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (this.win.length - 1));
  }

  get latencySec(): number {
    return this.opts.windowSize / this.opts.sampleRate;
  }

  /** Change the searched pitch range / reference (e.g. after a tuning change). Clears temporal history. */
  setRange(minMidi: number, maxMidi: number, a4 = this.opts.a4): void {
    if (minMidi === this.opts.minMidi && maxMidi === this.opts.maxMidi && a4 === this.opts.a4) return;
    this.opts = { ...this.opts, minMidi, maxMidi, a4 };
    this.reset();
  }

  /** Raw (single-frame) estimate. `frame.length` must equal windowSize. */
  analyze(frame: Float32Array): PolyNote[] {
    const { sampleRate, minMidi, maxMidi, maxPolyphony, a4, relThreshold } = this.opts;
    const n = this.fft.size;
    this.re.fill(0);
    this.im.fill(0);
    for (let i = 0; i < frame.length; i++) this.re[i] = frame[i] * this.win[i];
    this.fft.transform(this.re, this.im);
    const half = n / 2;
    let maxMag = 0;
    for (let k = 0; k < half; k++) {
      const m = Math.hypot(this.re[k], this.im[k]);
      this.mag[k] = m;
      if (m > maxMag) maxMag = m;
    }
    if (maxMag < 1e-6) return [];
    // Normalise + mild compression
    for (let k = 0; k < half; k++) this.mag[k] = Math.sqrt(this.mag[k] / maxMag);
    const floor = noiseFloor(this.mag, half) * 2.5;
    const binHz = sampleRate / n;

    const H = 10;
    // 1) salience + harmonic peak amplitudes for every candidate pitch
    type Cand = { midi: number; f0: number; sal: number; amps: number[] };
    const cands: Cand[] = [];
    for (let m = minMidi; m <= maxMidi; m++) {
      const f0 = midiToFreq(m, a4);
      const amps: number[] = [];
      let sal = 0, present = 0;
      for (let h = 1; h <= H; h++) {
        const fh = f0 * h;
        if (fh > sampleRate / 2 - 100) { amps.push(0); continue; }
        const [a] = peakNear(this.mag, fh / binHz, Math.max(1.5, (fh * 0.012) / binHz));
        const v = a > floor ? a - floor : 0;
        amps.push(v);
        if (h <= 4 && v > 0) present++;
        sal += v * Math.pow(0.86, h - 1);
      }
      // a real guitar note shows energy in its fundamental or in at least two of its first four partials
      if (present < 2 && amps[0] === 0) continue;
      // above ~B3 a guitar note always has a clear fundamental; without one it is a harmonic coincidence
      if (f0 > 250 && amps[0] === 0) continue;
      cands.push({ midi: m, f0, sal, amps });
    }
    cands.sort((a, b) => b.sal - a.sal);
    if (!cands.length) return [];

    // 2) greedy selection: a candidate must explain energy that accepted notes do not already explain
    const found: PolyNote[] = [];
    const firstSal = cands[0].sal;
    const explained = (f: number) => found.some((n) => {
      const f0 = midiToFreq(n.midi, a4);
      const h = Math.round(f / f0);
      return h >= 1 && h <= 16 && Math.abs(1200 * Math.log2(f / (h * f0))) < 45;
    });
    for (const c of cands) {
      if (found.length >= maxPolyphony) break;
      if (c.sal < firstSal * relThreshold) break;
      if (found.some((n) => Math.abs(n.midi - c.midi) <= 1)) continue; // semitone neighbours are leakage
      let own = 0, total = 0;
      c.amps.forEach((v, i) => {
        const w = v * Math.pow(0.86, i);
        total += w;
        if (!explained(c.f0 * (i + 1))) own += w;
      });
      const ownFund = c.amps[0] > 0 && !explained(c.f0);
      if (total <= 0) continue;
      // an unexplained, clearly visible fundamental is strong evidence on its own (e.g. E2 under E3+B2)
      const strongFund = ownFund && c.amps[0] >= 0.2;
      if (!strongFund) {
        if (own / total < 0.35 || (!ownFund && own / total < 0.6)) continue;
        if (own < firstSal * relThreshold * 0.6) continue;
      }
      found.push({ midi: c.midi, salience: c.sal, strength: c.sal, support: 1 });
    }
    if (this.opts.verifyOctaves) this.verifyOctaves(cands, found);
    if (this.opts.doublings) this.addDoublings(cands, found, firstSal);
    const top = found.length ? Math.max(...found.map((f) => f.salience)) : 1;
    return found.map((f) => ({ ...f, salience: f.salience / top })).sort((a, b) => a.midi - b.midi);
  }

  /**
   * Remove accepted notes at +12 / +19 / +24 above another accepted note when the lower
   * note's own smooth harmonic envelope already accounts for them (octave-up errors that
   * the salience order let in first).
   */
  private verifyOctaves(cands: { midi: number; sal: number; amps: number[] }[], found: PolyNote[]): void {
    const byMidi = new Map(cands.map((c) => [c.midi, c]));
    for (let i = found.length - 1; i >= 0; i--) {
      const c = byMidi.get(found[i].midi);
      if (!c) continue;
      const lower = found.filter((n) => DOUBLING_RATIO[c.midi - n.midi]).sort((a, b) => a.midi - b.midi)[0];
      if (!lower) continue;
      const L = byMidi.get(lower.midi);
      if (!L) continue;
      const { fundRes } = doublingResidual(c, L, DOUBLING_RATIO[c.midi - lower.midi], this.opts.verifyMargin);
      if (fundRes < c.amps[0] * 0.25) found.splice(i, 1);
    }
  }

  /**
   * Octave / 12th / two-octave doublings (Phase 4). Every partial of an upper note at
   * +12, +19 or +24 semitones lies on a partial of the lower note, so the greedy pass
   * calls it "explained". A plucked string's harmonic amplitudes vary smoothly, so the
   * lower note alone predicts roughly the mean of its neighbouring harmonics at those
   * frequencies (spectral smoothness, after Klapuri 2003). Energy well above that
   * prediction, starting at the upper note's own fundamental, is credited to a doubling.
   */
  private addDoublings(cands: { midi: number; sal: number; amps: number[] }[], found: PolyNote[], firstSal: number): void {
    const byMidi = new Map(cands.map((c) => [c.midi, c]));
    const ratio: Record<number, number> = { 12: 2, 19: 3, 24: 4 };
    const added: PolyNote[] = [];
    for (const c of cands) {
      if (found.length + added.length >= this.opts.maxPolyphony) break;
      if (found.some((n) => n.midi === c.midi) || added.some((n) => n.midi === c.midi)) continue;
      const lower = found.filter((n) => ratio[c.midi - n.midi]).sort((a, b) => a.midi - b.midi)[0];
      if (!lower || found.some((n) => Math.abs(n.midi - c.midi) === 1)) continue;
      const L = byMidi.get(lower.midi);
      if (!L) continue;
      const r = ratio[c.midi - lower.midi];
      // predicted amplitude of the lower note at its harmonic j (1-based): mean of the two neighbours
      const smooth = (j: number) => {
        const a = L.amps[j - 2] ?? 0, b = L.amps[j] ?? 0;
        return j < L.amps.length ? (a + b) / 2 : a;
      };
      let own = 0, total = 0;
      for (let h = 1; h * r <= L.amps.length; h++) {
        const obs = c.amps[h - 1];
        const res = Math.max(0, obs - smooth(h * r) * this.opts.doublingMargin);
        const w = Math.pow(0.86, h - 1);
        own += res * w;
        total += obs * w;
      }
      const fundRes = c.amps[0] - smooth(r) * this.opts.doublingMargin;
      if (total <= 0 || fundRes <= 0) continue;
      if (fundRes < c.amps[0] * 0.35 || own < firstSal * this.opts.relThreshold * 0.5) continue;
      added.push({ midi: c.midi, salience: own, strength: own, support: 1 });
    }
    found.push(...added);
  }

  /** Temporally stabilised estimate: a note must appear in 2 of the last 3 analyses. */
  detect(frame: Float32Array): PolyNote[] {
    const raw = this.analyze(frame);
    this.history.push(new Set(raw.map((r) => r.midi)));
    if (this.history.length > 3) this.history.shift();
    const out: PolyNote[] = [];
    for (const r of raw) {
      const support = this.history.filter((h) => h.has(r.midi)).length;
      if (support >= Math.min(2, this.history.length)) out.push({ ...r, support });
    }
    return out;
  }

  reset(): void {
    this.history = [];
  }
}

const DOUBLING_RATIO: Record<number, number> = { 12: 2, 19: 3, 24: 4 };

/** Energy of candidate `c` beyond what the lower note `L` predicts at the shared partials (spectral smoothness). */
function doublingResidual(c: { amps: number[] }, L: { amps: number[] }, r: number, margin: number): { own: number; total: number; fundRes: number } {
  const smooth = (j: number) => {
    const a = L.amps[j - 2] ?? 0, b = L.amps[j] ?? 0;
    return j < L.amps.length ? (a + b) / 2 : a;
  };
  let own = 0, total = 0;
  for (let h = 1; h * r <= L.amps.length; h++) {
    const obs = c.amps[h - 1];
    const w = Math.pow(0.86, h - 1);
    own += Math.max(0, obs - smooth(h * r) * margin) * w;
    total += obs * w;
  }
  return { own, total, fundRes: c.amps[0] - smooth(r) * margin };
}

function peakNear(mag: Float64Array, bin: number, radius: number): [number, number] {
  const lo = Math.max(0, Math.floor(bin - radius));
  const hi = Math.min(mag.length - 1, Math.ceil(bin + radius));
  let best = 0, bi = Math.round(bin);
  for (let k = lo; k <= hi; k++) {
    if (mag[k] > best) {
      best = mag[k];
      bi = k;
    }
  }
  // only accept a true spectral peak, not the skirt of a neighbouring partial
  if (bi > 0 && bi < mag.length - 1 && (mag[bi - 1] > best || mag[bi + 1] > best)) return [0, bi];
  return [best, bi];
}

function noiseFloor(mag: Float64Array, n: number): number {
  // median of the 40 Hz–5 kHz region, sampled
  const vals: number[] = [];
  const step = Math.max(1, Math.floor(n / 2048));
  for (let k = 8; k < n / 4; k += step) vals.push(mag[k]);
  vals.sort((a, b) => a - b);
  return vals[vals.length >> 1] || 0;
}
