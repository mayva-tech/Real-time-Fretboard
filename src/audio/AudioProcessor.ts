import { PitchDetector, type PitchAlgorithm } from './PitchDetector';
import { NoiseGate, computeRms } from './NoiseGate';
import { NoteTracker, type NoteEvent, type NoteTrackerOptions, type TrackerState } from './NoteTracker';
import { timbreFeatures } from './TimbreFeatures';
import { OnsetDetector } from './OnsetDetector';
import { HybridFusion, type FusedNote } from './HybridFusion';
import { PolyphonicDetector, type PolyNote } from './PolyphonicDetector';
import { DEFAULT_RANGE, effectiveWindow, sameRange, type InstrumentRange } from './InstrumentRange';

/** 'auto' = hybrid: fast mono tracker + polyphonic detector fused (EXPERIMENTAL) */
export type DetectionMode = 'mono' | 'poly' | 'auto' | 'midi';

export interface ProcessorConfig {
  sampleRate: number;
  bufferSize: number; // 1024 | 2048 | 4096
  algorithm: PitchAlgorithm;
  gateDb: number;
  clarityThreshold: number;
  a4: number;
  mode: DetectionMode;
  /** pitch range of the configured instrument (tuning, frets, capo, bends). Defaults to standard 6-string, 22 frets. */
  range?: InstrumentRange;
  /** tracker tuning (detection profiles). Omitted = tracker defaults. */
  tracker?: Partial<NoteTrackerOptions>;
}

/** Which kind of config change a patch is — decides whether sounding notes survive it. */
export type ConfigImpact = 'none' | 'light' | 'detector' | 'full';

/**
 * - light: gate / clarity threshold. Applied in place, sustained notes keep sounding.
 * - detector: algorithm / window size. Detector rebuilt, tracker state kept.
 * - full: reference pitch, detection mode, sample rate or instrument range. Every
 *   piece of tracking state (mono and poly) is reset and sounding notes are released.
 */
export function classifyConfigChange(prev: ProcessorConfig, next: ProcessorConfig): ConfigImpact {
  if (prev.a4 !== next.a4 || prev.mode !== next.mode || prev.sampleRate !== next.sampleRate) return 'full';
  if (!sameRange(prev.range ?? DEFAULT_RANGE, next.range ?? DEFAULT_RANGE)) return 'full';
  if (prev.algorithm !== next.algorithm || prev.bufferSize !== next.bufferSize) return 'detector';
  if (prev.gateDb !== next.gateDb || prev.clarityThreshold !== next.clarityThreshold) return 'light';
  if (JSON.stringify(prev.tracker ?? {}) !== JSON.stringify(next.tracker ?? {})) return 'light';
  return 'none';
}

export interface AnalysisFrame {
  time: number;
  rms: number;
  peak: number;
  clipping: boolean;
  gateOpen: boolean;
  rawFreq: number;
  clarity: number;
  octaveCorrected: boolean;
  tracker: TrackerState;
  events: NoteEvent[];
  procMs: number;
  poly: PolyNote[] | null;
  polyMs: number;
  /** analysis window actually used (may exceed the requested size for low tunings) */
  windowSize: number;
  /** pick-attack strength of this hop (OnsetDetector ratio, 1 = none) */
  onset: number;
  /** hybrid (auto) mode: the fused note set after this hop, else null */
  fused: FusedNote[] | null;
  /** hybrid (auto) mode: true while the polyphonic detector drives the set */
  chordMode: boolean;
}

/**
 * The full per-hop analysis pipeline. Runs inside PitchWorker in the browser,
 * and directly in unit tests with generated signals.
 */
export class AudioProcessor {
  cfg: ProcessorConfig;
  private ring: Float32Array;
  private write = 0;
  private filled = 0;
  private frame: Float32Array;
  private polyFrame: Float32Array;
  private detector: PitchDetector;
  private gate: NoiseGate;
  private tracker: NoteTracker;
  private poly: PolyphonicDetector | null = null;
  private hopCount = 0;
  private lastPoly: PolyNote[] = [];
  private clipHoldUntil = 0;
  private onsetDet = new OnsetDetector();
  private fusion = new HybridFusion();

