import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PositionEstimator, type EstimatorContext } from '../guitar/PositionEstimator';
import { LEGACY_WEIGHTS, PositionTracker } from '../guitar/PositionTracker';
import { PositionPreferences, PREFS_STORAGE_KEY, handArea } from '../guitar/PositionPreferences';
import { PositionService } from '../guitar/PositionService';
import { RegionTracker, labelFor, windowAround } from '../guitar/PlayingRegion';
import { TimbreModel } from '../guitar/TimbreModel';
import { timbreFeatures, TIMBRE_FEATURES } from '../audio/TimbreFeatures';
import { synthPluck } from '../audio/ToneGenerator';
import { midiToFreq } from '../utils/FrequencyUtils';
import { STANDARD } from '../guitar/TuningManager';
import { HAND_WRITTEN, generatedPhrases } from '../benchmarks/positionCorpus';
import { scorePhrase, sumPosition } from '../benchmarks/positionBenchmark';
import { Controller, controller as appController } from '../store/LiveController';
import { liveStore, settingsStore, DEFAULT_SETTINGS } from '../store/AppStore';
import { INITIAL_INPUT_STATE } from '../store/InputStateMachine';
import { NoteTracker, type NoteEvent } from '../audio/NoteTracker';
import type { AudioEngine, EngineConfig, FrameMessage } from '../audio/AudioEngine';
import type { AnalysisFrame } from '../audio/AudioProcessor';

const T = STANDARD.strings;
const ctx: EstimatorContext = { tuning: T, fretCount: 22, capo: 0, range: null, style: 'balanced' };
const at = (s: number, f: number) => T[s] + f;

describe('multi-hypothesis position tracker', () => {
  it('with one path and the V1 weights it makes the same choices as the greedy estimator', () => {
    for (const p of HAND_WRITTEN.slice(0, 6)) {
      const g = new PositionEstimator();
      const t = new PositionTracker({ width: 1, weights: LEGACY_WEIGHTS, handSpan: null });
      for (const n of p.notes) {
        const a = g.estimate(n.midi, ctx, n.time, n.legato);
        g.commit(a.best!, n.time, 0);
        const b = t.push(n.midi, ctx, n.time, n.legato);
        expect([b.best?.string, b.best?.fret]).toEqual([a.best?.string, a.best?.fret]);
      }
    }
  });

  it('later notes revise an ambiguous earlier note (blues lick in box 1)', () => {
    const lick = HAND_WRITTEN.find((p) => p.name.startsWith('Blues lick'))!;
    const greedy = scorePhrase(lick, 'greedy');
    const beam = scorePhrase(lick, { width: 8 });
    expect(greedy.refined / greedy.notes).toBeLessThan(0.3);
    expect(beam.refined).toBe(beam.notes); // every note on the right string after refinement
    expect(beam.rewrites).toBeGreaterThan(0);
  });

  it('benchmark: refined tablature beats the greedy estimator on both corpora (no hints)', () => {
    for (const set of [HAND_WRITTEN, generatedPhrases(60)]) {
      const g = sumPosition(set.map((p) => scorePhrase(p, 'greedy')));
      // the path model itself (hand-span playability limit off: it trades accuracy for playable tabs, see hand-span.test.ts)
      const b = sumPosition(set.map((p) => scorePhrase(p, { width: 8, handSpan: null })));
      expect(b.refined / b.notes).toBeGreaterThan(g.refined / g.notes + 0.05);
      // the live display is not worse
      expect(b.online / b.notes).toBeGreaterThanOrEqual(g.online / g.notes - 0.005);
    }
  });

  it('probabilities of the current note sum to 1 and alternatives are distinct positions', () => {
    const t = new PositionTracker();
    const r = t.push(57, ctx, 0);
    const all = [r.best!, ...r.alternatives];
    expect(all.reduce((a, b) => a + b.probability, 0)).toBeCloseTo(1, 6);
    expect(new Set(all.map((p) => `${p.string}:${p.fret}`)).size).toBe(all.length);
  });

  it('constrain() pins a note and re-decodes its neighbours', () => {
    const t = new PositionTracker({ width: 8 });
    const seq = [[1, 12], [2, 14], [3, 14]] as const; // A minor arpeggio at the 12th fret
    const idx: number[] = [];
    seq.forEach(([s, f], i) => idx.push(t.push(at(s, f), ctx, i * 0.2).index));
    expect(t.bestPath()[0]).not.toMatchObject({ string: 1, fret: 12 }); // starts low without context
    t.constrain(idx[0], { string: 1, fret: 12 });
    const path = t.bestPath();
    expect(path[0]).toMatchObject({ string: 1, fret: 12 });
    expect(path[1]).toMatchObject({ string: 2, fret: 14 });
  });

  it('keeps only the configured window and survives pitches the guitar cannot play', () => {
    const t = new PositionTracker({ width: 4, window: 5 });
    for (let i = 0; i < 12; i++) t.push(60 + (i % 3), ctx, i * 0.2);
    expect(t.bestPath()).toHaveLength(5);
    expect(t.bestPath()[0].index).toBe(7);
    const r = t.push(10, ctx, 3); // far below the guitar
    expect(r.best).toBeNull();
    expect(t.bestPath()).toHaveLength(5);
  });
});

