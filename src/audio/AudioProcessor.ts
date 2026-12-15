import { PitchDetector, type PitchAlgorithm } from './PitchDetector';
import { NoiseGate, computeRms } from './NoiseGate';
import { NoteTracker, type NoteEvent, type TrackerState } from './NoteTracker';
import { PolyphonicDetector, type PolyNote } from './PolyphonicDetector';

export type DetectionMode = 'mono' | 'poly' | 'midi';

export interface ProcessorConfig {
  sampleRate: number;
  bufferSize: number; // 1024 | 2048 | 4096
  algorithm: PitchAlgorithm;
  gateDb: number;
  clarityThreshold: number;
  a4: number;
  mode: DetectionMode;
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

  constructor(cfg: ProcessorConfig) {
    this.cfg = cfg;
    this.ring = new Float32Array(16384);
    this.frame = new Float32Array(cfg.bufferSize);
    this.polyFrame = new Float32Array(8192);
    this.detector = this.makeDetector();
    this.gate = new NoiseGate(cfg.gateDb);
    this.tracker = new NoteTracker({ a4: cfg.a4, clarityThreshold: cfg.clarityThreshold });
    if (cfg.mode === 'poly') this.poly = new PolyphonicDetector({ sampleRate: cfg.sampleRate, a4: cfg.a4 });
  }

  private makeDetector(): PitchDetector {
    return new PitchDetector({ algorithm: this.cfg.algorithm, bufferSize: this.cfg.bufferSize, sampleRate: this.cfg.sampleRate });
  }

  configure(patch: Partial<ProcessorConfig>): NoteEvent[] {
    const prev = this.cfg;
    this.cfg = { ...this.cfg, ...patch };
    if (patch.bufferSize !== undefined && patch.bufferSize !== prev.bufferSize) this.frame = new Float32Array(this.cfg.bufferSize);
    if (this.cfg.algorithm !== prev.algorithm || this.cfg.bufferSize !== prev.bufferSize || this.cfg.sampleRate !== prev.sampleRate) {
      this.detector = this.makeDetector();
    }
    this.gate.thresholdDb = this.cfg.gateDb;
    this.tracker.opts.a4 = this.cfg.a4;
    this.tracker.opts.clarityThreshold = this.cfg.clarityThreshold;
    if (this.cfg.mode === 'poly' && !this.poly) this.poly = new PolyphonicDetector({ sampleRate: this.cfg.sampleRate, a4: this.cfg.a4 });
    if (this.cfg.mode !== 'poly') this.poly = null;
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

    const n = this.cfg.bufferSize;
    this.copyLatest(this.frame, n);
    // RMS of the most recent hop only — reacts quickly to mutes and attacks
    const rms = computeRms(samples);
    const gateOpen = this.gate.process(rms, time);

    let rawFreq = 0, clarity = 0, octaveCorrected = false;
    if (gateOpen && this.filled >= n && this.cfg.mode !== 'midi') {
      const r = this.detector.detect(this.frame);
      rawFreq = r.freq;
      clarity = r.clarity;
      octaveCorrected = r.octaveCorrected;
    }
    const events = this.cfg.mode === 'midi' ? [] : this.tracker.process({ time, rms, freq: rawFreq, clarity, gateOpen });
    const procMs = now() - t0;

    let poly: PolyNote[] | null = null;
    let polyMs = 0;
    if (this.poly) {
      this.hopCount++;
      const every = Math.max(1, Math.round(2048 / samples.length));
      if (this.hopCount % every === 0 && this.filled >= 8192) {
        const p0 = now();
        if (gateOpen) {
          this.copyLatest(this.polyFrame, 8192);
          this.lastPoly = this.poly.detect(this.polyFrame);
        } else {
          this.lastPoly = [];
          this.poly.reset();
        }
        polyMs = now() - p0;
      }
      poly = gateOpen ? this.lastPoly : [];
    }

    return {
      time, rms, peak, clipping: time < this.clipHoldUntil, gateOpen, rawFreq, clarity, octaveCorrected,
      tracker: this.tracker.current, events, procMs, poly, polyMs,
    };
  }

  private copyLatest(dst: Float32Array, n: number): void {
    const ring = this.ring;
    let start = this.write - n;
    if (start < 0) start += ring.length;
    for (let i = 0; i < n; i++) dst[i] = ring[(start + i) % ring.length];
  }

  reset(): NoteEvent[] {
    this.gate.reset();
    this.poly?.reset();
    this.ring.fill(0);
    this.filled = 0;
    return this.tracker.reset();
  }
}

function defaultNow(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
