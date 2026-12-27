import { AudioProcessor, type ProcessorConfig } from '../audio/AudioProcessor';
import type { DetectionMode } from '../audio/AudioProcessor';
import type { PitchAlgorithm } from '../audio/PitchDetector';
import { rangeFor } from '../audio/InstrumentRange';
import { trackerFor, type ProfileId, type TrackerParams } from '../audio/DetectionProfiles';
import { PositionService } from '../guitar/PositionService';
import { ContourRecorder, PITCH_STEP, sustainedBend } from '../guitar/PitchContour';
import { comfortFrets } from '../guitar/FretboardMapper';
import { markSoundTechniques } from './NoteDynamics';
import { DEFAULT_HAND_SPAN, pentatonicBoxes, pentatonicRoot, type HandSpan } from '../guitar/PositionTracker';
import { PositionPreferences } from '../guitar/PositionPreferences';
import type { PlayingStyle } from '../guitar/PositionEstimator';
import { solveFingering } from '../guitar/ChordFingering';
import { TechniqueDetector } from '../guitar/TechniqueDetector';
import type { TabEvent } from '../guitar/TablatureGenerator';
import { detectChords } from '../theory/ChordEngine';

/**
 * Offline recording analysis (Phase 7, §29). Runs the same AudioProcessor as live
 * detection, hop by hop, as fast as the CPU allows, then places the notes on the
 * neck with the multi-hypothesis tracker (wider beam than live: there is no
 * latency budget offline) and simultaneous notes with the chord-fingering solver.
 */
export interface AnalyzeOptions {
  sampleRate: number;
  tuning: number[];
  fretCount: number;
  capo: number;
  a4: number;
  mode: Exclude<DetectionMode, 'midi'>;
  profile: ProfileId;
  customTracker?: Partial<TrackerParams>;
  algorithm?: PitchAlgorithm;
  bufferSize?: 1024 | 2048 | 4096;
  gateDb?: number;
  clarityThreshold?: number;
  /** beam width for string/fret estimation (live default 8) */
  hypotheses?: number;
  style?: PlayingStyle;
  /** playable-hand limit for the string/fret choice (undefined = DEFAULT_HAND_SPAN, null = off) */
  handSpan?: HandSpan | null;
  /** highest comfortable fret per string (see comfortFrets); undefined = default 17/19, null = off */
  maxFrets?: number[] | null;
  /** detect palm mutes and accents from each note's decay and level (single-note analysis; default true) */
  soundTechniques?: boolean;
  /** prefer the pentatonic boxes of the detected key when placing single notes (default true) */
  pentatonicBoxes?: boolean;
  /** progress 0..1 */
  onProgress?: (p: number) => void;
  /** awaited every ~0.5 s of audio so a long file does not freeze the page */
  yieldEvery?: () => Promise<void>;
}

export interface AnalyzedNote {
  id: number;
  midi: number;
  start: number;
  end: number;
  /** estimated pluck strength from the signal level (0..1); not MIDI velocity */
  velocity: number;
  /** heuristic detection strength (0..1) */
  confidence: number;
  articulation: string;
  /** largest bend while the note sounded (cents above the fretted note) */
  bendCents: number;
  /** played louder than its neighbours (single-note analysis) */
  accent?: boolean;
  /** attack level (dBFS) measured at the refined onset (single-note analysis) */
  levelDb?: number;
  vibrato: boolean;
  /** pitch contour (cents from midi every PITCH_STEP s), single-note mode only; see guitar/PitchContour */
  pitchCents?: number[];
  string: number;
  fret: number;
  /** position-estimator score of the chosen string/fret (heuristic) */
  positionScore: number;
  /** id of the simultaneous group (chord) the note belongs to, if any */
  group?: number;
}

export interface AnalyzedChord {
  start: number;
  end: number;
  midis: number[];
  symbol: string | null;
  /** fingering from the solver; null when no playable shape exists */
  shape: (number | null)[] | null;
}

export interface AnalysisResult {
  notes: AnalyzedNote[];
  chords: AnalyzedChord[];
  duration: number;
  /** wall-clock processing time (ms) and speed relative to real time */
  procMs: number;
  speed: number;
  /** minor-pentatonic root whose box shapes guided the positions, null when no key was clear */
  boxKeyPc?: number | null;
}

