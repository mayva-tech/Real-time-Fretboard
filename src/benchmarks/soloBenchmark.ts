import { synthPluck } from '../audio/ToneGenerator';
import { midiToFreq } from '../utils/FrequencyUtils';
import type { NoteEvent } from '../audio/NoteTracker';
import { AudioProcessor, type ProcessorConfig } from '../audio/AudioProcessor';

/**
 * Fast-solo benchmark (Phase 2 §11).
 *
 * Builds deterministic synthetic performances with ground-truth labels and scores a
 * note-event stream against them. The signals are harder than isolated plucks:
 *  - same-string notes cut the previous one with a short damp (fretting hand),
 *    string changes let the previous note ring underneath (string skipping),
 *  - legato notes (hammer-on / pull-off) have no pick attack: the new pitch takes
 *    over at the level of the decaying old one,
 *  - repeated notes and tremolo re-pick the same pitch,
 *  - picking strength varies, and optional noise / distortion are added.
 *
 * Synthetic only: it ranks detector changes against each other; it does not
 * predict accuracy on a real guitar (see BENCHMARKS.md).
 */

export const SR = 48000;

export interface TruthNote {
  midi: number;
  /** string index, 0 = low E (used to decide whether the previous note keeps ringing) */
  string: number;
  onset: number; // s
  end: number; // s
  legato: boolean;
}

export type Pattern = 'chromatic' | 'pentatonic' | 'string-skip' | 'legato' | 'repeated' | 'tremolo';
export type Condition = 'clean' | 'noisy' | 'distorted';

/** [string, fret, legato?] in standard tuning */
type Step = [number, number, boolean?];
const STD = [40, 45, 50, 55, 59, 64];

const PATTERNS: Record<Pattern, Step[]> = {
  // 1-2-3-4 chromatic across strings, ascending then descending
  chromatic: [[0, 5], [0, 6], [0, 7], [0, 8], [1, 5], [1, 6], [1, 7], [1, 8], [2, 5], [2, 6], [2, 7], [2, 8], [2, 7], [2, 6], [2, 5], [1, 8]],
  // A minor pentatonic box 1 up and down
  pentatonic: [[0, 5], [0, 8], [1, 5], [1, 7], [2, 5], [2, 7], [3, 5], [3, 7], [4, 5], [4, 8], [5, 5], [5, 8], [5, 5], [4, 8], [4, 5], [3, 7]],
  // string-skipping arpeggio: previous notes ring on other strings
  'string-skip': [[1, 7], [3, 9], [5, 8], [3, 9], [1, 7], [3, 9], [5, 8], [3, 9], [1, 5], [3, 7], [5, 5], [3, 7], [1, 5], [3, 7], [5, 5], [3, 7]],
  // pick one note, hammer/pull the next ones (no pick attack)
  legato: [[2, 5], [2, 7, true], [2, 9, true], [3, 5], [3, 7, true], [3, 9, true], [3, 7, true], [3, 5, true], [2, 9], [2, 7, true], [2, 5, true], [1, 7], [1, 8, true], [1, 7, true], [1, 5, true], [0, 8]],
  // the same pitch picked repeatedly, then a move
  repeated: [[3, 7], [3, 7], [3, 7], [3, 7], [3, 9], [3, 9], [3, 9], [3, 9], [4, 8], [4, 8], [4, 8], [4, 8], [3, 9], [3, 9], [3, 7], [3, 7]],
  // tremolo on one note, then another (always fast: forced to the subdivision given)
  tremolo: [[4, 10], [4, 10], [4, 10], [4, 10], [4, 10], [4, 10], [4, 10], [4, 10], [5, 12], [5, 12], [5, 12], [5, 12], [5, 12], [5, 12], [5, 12], [5, 12]],
};

export const PATTERN_NAMES = Object.keys(PATTERNS) as Pattern[];

/** notes per beat */
export const SUBDIVISIONS: { name: string; perBeat: number }[] = [
  { name: 'quarter', perBeat: 1 },
  { name: 'eighth', perBeat: 2 },
  { name: 'eighth triplet', perBeat: 3 },
  { name: 'sixteenth', perBeat: 4 },
  { name: 'sixteenth triplet', perBeat: 6 },
];

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