  constructor(cfg: ProcessorConfig) {
    this.cfg = { ...cfg, range: cfg.range ?? DEFAULT_RANGE };
    this.ring = new Float32Array(analysisRingSize(this.cfg.sampleRate, this.windowSize));
    this.frame = new Float32Array(this.windowSize);
    this.polyFrame = new Float32Array(polyAnalysisWindow(this.cfg.sampleRate));
    this.detector = this.makeDetector();
    this.gate = new NoiseGate(cfg.gateDb);
    this.tracker = new NoteTracker({ ...cfg.tracker, a4: cfg.a4, clarityThreshold: cfg.clarityThreshold });
    if (cfg.mode === 'poly' || cfg.mode === 'auto') this.poly = this.makePoly();
  }

  get range(): InstrumentRange {
    return this.cfg.range ?? DEFAULT_RANGE;
  }

  /** Requested window, raised when it cannot hold enough periods of the lowest string. */
  get windowSize(): number {
    return effectiveWindow(this.cfg.bufferSize, this.range, this.cfg.sampleRate, this.cfg.algorithm);
  }

  private makeDetector(): PitchDetector {
    const r = this.range;
    return new PitchDetector({
      algorithm: this.cfg.algorithm, bufferSize: this.windowSize, sampleRate: this.cfg.sampleRate, minFreq: r.minFreq, maxFreq: r.maxFreq,
    });
  }

  private makePoly(): PolyphonicDetector {
    const r = this.range;
    return new PolyphonicDetector({
      sampleRate: this.cfg.sampleRate, windowSize: polyAnalysisWindow(this.cfg.sampleRate),
      a4: this.cfg.a4, minMidi: r.minMidi, maxMidi: r.maxMidi,
    });
  }

  /** Detector-level info for diagnostics and tests. */
  get detectorInfo(): { minFreq: number; maxFreq: number; windowSize: number; polyMinMidi: number | null; polyMaxMidi: number | null } {
    return {
      minFreq: this.detector.opts.minFreq, maxFreq: this.detector.opts.maxFreq, windowSize: this.frame.length,
      polyMinMidi: this.poly?.opts.minMidi ?? null, polyMaxMidi: this.poly?.opts.maxMidi ?? null,
    };
  }

  /**
   * Apply a config patch. Returns note-off events for any note the change released.
   * Light changes (gate, clarity) never interrupt a sustained note.
   */
  configure(patch: Partial<ProcessorConfig>): NoteEvent[] {
    const prev = this.cfg;
    const next: ProcessorConfig = { ...this.cfg, ...patch };
    if (!next.range) next.range = DEFAULT_RANGE;
    const impact = classifyConfigChange(prev, next);
    this.cfg = next;
    if (impact === 'none') return [];
    this.gate.thresholdDb = next.gateDb;
    this.tracker.setOptions({ ...next.tracker, a4: next.a4, clarityThreshold: next.clarityThreshold });
    if (impact === 'light') return [];

    const win = this.windowSize;
    if (win !== this.frame.length) this.frame = new Float32Array(win);
    this.detector = this.makeDetector();
    if (impact === 'detector') return [];

    // full: rebuild / reset everything that holds history
    const rs = analysisRingSize(next.sampleRate, win);
    if (rs !== this.ring.length) {
      this.ring = new Float32Array(rs);
      this.write = 0;
      this.filled = 0;
    }
    const pn = polyAnalysisWindow(next.sampleRate);
    if (pn !== this.polyFrame.length) this.polyFrame = new Float32Array(pn);
    this.fusion.reset();
    if (next.mode === 'poly' || next.mode === 'auto') this.poly = this.makePoly();
    else this.poly = null;
    this.lastPoly = [];
    this.hopCount = 0;
    return this.tracker.reset();
  }