const HOP = 512;
// onsets this close together are one strum. The polyphonic detector reports the notes of
// one strum over ~150 ms (its window fills string by string), hence the wider window there.
const CHORD_WINDOW = { mono: 0.05, poly: 0.2, auto: 0.2 } as const;
/** polyphonic flickers shorter than this are dropped offline (mostly harmonics at the attack) */
const POLY_MIN_DURATION = 0.1;

export async function analyzeRecording(signal: Float32Array, o: AnalyzeOptions): Promise<AnalysisResult> {
  const t0 = performance.now();
  const cfg: ProcessorConfig = {
    sampleRate: o.sampleRate,
    bufferSize: o.bufferSize ?? 2048,
    algorithm: o.algorithm ?? 'mpm',
    gateDb: o.gateDb ?? -52,
    clarityThreshold: o.clarityThreshold ?? 0.85,
    a4: o.a4,
    mode: o.mode,
    range: rangeFor({ tuning: o.tuning, fretCount: o.fretCount, capo: o.capo, a4: o.a4 }),
    tracker: trackerFor(o.profile, o.customTracker ?? {}),
  };
  const proc = new AudioProcessor(cfg);
  const tech = new TechniqueDetector();
  const raw: Omit<AnalyzedNote, 'string' | 'fret' | 'positionScore'>[] = [];
  const open = new Map<number, (typeof raw)[number]>(); // midi → open note
  let nextId = 1;
  let monoOpen: (typeof raw)[number] | null = null;
  let contour: ContourRecorder | null = null;
  const yieldHops = Math.max(1, Math.round((0.5 * o.sampleRate) / HOP));
  const hops = Math.floor(signal.length / HOP);
  let rmsPeak = 1e-6;

  const openNote = (midi: number, time: number, velocity: number, confidence: number, articulation: string) => {
    const n: (typeof raw)[number] = { id: nextId++, midi, start: time, end: time, velocity, confidence, articulation, bendCents: 0, vibrato: false };
    raw.push(n);
    return n;
  };

  for (let h = 0; h < hops; h++) {
    const t = ((h + 1) * HOP) / o.sampleRate;
    const f = proc.push(signal.subarray(h * HOP, (h + 1) * HOP), t);
    rmsPeak = Math.max(rmsPeak, f.rms);
    if (o.mode === 'mono') {
      for (const ev of f.events) {
        if (ev.type === 'noteOn') {
          if (monoOpen) { monoOpen.end = ev.time; finishTech(); }
          monoOpen = openNote(ev.midi, ev.time, ev.velocity, ev.confidence, ev.articulation);
          contour = new ContourRecorder(ev.time);
          tech.noteOn(ev.midi, ev.time, ev.articulation, ev.estimated);
        } else if (monoOpen && ev.midi === monoOpen.midi) {
          monoOpen.end = ev.time;
          finishTech();
          monoOpen = null;
        }
      }
      if (monoOpen) {
        const st = tech.update(t, f.tracker.cents);
        if (f.tracker.activeMidi === monoOpen.midi) contour?.push(t, f.tracker.cents);
        monoOpen.bendCents = Math.max(monoOpen.bendCents, f.tracker.bendCents || 0, st.bend.active ? st.bend.currentCents : 0);
        if (st.vibrato.detected) monoOpen.vibrato = true;
      }
    } else {
      const set = o.mode === 'poly' ? f.poly : f.fused;
      if (set) {
        const now = new Map<number, { attack: number; strength: number }>();
        for (const n of set as { midi: number; attack?: number; salience?: number; strength?: number }[]) {
          // poly: relative salience; fused: the display strength
          now.set(n.midi, { attack: n.attack ?? 0, strength: n.salience ?? n.strength ?? 0.5 });
        }
        for (const [m, n] of open) {
          const cur = now.get(m);
          if (!cur || (o.mode === 'auto' && cur.attack !== (n as { attack?: number }).attack)) { n.end = t; open.delete(m); }
        }
        for (const [m, x] of now) {
          if (open.has(m)) continue;
          const n = openNote(m, Math.max(0, t - (o.mode === 'poly' ? 0.12 : 0)), Math.min(1, Math.sqrt(f.rms / rmsPeak)), Math.max(0, Math.min(1, x.strength)), 'picked');
          (n as { attack?: number }).attack = x.attack;
          open.set(m, n);
        }
      }
    }
    if (h % yieldHops === 0) {
      o.onProgress?.(h / hops);
      if (o.yieldEvery) await o.yieldEvery();
    }
  }
  const duration = signal.length / o.sampleRate;
  if (monoOpen) { monoOpen.end = duration; finishTech(); }
  for (const n of open.values()) n.end = duration;
  if (o.mode === 'mono') mergeBendChains(raw);
  // palm mutes and accents live in how a note sounds (its decay and level), not its pitch
  if (o.mode === 'mono' && o.soundTechniques !== false) markSoundTechniques(raw, signal, o.sampleRate, o.a4);

  function finishTech() {
    if (monoOpen && contour) monoOpen.pitchCents = contour.finish();
    contour = null;
    tech.noteOff();
  }

  // bends and vibrato override the attack articulation in the tab
  for (const n of raw) {
    // single notes: the bend is what the measured contour holds (the tracker's own bend flag also fires briefly
    // while it hands over to the next note, which made plain notes look bent)
    if (o.mode === 'mono') n.bendCents = sustainedBend(n.pitchCents);
    if (n.bendCents >= 80) n.articulation = 'bend';
    else if (n.vibrato && n.articulation === 'picked') n.articulation = 'vibrato';
    (n as { attack?: number }).attack = undefined;
    delete (n as { attack?: number }).attack;
  }
  if (o.mode !== 'mono') {
    for (let i = raw.length - 1; i >= 0; i--) if (raw[i].end - raw[i].start < POLY_MIN_DURATION) raw.splice(i, 1);
  }
  raw.sort((a, b) => a.start - b.start || a.midi - b.midi);

  // group simultaneous onsets (strums, double stops)
  const groups: (typeof raw)[] = [];
  for (const n of raw) {
    const g = groups[groups.length - 1];
    if (g && n.start - g[0].start <= CHORD_WINDOW[o.mode] && !g.some((x) => x.midi === n.midi)) g.push(n);
    else groups.push([n]);
  }

  const positions = new PositionService(new PositionPreferences());
  positions.configure('beam', o.hypotheses ?? 16, o.handSpan === undefined ? DEFAULT_HAND_SPAN : o.handSpan);
  const maxFrets = o.maxFrets === undefined ? comfortFrets(o.tuning.length, o.fretCount, 17, 19) : o.maxFrets;
  const boxKeyPc = o.pentatonicBoxes === false ? null : pentatonicRoot(raw);
  const boxes = boxKeyPc === null ? null : pentatonicBoxes(boxKeyPc, o.tuning, o.fretCount, o.capo);
  const ctx = { tuning: o.tuning, fretCount: o.fretCount, capo: o.capo, range: null, style: o.style ?? 'balanced', maxFrets, boxes } as const;
  const placed = new Map<number, { string: number; fret: number; score: number }>();
  const notes: AnalyzedNote[] = [];
  const chords: AnalyzedChord[] = [];
  let groupId = 0;
  for (const g of groups) {
    if (g.length >= 2) {
      const gid = ++groupId;
      const midis = g.map((n) => n.midi);
      const fing = solveFingering(midis, { tuning: o.tuning, fretCount: o.fretCount, capo: o.capo, hand: positions.hand, maxFrets });
      const best = fing.fingerings[0];
      for (const n of g) {
        const p = best?.positions.find((q) => q.midi === n.midi);
        if (p) {
          placed.set(n.id, { string: p.string, fret: p.fret, score: best.weight });
          positions.exact(n.id, n.midi, p, ctx, n.start);
        } else {
          const r = positions.estimate(n.id, n.midi, ctx, n.start, false);
          if (r.best) placed.set(n.id, { string: r.best.string, fret: r.best.fret, score: r.best.probability });
        }
        notes.push({ ...n, group: gid, string: 0, fret: 0, positionScore: 0 });
      }
      const cand = detectChords(midis, false, 1)[0];
      chords.push({ start: g[0].start, end: Math.max(...g.map((n) => n.end)), midis: [...midis].sort((a, b) => a - b), symbol: cand?.symbol ?? null, shape: best?.shape ?? null });
    } else {
      const n = g[0];
      const r = positions.estimate(n.id, n.midi, ctx, n.start, n.articulation !== 'picked' && n.articulation !== 'vibrato' && n.articulation !== 'bend');
      if (r.best) placed.set(n.id, { string: r.best.string, fret: r.best.fret, score: r.best.probability });
      for (const x of r.refined) {
        const prev = placed.get(x.id);
        if (prev) placed.set(x.id, { ...prev, string: x.string, fret: x.fret });
      }
      notes.push({ ...n, string: 0, fret: 0, positionScore: 0 });
    }
  }
  for (const n of notes) {
    const p = placed.get(n.id);
    if (p) { n.string = p.string; n.fret = p.fret; n.positionScore = Math.round(p.score * 100) / 100; }
    else { n.string = -1; n.fret = -1; }
  }
  o.onProgress?.(1);
  const procMs = performance.now() - t0;
  return { notes: notes.filter((n) => n.string >= 0), chords, duration, procMs, speed: duration / Math.max(1e-3, procMs / 1000), boxKeyPc };
}