export function buildPerformance(pattern: Pattern, bpm: number, perBeat: number, condition: Condition, seed = 1): { signal: Float32Array; truth: TruthNote[] } {
  const steps = PATTERNS[pattern];
  const ioi = 60 / bpm / perBeat;
  const lead = 0.1;
  const tail = 0.6;
  const total = Math.ceil((lead + ioi * steps.length + tail) * SR);
  const out = new Float32Array(total);
  const r = rng(seed * 7919 + bpm * 31 + perBeat);
  const truth: TruthNote[] = [];
  // per-string voice: the sample index where the current note on that string must be damped
  const voices: { start: number; buf: Float32Array }[] = [];
  const log: { start: number; buf: Float32Array }[] = [];
  const DAMP = Math.round(0.008 * SR);

  steps.forEach(([string, fret, legato = false], i) => {
    const midi = STD[string] + fret;
    const start = Math.round((lead + i * ioi) * SR);
    // last note rings out; others last until the next note (same string) or ring on
    const dur = i === steps.length - 1 ? 0.5 : Math.max(ioi * 3, 0.4);
    // cut whatever is sounding on this string (fretting a new note / re-picking stops the old one)
    const prev = voices[string];
    // picking: the old note is damped (8 ms). Legato: crossfaded over the same 4 ms as the new
    // note fades in, so there is no dip — a hammer-on / pull-off has no pick attack.
    const damp = legato ? Math.round(0.004 * SR) : DAMP;
    if (prev) {
      const cut = start - prev.start;
      if (cut >= 0 && cut < prev.buf.length) {
        for (let k = 0; k < damp && cut + k < prev.buf.length; k++) prev.buf[cut + k] *= 1 - k / damp;
        prev.buf.fill(0, Math.min(prev.buf.length, cut + damp));
      }
    }
    let amp = 0.25 + r() * 0.3; // picking strength varies
    if (legato && prev) {
      // no new attack: continue at roughly the level the old note had decayed to
      const at = Math.max(0, start - prev.start - 1);
      let e = 0;
      const w = Math.min(256, at);
      for (let k = at - w; k < at; k++) e = Math.max(e, Math.abs(prev.buf[k] ?? 0));
      amp = Math.max(0.03, e * 0.9);
    }
    const buf = synthPluck(midiToFreq(midi), SR, dur, amp, 100 + i + seed * 13, legato ? 0.1 : 0.5);
    if (legato) {
      // remove the pluck transient: a short fade-in from the old level
      const fi = Math.round(0.004 * SR);
      for (let k = 0; k < fi && k < buf.length; k++) buf[k] *= k / fi;
    }
    voices[string] = { start, buf };
    log.push(voices[string]);
    truth.push({ midi, string, onset: start / SR, end: 0, legato });
  });
  // note ends: next onset on the same string, or the voice length
  truth.forEach((t, i) => {
    const next = truth.slice(i + 1).find((n) => n.string === t.string);
    const dur = i === truth.length - 1 ? 0.5 : Math.max(ioi * 3, 0.4);
    t.end = next ? Math.min(next.onset, t.onset + dur) : t.onset + dur;
  });
  // mix (each buffer was cut in place when its string was reused)
  for (const v of log) for (let k = 0; k < v.buf.length && v.start + k < out.length; k++) out[v.start + k] += v.buf[k];
  applyCondition(out, condition, r);
  return { signal: out, truth };
}

export function applyCondition(o: Float32Array, c: Condition, r: () => number) {
  if (c === 'noisy') {
    // ≈ -46 dBFS broadband hum + hiss: 60 Hz mains plus white noise
    for (let i = 0; i < o.length; i++) o[i] += 0.003 * Math.sin((2 * Math.PI * 60 * i) / SR) + (r() * 2 - 1) * 0.006;
  } else if (c === 'distorted') {
    // overdrive: high gain into a soft clipper, rich in odd harmonics
    for (let i = 0; i < o.length; i++) o[i] = Math.tanh(o[i] * 12) * 0.5;
  }
}

export interface Detection {
  midi: number;
  on: number; // s (time of the hop that produced the event)
  off: number | null;
}

/** Collect note-on/off pairs from a tracker event stream; `at` = time the event was produced. */
export function pairEvents(events: { ev: NoteEvent; at: number }[]): Detection[] {
  const out: Detection[] = [];
  let open: Detection | null = null;
  for (const { ev, at } of events) {
    if (ev.type === 'noteOn') {
      if (open) open.off = at;
      open = { midi: ev.midi, on: at, off: null };
      out.push(open);
    } else if (open && ev.midi === open.midi) {
      open.off = at;
      open = null;
    }
  }
  return out;
}

export interface Score {
  notes: number;
  detected: number;
  tp: number;
  missed: number;
  falsePositives: number;
  duplicates: number;
  pitchErrors: number;
  octaveErrors: number;
  precision: number;
  recall: number;
  f1: number;
  onsetLatencyMs: number[];
  releaseLatencyMs: number[];
}

/**
 * Greedy time-ordered matching. A detection matches the earliest unmatched truth
 * note of the same pitch whose onset lies in [on − maxLatency, on + 10 ms].
 * A detection of an already-matched truth note is a duplicate. Wrong-pitch
 * detections in the window are counted as octave or pitch errors.
 */
