import { freqToMidi, midiToFreq } from '../utils/FrequencyUtils';

export type Articulation = 'picked' | 'hammer-on' | 'pull-off' | 'slide' | 'legato';

export interface TrackerFrame {
  time: number; // seconds (audio clock)
  rms: number;
  freq: number; // 0 if none
  clarity: number;
  gateOpen: boolean;
  /**
   * Optional attack strength from a sample-accurate onset detector (ratio of the
   * high-frequency energy of the newest 128-sample block to the quietest recent one).
   * Catches re-picks the hop RMS misses (distortion, tremolo, ringing strings).
   */
  onset?: number;
}

export interface NoteOnEvent {
  type: 'noteOn';
  midi: number;
  freq: number;
  time: number;
  velocity: number; // 0..1
  confidence: number;
  articulation: Articulation;
  /** true when the articulation is a heuristic estimate from audio */
  estimated: boolean;
  /** string-timbre features of the attack window (see TimbreFeatures), added by AudioProcessor */
  timbre?: number[] | null;
}

export interface NoteOffEvent {
  type: 'noteOff';
  midi: number;
  time: number;
  duration: number;
}

export type NoteEvent = NoteOnEvent | NoteOffEvent;

export interface TrackerState {
  activeMidi: number | null;
  /** smoothed frequency of the sounding pitch (Hz) */
  freq: number;
  /** deviation of the sounding pitch from activeMidi, in cents (can exceed ±50 during bends) */
  cents: number;
  confidence: number;
  onsetTime: number;
  /** cents the sounding pitch sits above the anchored (fretted) note while bending */
  bendCents: number;
  bending: boolean;
}

export interface NoteTrackerOptions {
  a4: number;
  clarityThreshold: number;
  /** frames a new pitch must persist before it is accepted */
  stableFrames: number;
  /** seconds of silence / unclear pitch before a note is released */
  releaseSec: number;
  /** rms ratio considered a new pick attack */
  onsetRatio: number;
  /** `TrackerFrame.onset` strength counted as a pick attack (Infinity disables) */
  onsetThreshold: number;
  /**
   * Stability rescue: a frame whose clarity is up to this much below the threshold still
   * counts when the last 3 frames agree on the pitch within 25 cents (another string
   * ringing lowers clarity without moving the pitch). 0 disables.
   */
  stabilityMargin: number;
  /**
   * Largest pitch change (semitones) accepted without a pick attack, unless the pitch
   * glided through the notes in between (slide). A fretting hand cannot hammer/pull
   * further; bigger jumps without an attack are ringing strings or octave errors.
   */
  maxLegatoSemis: number;
  /** a pitch released within this time cannot start again without a new attack (s; 0 disables) */
  restartBlockSec: number;
  /** shortest time between re-picks of the same note (s) */
  minRepickSec: number;
}

const DEFAULTS: NoteTrackerOptions = {
  a4: 440,
  clarityThreshold: 0.85,
  stableFrames: 3,
  releaseSec: 0.07,
  onsetRatio: 1.9,
  onsetThreshold: 6,
  stabilityMargin: 0.12,
  maxLegatoSemis: 7,
  restartBlockSec: 1.0,
  minRepickSec: 0.06,
};

/** The V1 tracker behaviour (kept as a selectable fallback and benchmark baseline). */
export const LEGACY_TRACKER: Partial<NoteTrackerOptions> = {
  onsetThreshold: Infinity, stabilityMargin: 0, maxLegatoSemis: Infinity, restartBlockSec: 0, minRepickSec: 0.15,
};

/**
 * Converts a stream of per-frame pitch estimates into stable note on/off events.
 * Implements onset detection (RMS attack), release detection, median filtering,
 * adaptive frequency smoothing and bend/legato discrimination.
 */
export class NoteTracker {
  opts: NoteTrackerOptions;
  private state: TrackerState = NoteTracker.emptyState();
  private recent: number[] = []; // recent fractional midi values (valid frames)
  private candidate: number | null = null;
  private candidateCount = 0;
  private lastValidTime = -Infinity;
  private rmsEnv = 0;
  private onsetPending = false;
  private onsetAt = -Infinity;
  private sinceOnset = 0;
  private onsetStrong = false;
  private glideFrames = 0;
  private visited = new Set<number>();
  private peakRmsSinceOnset = 0;
  private rmsHist: number[] = [];
  private rawHist: { midi: number; clarity: number }[] = [];
  private released = new Map<number, number>(); // midi → release time

  constructor(opts: Partial<NoteTrackerOptions> = {}) {
    this.opts = { ...DEFAULTS, ...opts };
  }

  static emptyState(): TrackerState {
    return { activeMidi: null, freq: 0, cents: 0, confidence: 0, onsetTime: 0, bendCents: 0, bending: false };
  }

  get current(): TrackerState {
    return this.state;
  }

  /**
   * Lightweight parameter change (sensitivity, clarity threshold, reference pitch).
   * Does NOT interrupt a sustained note: the next frames are judged with the new values.
   */
  setOptions(patch: Partial<NoteTrackerOptions>): void {
    this.opts = { ...this.opts, ...patch };
  }