describe('learned preferences (user corrections)', () => {
  it('a correction gives the chosen string a bonus that grows with agreeing corrections, and can be cleared', () => {
    const p = new PositionPreferences();
    const pos = { string: 2, fret: 7, midi: 57 };
    expect(p.bonus(57, pos, 7)).toBe(0);
    p.record(57, 2, 7);
    const one = p.bonus(57, pos, 7);
    p.record(57, 2, 7);
    p.record(57, 2, 7);
    expect(p.bonus(57, pos, 7)).toBeGreaterThan(one);
    expect(p.bonus(57, { string: 3, fret: 2, midi: 57 }, 7)).toBe(0);
    p.clear();
    expect(p.size).toBe(0);
  });

  it('persists to storage and loads back', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const p = new PositionPreferences();
    p.record(64, 4, 5);
    p.save(storage);
    expect(store.has(PREFS_STORAGE_KEY)).toBe(true);
    expect(PositionPreferences.load(storage).bonus(64, { string: 4, fret: 5, midi: 64 }, 5)).toBeGreaterThan(0);
    expect(handArea(null)).toBe(-1);
  });

  it('after corrections, the same pitch in the same area is placed on the corrected string', () => {
    const svc = new PositionService(new PositionPreferences());
    const r0 = svc.estimate(1, 57, ctx, 0, false); // A3 with no context
    expect(r0.best).toMatchObject({ string: 3, fret: 2 });
    for (let i = 0; i < 3; i++) svc.correct(1, 57, { string: 2, fret: 7 }, 0, 0, true);
    svc.reset();
    expect(svc.estimate(2, 57, { ...ctx }, 10, false).best).toMatchObject({ string: 2, fret: 7 });
  });
});

describe('playing region', () => {
  it('needs several notes in a new area before moving, but jumps for a large move, and honours a lock', () => {
    const r = new RegionTracker();
    expect(r.update(6, 22, false, null)).toMatchObject({ lo: 4, hi: 8 });
    expect(r.update(10, 22, false, null)).toMatchObject({ lo: 4, hi: 8 }); // one note outside: stay
    r.update(10, 22, false, null);
    expect(r.update(10, 22, false, null)).toMatchObject({ lo: 8, hi: 12 }); // third note: move
    expect(r.update(17, 22, false, null)).toMatchObject({ lo: 15, hi: 19 }); // ≥ 6 frets: move at once
    expect(r.update(3, 22, false, [5, 9])).toEqual({ lo: 5, hi: 9, label: 'Frets 5–9', locked: true });
    expect(windowAround(2, 22, true)).toEqual([0, 4]);
    expect(labelFor(0, 4)).toBe('Open position');
  });
});