type ChainNote = { midi: number; start: number; end: number; articulation: string; bendCents: number; vibrato: boolean; pitchCents?: number[] };

/**
 * The single-note tracker follows a bend only so far, then re-anchors on the next
 * semitone: one bent note arrives as a chain (A3 → Bb3 → B3, each "hammer-on").
 * Joins such chains back into one bent note. A link is joined only when the pitch
 * glides continuously through it: the next note starts where the previous ended
 * (no pick), at most 2 semitones away, and the previous note's own pitch was already
 * moving ≥ 40 cents that way (a slide over frets or a real hammer-on jumps instead).
 */
export function mergeBendChains<T extends ChainNote>(raw: T[]): void {
  const step = PITCH_STEP;
  for (let i = 0; i < raw.length - 1; i++) {
    const a = raw[i];
    while (i + 1 < raw.length) {
      const b = raw[i + 1];
      const ca = a.pitchCents, cb = b.pitchCents;
      const off = (b.midi - a.midi) * 100; // b's note, in cents from the chain's first note
      if (!ca || ca.length < 3 || !cb?.length || b.articulation === 'picked' || b.midi === a.midi || Math.abs(off) > 400) break;
      if (b.start - a.end > 0.03) break;
      const aEnd = ca[ca.length - 1], slope = aEnd - ca[Math.max(0, ca.length - 4)];
      // still gliding at the end, continuous into b, and a real bend (≥ 40 cents) so far
      if (Math.abs(slope) < 15 || Math.abs(off + cb[0] - aEnd) > 60 || Math.abs(aEnd - ca[0]) < 40) break;
      // join: b's contour continues a's, shifted by the interval
      const at = Math.round((b.start - a.start) / step);
      const joined = ca.slice(0, at);
      while (joined.length < at) joined.push(joined[joined.length - 1] ?? 0);
      for (const v of cb) joined.push(v + off);
      a.pitchCents = joined;
      a.end = b.end;
      a.vibrato = a.vibrato || b.vibrato;
      a.bendCents = Math.max(a.bendCents, sustainedBend(joined));
      raw.splice(i + 1, 1);
    }
  }
}

/** Tablature events (estimated positions) from an analysis. */
export function toTabEvents(notes: AnalyzedNote[]): TabEvent[] {
  return notes.map((n) => ({
    id: n.id, midi: n.midi, string: n.string, fret: n.fret, start: n.start, duration: Math.max(0, n.end - n.start),
    confirmed: false, articulation: n.articulation, velocity: n.velocity, velocityEstimated: true,
    detectionConfidence: n.confidence, positionScore: n.positionScore, audioTime: n.start, source: 'file' as const,
    ...(n.accent ? { accent: true } : {}),
    ...(n.bendCents >= 30 ? { bendCents: Math.round(n.bendCents) } : {}), ...(n.pitchCents ? { pitchCents: n.pitchCents } : {}),
  }));
}

/** Notes sounding at time t (for the synchronised fretboard). */
export function soundingAt(notes: AnalyzedNote[], t: number): AnalyzedNote[] {
  return notes.filter((n) => n.start <= t && n.end > t);
}