  /** Push one hop of samples. `time` = audio-clock time of the last sample. */
  push(samples: Float32Array, time: number, now: () => number = defaultNow): AnalysisFrame {
    const t0 = now();
    const ring = this.ring;
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const a = s < 0 ? -s : s;
      if (a > peak) peak = a;
      ring[this.write] = s;
      this.write = (this.write + 1) % ring.length;
    }
    this.filled = Math.min(ring.length, this.filled + samples.length);
    if (peak >= 0.98) this.clipHoldUntil = time + 0.5;

    const n = this.frame.length;
    this.copyLatest(this.frame, n);
    // RMS of the most recent hop only — reacts quickly to mutes and attacks
    const rms = computeRms(samples);
    const onset = this.onsetDet.process(samples);
    const gateOpen = this.gate.process(rms, time);

    let rawFreq = 0, clarity = 0, octaveCorrected = false;
    if (gateOpen && this.filled >= n && this.cfg.mode !== 'midi') {
      const r = this.detector.detect(this.frame);
      rawFreq = r.freq;
      clarity = r.clarity;
      octaveCorrected = r.octaveCorrected;
    }
    const events = this.cfg.mode === 'midi' ? [] : this.tracker.process({ time, rms, freq: rawFreq, clarity, gateOpen, onset });
    // timbre of the attack window, as optional evidence for the string (computed only at note-ons)
    for (const ev of events) if (ev.type === 'noteOn') ev.timbre = timbreFeatures(this.frame, ev.freq, this.cfg.sampleRate);
    const procMs = now() - t0;

    let poly: PolyNote[] | null = null;
    let polyMs = 0;
    let freshPoly: PolyNote[] | null = null;
    if (this.poly) {
      this.hopCount++;
      const polyN = this.polyFrame.length;
      const every = polyHopEvery(this.cfg.sampleRate, samples.length);
      if (this.hopCount % every === 0 && this.filled >= polyN) {
        const p0 = now();
        if (gateOpen) {
          this.copyLatest(this.polyFrame, polyN);
          this.lastPoly = this.poly.detect(this.polyFrame);
        } else {
          this.lastPoly = [];
          this.poly.reset();
        }
        freshPoly = this.lastPoly;
        polyMs = now() - p0;
      }
      poly = gateOpen ? this.lastPoly : [];
    }
    const fused = this.cfg.mode === 'auto' ? this.fusion.update(events, this.tracker.current, freshPoly) : null;

    return {
      time, rms, peak, clipping: time < this.clipHoldUntil, gateOpen, rawFreq, clarity, octaveCorrected,
      tracker: this.tracker.current, events, procMs, poly, polyMs, windowSize: n, onset, fused, chordMode: this.fusion.state.chordMode,
    };
  }

  private copyLatest(dst: Float32Array, n: number): void {
    const ring = this.ring;
    let start = this.write - n;
    if (start < 0) start += ring.length;
    for (let i = 0; i < n; i++) dst[i] = ring[(start + i) % ring.length];
  }

  /** Full reset: ring buffer, gate, mono tracker and polyphonic history. */
  reset(): NoteEvent[] {
    this.gate.reset();
    this.poly?.reset();
    this.lastPoly = [];
    this.hopCount = 0;
    this.clipHoldUntil = 0;
    this.onsetDet.reset();
    this.fusion.reset();
    this.ring.fill(0);
    this.write = 0;
    this.filled = 0;
    return this.tracker.reset();
  }
}

function defaultNow(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** Polyphonic analysis window: next power of two ≥ 170 ms (KI-23). */
export function polyAnalysisWindow(sampleRate: number): number {
  const min = Math.ceil(0.17 * sampleRate);
  let n = 8192;
  while (n < min) n *= 2;
  return n;
}

/** Hops between poly analyses so the cadence stays ~42.7 ms (2048 samples at 48 kHz). */
export function polyHopEvery(sampleRate: number, hopSamples: number): number {
  const targetSec = 2048 / 48000;
  return Math.max(1, Math.round((targetSec * sampleRate) / hopSamples));
}

function analysisRingSize(sampleRate: number, windowSize: number): number {
  let n = 16384;
  const need = Math.max(windowSize, polyAnalysisWindow(sampleRate));
  while (n < need) n *= 2;
  return n;
}