  /**
   * Full reset: releases the sounding note (returned as a noteOff) and clears every
   * piece of internal tracking state, so nothing from before the reset can leak into
   * the next note (pitch/RMS/onset history, candidates, bend and glide tracking).
   */
  reset(): NoteEvent[] {
    const out: NoteEvent[] = [];
    if (this.state.activeMidi !== null) {
      const t = Number.isFinite(this.lastValidTime) ? this.lastValidTime : this.state.onsetTime;
      out.push({ type: 'noteOff', midi: this.state.activeMidi, time: t, duration: Math.max(0, t - this.state.onsetTime) });
    }
    this.state = NoteTracker.emptyState();
    this.recent = [];
    this.candidate = null;
    this.candidateCount = 0;
    this.lastValidTime = -Infinity;
    this.rmsEnv = 0;
    this.onsetPending = false;
    this.onsetAt = -Infinity;
    this.sinceOnset = 0;
    this.onsetStrong = false;
    this.glideFrames = 0;
    this.visited = new Set();
    this.peakRmsSinceOnset = 0;
    this.rmsHist = [];
    this.rawHist = [];
    this.released = new Map();
    return out;
  }

  /** Snapshot of internal history sizes — used by tests to prove a reset is complete. */
  debugInternals(): Record<string, number | boolean | null> {
    return {
      recent: this.recent.length, candidate: this.candidate, candidateCount: this.candidateCount, lastValidTime: this.lastValidTime,
      rmsEnv: this.rmsEnv, onsetPending: this.onsetPending, onsetAt: this.onsetAt, sinceOnset: this.sinceOnset, onsetStrong: this.onsetStrong,
      glideFrames: this.glideFrames, visited: this.visited.size, peakRmsSinceOnset: this.peakRmsSinceOnset, rmsHist: this.rmsHist.length,
      activeMidi: this.state.activeMidi, bending: this.state.bending, rawHist: this.rawHist.length, released: this.released.size,
    };
  }