describe('string timbre (experimental)', () => {
  const SR = 48000;
  const feat = (midi: number, brightness: number, seed: number) => {
    const x = synthPluck(midiToFreq(midi), SR, 0.3, 0.6, seed, brightness);
    return timbreFeatures(x.subarray(2048, 4096), midiToFreq(midi), SR)!;
  };

  it('extracts a fixed-size feature vector; a brighter pluck has a higher harmonic centroid', () => {
    const dark = feat(57, 0.1, 3), bright = feat(57, 0.9, 3);
    expect(dark).toHaveLength(TIMBRE_FEATURES);
    expect(bright[3]).toBeGreaterThan(dark[3]);
    expect(timbreFeatures(new Float32Array(2048), 220, SR)).toBeNull(); // silence
  });

  it('a calibrated model prefers the string whose calibration sounds like the note; neutral without calibration', () => {
    const m = new TimbreModel();
    expect(m.evidence(57, feat(57, 0.5, 1), 6)).toBeNull();
    // synthetic stand-in: "G string fret 2" bright, "D string fret 7" dark
    for (const seed of [1, 2, 3]) {
      m.add({ midi: 57, string: 3, features: feat(57, 0.9, seed) });
      m.add({ midi: 57, string: 2, features: feat(57, 0.15, seed) });
    }
    expect(m.usable).toBe(true);
    const ev = m.evidence(57, feat(57, 0.15, 9), 6)!;
    expect(ev[2]).toBeGreaterThan(ev[3]);
    expect(ev[0]).toBeCloseTo((ev[2] + ev[3]) / 2, 6); // uncalibrated strings are neutral
    expect(m.evidence(76, feat(57, 0.15, 9), 6)).toBeNull(); // far from every calibrated pitch
  });

  it('timbre evidence can tip an ambiguous position, but is capped', () => {
    const t = new PositionTracker();
    const plain = t.push(57, ctx, 0).best!;
    t.reset();
    const ev = [0, 0, 0, 0, 0, 0];
    ev[2] = 5; // strong evidence for the D string
    expect(plain).toMatchObject({ string: 3, fret: 2 });
    expect(t.push(57, { ...ctx, stringEvidence: ev }, 0).best).toMatchObject({ string: 2, fret: 7 });
  });
});

// ---------------------------------------------------------------------------- controller

class FakeEngine {
  cfg: EngineConfig;
  sampleRate = 48000; hop = 512; baseLatency = 0.01; windowSize = 2048; contextState = 'running'; micActive = false; tone = null;
  onFrame: ((m: FrameMessage) => void) | null = null;
  onEvents: ((e: NoteEvent[]) => void) | null = null;
  onDeviceLost = null; onFault = null; onContextState = null; onChannelInfo = null; onWindowSize = null;
  constructor(cfg: EngineConfig) { this.cfg = cfg; }
  async start() { this.micActive = true; }
  async stop() { this.micActive = false; }
  configure() {}
  async resume() { return true; }
}

const frameWith = (events: NoteEvent[], time: number): AnalysisFrame => ({
  time, rms: 0.1, peak: 0.2, clipping: false, gateOpen: true, rawFreq: 0, clarity: 0, octaveCorrected: false,
  tracker: NoteTracker.emptyState(), events, procMs: 0, poly: null, polyMs: 0, windowSize: 2048, onset: 1, fused: null, chordMode: false,
});