export function scoreDetections(truth: TruthNote[], det: Detection[], maxLatencySec = 0.12): Score {
  const matched = new Array(truth.length).fill(false);
  let tp = 0, dup = 0, oct = 0, pitch = 0, fp = 0;
  const lat: number[] = [];
  const rel: number[] = [];
  for (const d of det) {
    const inWin = (t: TruthNote) => d.on >= t.onset - 0.01 && d.on - t.onset <= maxLatencySec;
    const i = truth.findIndex((t, k) => !matched[k] && t.midi === d.midi && inWin(t));
    if (i >= 0) {
      matched[i] = true;
      tp++;
      lat.push((d.on - truth[i].onset) * 1000);
      // release latency only where the note ends in (near) silence: the last note
      if (i === truth.length - 1 && d.off !== null) rel.push((d.off - truth[i].end) * 1000);
      continue;
    }
    fp++;
    if (truth.some((t, k) => matched[k] && t.midi === d.midi && d.on - t.onset <= maxLatencySec + 0.2 && d.on >= t.onset)) dup++;
    else if (truth.some((t) => inWin(t) && Math.abs(t.midi - d.midi) % 12 === 0)) oct++;
    else if (truth.some((t) => inWin(t))) pitch++;
  }
  const precision = det.length ? tp / det.length : 0;
  const recall = truth.length ? tp / truth.length : 0;
  return {
    notes: truth.length, detected: det.length, tp, missed: truth.length - tp, falsePositives: fp, duplicates: dup, pitchErrors: pitch, octaveErrors: oct,
    precision, recall, f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0, onsetLatencyMs: lat, releaseLatencyMs: rel,
  };
}

export function quantiles(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN);
  const mean = s.length ? s.reduce((a, b) => a + b, 0) / s.length : NaN;
  const sd = s.length ? Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / s.length) : NaN;
  return { n: s.length, median: q(0.5), p95: q(0.95), max: s.at(-1) ?? NaN, jitterSd: sd };
}

export function sumScores(xs: Score[]): Score {
  const t = xs.reduce(
    (a, s) => ({
      ...a, notes: a.notes + s.notes, detected: a.detected + s.detected, tp: a.tp + s.tp, missed: a.missed + s.missed, falsePositives: a.falsePositives + s.falsePositives,
      duplicates: a.duplicates + s.duplicates, pitchErrors: a.pitchErrors + s.pitchErrors, octaveErrors: a.octaveErrors + s.octaveErrors,
      onsetLatencyMs: a.onsetLatencyMs.concat(s.onsetLatencyMs), releaseLatencyMs: a.releaseLatencyMs.concat(s.releaseLatencyMs),
    }),
    { notes: 0, detected: 0, tp: 0, missed: 0, falsePositives: 0, duplicates: 0, pitchErrors: 0, octaveErrors: 0, precision: 0, recall: 0, f1: 0, onsetLatencyMs: [] as number[], releaseLatencyMs: [] as number[] },
  );
  const precision = t.detected ? t.tp / t.detected : 0;
  const recall = t.notes ? t.tp / t.notes : 0;
  return { ...t, precision, recall, f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0 };
}

// ---------------------------------------------------------------------------
const HOP = 512;

/** Run the real AudioProcessor over a signal in 512-sample hops and collect detections. */
export function runDetector(cfg: ProcessorConfig, signal: Float32Array) {
  const p = new AudioProcessor(cfg);
  const events: { ev: NoteEvent; at: number }[] = [];
  let prev = new Map<number, number>(); // midi → attack
  for (let o = 0; o + HOP <= signal.length; o += HOP) {
    const t = (o + HOP) / SR;
    const f = p.push(signal.subarray(o, o + HOP), t);
    if (cfg.mode === 'poly' && f.poly) {
      // polyphonic mode: score the detector's note set (attack = 0: no re-pick information)
      const now = new Map(f.poly.map((n) => [n.midi, 0]));
      for (const [m] of prev) if (!now.has(m)) events.push({ ev: { type: 'noteOff', midi: m, time: t, duration: 0 }, at: t });
      for (const [m] of now) if (!prev.has(m)) events.push({ ev: { type: 'noteOn', midi: m, freq: 0, time: t, velocity: 0, confidence: 0, articulation: 'picked', estimated: false }, at: t });
      prev = now;
    } else if (cfg.mode === 'auto' && f.fused) {
      // hybrid: turn the fused note set into on/off events (lowest note first, like a melody line)
      const now = new Map(f.fused.map((n) => [n.midi, n.attack]));
      for (const [m, a] of prev) if (now.get(m) !== a) events.push({ ev: { type: 'noteOff', midi: m, time: t, duration: 0 }, at: t });
      for (const [m, a] of now) if (prev.get(m) !== a) events.push({ ev: { type: 'noteOn', midi: m, freq: 0, time: t, velocity: 0, confidence: 0, articulation: 'picked', estimated: false }, at: t });
      prev = now;
    } else for (const ev of f.events) events.push({ ev, at: t });
  }
  return pairEvents(events);
}