  process(f: TrackerFrame): NoteEvent[] {
    const events: NoteEvent[] = [];
    const o = this.opts;

    // ---- onset detection on the RMS envelope --------------------------------
    // Attack = energy jump against the envelope, or against the quietest of the last few hops
    // (catches a new pick while the previous note is still ringing).
    const recentMin = this.rmsHist.length ? Math.min(...this.rmsHist) : 0;
    const attack = f.gateOpen && (f.onset ?? 0) >= o.onsetThreshold;
    const strongOnset = attack || (f.gateOpen && f.rms > 1e-4 && this.rmsEnv > 0 && f.rms > this.rmsEnv * o.onsetRatio);
    const isOnset = strongOnset || (f.gateOpen && f.rms > 1e-4 && recentMin > 0 && f.rms > recentMin * 1.35 && f.rms - recentMin > 0.004);
    this.rmsHist.push(f.rms);
    if (this.rmsHist.length > 4) this.rmsHist.shift();
    if (isOnset && !(this.onsetPending && f.time - this.onsetAt < 0.05)) {
      this.onsetPending = true;
      this.onsetStrong = strongOnset;
      this.onsetAt = f.time;
      this.sinceOnset = 0;
      // forget the pre-attack pitch so the new note is judged on its own frames
      this.recent = [];
      this.candidate = null;
      this.candidateCount = 0;
      this.released.clear(); // a new attack may start any pitch
    } else this.sinceOnset++;
    // an attack stays pending for a short window while the new pitch stabilises
    if (this.onsetPending && f.time - this.onsetAt > 0.15) this.onsetPending = false;
    // slow-release envelope follower
    this.rmsEnv = f.rms > this.rmsEnv ? f.rms : this.rmsEnv * 0.9 + f.rms * 0.1;
    if (!f.gateOpen) this.rmsEnv = f.rms;

    // ---- validity: clarity, or a slightly less clear but stable pitch ----------
    const rawMidi = f.freq > 0 ? freqToMidi(f.freq, o.a4) : NaN;
    if (f.gateOpen && f.freq > 0) {
      this.rawHist.push({ midi: rawMidi, clarity: f.clarity });
      if (this.rawHist.length > 3) this.rawHist.shift();
    } else this.rawHist = [];
    const stable = o.stabilityMargin > 0 && this.rawHist.length === 3
      && this.rawHist.every((h) => h.clarity >= o.clarityThreshold - o.stabilityMargin && Math.abs(h.midi - rawMidi) < 0.25);
    const valid = f.gateOpen && f.freq > 0 && (f.clarity >= o.clarityThreshold || stable);

    if (!valid) {
      this.candidate = null;
      this.candidateCount = 0;
      if (this.state.activeMidi !== null && f.time - this.lastValidTime >= o.releaseSec) {
        events.push(this.release(this.lastValidTime));
      }
      if (this.state.activeMidi !== null) {
        this.state = { ...this.state, confidence: this.state.confidence * 0.8 };
      }
      return events;
    }

    this.lastValidTime = f.time;
    const exact = freqToMidi(f.freq, o.a4);
    this.recent.push(exact);
    if (this.recent.length > 5) this.recent.shift();
    const med = median(this.recent);
    const rounded = Math.round(med);
    const offGrid = Math.abs(exact - Math.round(exact)) * 100;

    if (this.candidate === rounded) this.candidateCount++;
    else {
      this.candidate = rounded;
      this.candidateCount = 1;
    }

    const active = this.state.activeMidi;
    if (active === null) {
      const relAt = this.released.get(rounded);
      const blocked = !this.onsetPending && relAt !== undefined && f.time - relAt < o.restartBlockSec;
      if (!blocked && (this.candidateCount >= o.stableFrames || (this.onsetPending && this.candidateCount >= 2))) {
        events.push(this.start(rounded, f, 'picked'));
      }
    } else {
      this.peakRmsSinceOnset = Math.max(this.peakRmsSinceOnset, f.rms);
      const devCents = (exact - active) * 100;
      if (offGrid > 22) this.glideFrames++;

      const settled = this.onsetPending && this.sinceOnset >= o.stableFrames - 1 && this.candidateCount >= o.stableFrames;
      if (settled && rounded !== active) {
        // re-picked a different note
        events.push(this.release(f.time));
        events.push(this.start(rounded, f, 'picked'));
      } else if (settled && rounded === active && this.onsetStrong && f.time - this.state.onsetTime > o.minRepickSec) {
        // re-picked the same note
        events.push(this.release(f.time));
        events.push(this.start(rounded, f, 'picked'));
      } else if (rounded !== active && this.candidateCount >= o.stableFrames + 1) {
        const semis = rounded - active;
        const continuous = this.glideFrames >= 3;
        if (continuous && semis > 0 && semis <= 3 && !this.state.bending) {
          // Smooth upward pitch change without a new attack: treat as a string bend.
          this.state = { ...this.state, bending: true };
        } else if (!this.state.bending) {
          let art: Articulation = semis > 0 ? 'hammer-on' : 'pull-off';
          const between = [...this.visited].filter((m) => (m - active) * (m - rounded) < 0).length;
          const slid = between >= Math.min(2, Math.abs(semis) - 1);
          if (Math.abs(semis) > o.maxLegatoSemis && !slid) {
            // no attack, too far for a hand: another string ringing through or an octave
            // error. The fretted note has ended; do not invent a new one.
            events.push(this.release(f.time));
            this.released.set(rounded, f.time);
            this.candidate = null;
            this.candidateCount = 0;
            return events;
          }
          if (Math.abs(semis) >= 2 && Math.abs(semis) <= 7 && between >= Math.min(2, Math.abs(semis) - 1)) art = 'slide';
          else if (Math.abs(semis) > 5) art = 'legato';
          events.push(this.release(f.time));
          events.push(this.start(rounded, f, art));
        }
      }
      if (this.state.bending && Math.abs(devCents) < 35) {
        this.state = { ...this.state, bending: false }; // released back to the fretted pitch
      }
      this.visited.add(rounded);
      if (!this.state.bending && rounded === active) this.glideFrames = 0;
    }

    // ---- adaptive smoothing of displayed frequency --------------------------
    if (this.state.activeMidi !== null) {
      const prev = this.state.freq || f.freq;
      const jump = Math.abs(1200 * Math.log2(f.freq / prev));
      const alpha = jump > 30 ? 0.7 : jump > 10 ? 0.4 : 0.2;
      const smooth = prev * Math.pow(f.freq / prev, alpha);
      const a = this.state.activeMidi;
      const cents = (freqToMidi(smooth, o.a4) - a) * 100;
      const stability = Math.min(1, this.candidateCount / 5);
      this.state = {
        ...this.state,
        freq: smooth,
        cents,
        bendCents: this.state.bending ? Math.max(0, cents) : 0,
        confidence: Math.min(1, f.clarity * (0.6 + 0.4 * stability)),
      };
    }
    return events;
  }

  private start(midi: number, f: TrackerFrame, art: Articulation): NoteOnEvent {
    this.state = {
      activeMidi: midi,
      freq: f.freq,
      cents: (freqToMidi(f.freq, this.opts.a4) - midi) * 100,
      confidence: f.clarity,
      onsetTime: f.time,
      bendCents: 0,
      bending: false,
    };
    this.onsetPending = false;
    this.glideFrames = 0;
    this.visited = new Set([midi]);
    this.peakRmsSinceOnset = f.rms;
    const velocity = Math.max(0.05, Math.min(1, (20 * Math.log10(Math.max(f.rms, 1e-6)) + 60) / 54));
    return {
      type: 'noteOn', midi, freq: f.freq || midiToFreq(midi, this.opts.a4), time: f.time, velocity,
      confidence: f.clarity, articulation: art, estimated: art !== 'picked',
    };
  }

  private release(time: number): NoteOffEvent {
    const midi = this.state.activeMidi as number;
    this.released.set(midi, time);
    if (this.released.size > 16) this.released.delete(this.released.keys().next().value as number);
    const ev: NoteOffEvent = { type: 'noteOff', midi, time, duration: Math.max(0, time - this.state.onsetTime) };
    this.state = NoteTracker.emptyState();
    this.recent = [];
    return ev;
  }
}

function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