describe('LiveController position features', () => {
  let c: Controller;
  let eng: FakeEngine;
  beforeAll(() => appController.dispose());
  beforeEach(() => {
    settingsStore.set({ ...DEFAULT_SETTINGS, detectionMode: 'mono', positionMode: 'smart', showScale: false, regionLock: null });
    liveStore.set({ input: INITIAL_INPUT_STATE, activeNotes: [], released: [], history: [], tab: [], tabStart: null, recording: true, region: null });
    c = new Controller();
    c.engineFactory = (cfg) => (eng = new FakeEngine(cfg)) as unknown as AudioEngine;
    c.clearLearnedPositions();
  });
  afterEach(async () => {
    c.clearLearnedPositions();
    c.dispose();
    await new Promise((r) => setTimeout(r, 0));
  });

  const play = (seq: [number, number][], legato = false) => {
    seq.forEach(([s, f], i) => {
      const midi = at(s, f);
      const t = i * 0.3;
      eng.onFrame?.({ frame: frameWith([{ type: 'noteOn', midi, freq: midiToFreq(midi), time: t, velocity: 0.5, confidence: 0.9, articulation: legato ? 'hammer-on' : 'picked', estimated: true }], t), arrivalAudioTime: t });
      eng.onFrame?.({ frame: frameWith([{ type: 'noteOff', midi, time: t + 0.2, duration: 0.2 }], t + 0.2), arrivalAudioTime: t + 0.2 });
    });
  };

  it('shows an estimated playing region and revises earlier tab positions', async () => {
    await c.start('live');
    play([[1, 12], [2, 14], [3, 14], [4, 13], [5, 12], [5, 17], [5, 12], [4, 13], [3, 14], [2, 14], [1, 12]]);
    const l = liveStore.get();
    expect(l.tab).toHaveLength(11);
    expect(l.region).not.toBeNull();
    expect(l.region!.lo).toBeGreaterThanOrEqual(10);
    expect(l.tab.some((t) => t.refined)).toBe(true);
    expect(l.tab[0]).toMatchObject({ string: 1, fret: 12 }); // the first note was moved up the neck afterwards
  });

  it('a correction updates the tab entry, is learned, and can be forgotten', async () => {
    await c.start('live');
    play([[3, 2]]); // A3: estimated G string fret 2
    const t0 = liveStore.get().tab[0];
    c.correctPosition(t0.id, 2, 7);
    expect(liveStore.get().tab[0]).toMatchObject({ string: 2, fret: 7, edited: true });
    expect(liveStore.get().learnedCorrections).toBeGreaterThan(0);
    c.correctPosition(t0.id, 2, 8); // wrong pitch for that position: ignored
    expect(liveStore.get().tab[0]).toMatchObject({ string: 2, fret: 7 });
    c.clearLearnedPositions();
    expect(liveStore.get().learnedCorrections).toBe(0);
  });

  it('a locked region keeps positions inside it', async () => {
    settingsStore.set({ regionLock: [12, 17] });
    await c.start('live');
    play([[3, 2]]); // A3 → must be placed at the 12th-fret area (A string fret 12)
    expect(liveStore.get().tab[0]).toMatchObject({ string: 1, fret: 12 });
    expect(liveStore.get().region).toMatchObject({ lo: 12, hi: 17, locked: true });
  });

  it('Phase 4: simultaneous polyphonic notes are placed as one playable chord shape', async () => {
    settingsStore.set({ detectionMode: 'poly' });
    await c.start('live');
    const chord = [48, 52, 55, 60, 64]; // C major, open voicing
    const poly = chord.map((midi) => ({ midi, salience: 0.8, strength: 1, support: 2 }));
    eng.onFrame?.({ frame: { ...frameWith([], 0.2), poly }, arrivalAudioTime: 0.2 });
    const l = liveStore.get();
    expect(l.chordShape?.shape?.map((f) => (f === null ? 'x' : f)).join('')).toBe('x32010');
    const placed = l.activeNotes.map((n) => `${n.midi}:${n.estimate?.string}:${n.estimate?.fret}`).sort();
    expect(placed).toEqual(['48:1:3', '52:2:2', '55:3:0', '60:4:1', '64:5:0']);
    expect(l.tab.find((t) => t.midi === 48)).toMatchObject({ string: 1, fret: 3 });
    eng.onFrame?.({ frame: { ...frameWith([], 0.4), poly: [] }, arrivalAudioTime: 0.4 });
    expect(liveStore.get().chordShape).toBeNull();
  });
});

describe('Phase 3 follow-up: region-locked weights', () => {
  it('with a locked region the beam beats V1 on the generated corpus and stays within a point on the hand-written one', () => {
    const rate = (ps: Parameters<typeof scorePhrase>[0][], eng: Parameters<typeof scorePhrase>[1]) => {
      const s = sumPosition(ps.map((p) => scorePhrase(p, eng, { region: true })));
      return s.online / s.notes;
    };
    const gen = generatedPhrases(60);
    expect(rate(gen, { width: 8, handSpan: null })).toBeGreaterThan(rate(gen, 'greedy'));
    expect(rate(HAND_WRITTEN, { width: 8, handSpan: null })).toBeGreaterThan(rate(HAND_WRITTEN, 'greedy') - 0.01);
  });
});
