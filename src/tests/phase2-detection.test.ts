import { describe, expect, it } from 'vitest';
import { OnsetDetector } from '../audio/OnsetDetector';
import { NoteTracker, LEGACY_TRACKER } from '../audio/NoteTracker';
import { AudioProcessor, type ProcessorConfig } from '../audio/AudioProcessor';
import { rescueSubPeriod } from '../audio/PitchDetector';
import { HybridFusion } from '../audio/HybridFusion';
import { PROFILES, PROFILE_LIST, profileSettings, trackerFor, DEFAULT_TRACKER_PARAMS } from '../audio/DetectionProfiles';
import { synthPluck } from '../audio/ToneGenerator';
import { midiToFreq } from '../utils/FrequencyUtils';
import { buildPerformance, pairEvents, scoreDetections, SR, type Pattern } from '../benchmarks/soloBenchmark';
import type { NoteEvent } from '../audio/NoteTracker';
import { sine } from './signals';


const HOP = 512;
const base: ProcessorConfig = { sampleRate: SR, bufferSize: 2048, algorithm: 'mpm', gateDb: -52, clarityThreshold: 0.85, a4: 440, mode: 'mono' };

function detect(cfg: ProcessorConfig, signal: Float32Array) {
  const p = new AudioProcessor(cfg);
  const events: { ev: NoteEvent; at: number }[] = [];
  for (let o = 0; o + HOP <= signal.length; o += HOP) {
    const t = (o + HOP) / SR;
    for (const ev of p.push(signal.subarray(o, o + HOP), t).events) events.push({ ev, at: t });
  }
  return pairEvents(events);
}

describe('OnsetDetector', () => {
  it('fires on a damped re-pick and stays quiet on a sustained tone or silence', () => {
    const d = new OnsetDetector();
    const tone = sine(220, SR, SR / 2, 0.3);
    let maxSustain = 1;
    for (let o = HOP * 4; o + HOP <= tone.length; o += HOP) {
      const r = d.process(tone.subarray(o, o + HOP));
      if (o > HOP * 6) maxSustain = Math.max(maxSustain, r);
    }
    expect(maxSustain).toBeLessThan(2);
    // damp to near-silence for 8 ms, then a new pluck
    d.process(new Float32Array(384));
    const repick = d.process(synthPluck(220, SR, 0.02, 0.4, 3).subarray(0, HOP));
    expect(repick).toBeGreaterThan(DEFAULT_TRACKER_PARAMS.onsetThreshold);
    const silent = new OnsetDetector();
    expect(silent.process(new Float32Array(HOP))).toBe(1);
  });
});

describe('V2 note tracker on the fast-solo benchmark (synthetic)', () => {
  const cases: [Pattern, number, number][] = [
    ['repeated', 120, 2],
    ['tremolo', 120, 4],
    ['chromatic', 120, 4],
    ['legato', 90, 4],
  ];
  it.each(cases)('%s at %i BPM × %i: V2 beats the original tracker without losing precision', (pattern, bpm, per) => {
    const { signal, truth } = buildPerformance(pattern, bpm, per, 'clean');
    const v2 = scoreDetections(truth, detect(base, signal));
    const v1 = scoreDetections(truth, detect({ ...base, tracker: LEGACY_TRACKER }, signal));
    console.log(`${pattern} ${bpm}×${per}: V1 F1 ${v1.f1.toFixed(3)} (P ${v1.precision.toFixed(2)} R ${v1.recall.toFixed(2)}) → V2 F1 ${v2.f1.toFixed(3)} (P ${v2.precision.toFixed(2)} R ${v2.recall.toFixed(2)})`);
    expect(v2.f1).toBeGreaterThanOrEqual(v1.f1);
    expect(v2.precision).toBeGreaterThanOrEqual(0.85);
  });

  it('re-picked repeated notes are counted (V1 merged them)', () => {
    const { signal, truth } = buildPerformance('repeated', 120, 2, 'distorted');
    const v2 = scoreDetections(truth, detect(base, signal));
    const v1 = scoreDetections(truth, detect({ ...base, tracker: LEGACY_TRACKER }, signal));
    expect(v2.recall).toBeGreaterThan(v1.recall + 0.2);
  });
});

describe('NoteTracker guards', () => {
  const frame = (time: number, midi: number, rms = 0.1, onset = 1) => ({ time, rms, freq: midiToFreq(midi), clarity: 0.95, gateOpen: true, onset });

  it('a jump larger than a hand can hammer, with no attack, ends the note instead of inventing one', () => {
    const t = new NoteTracker();
    const ev: NoteEvent[] = [];
    let time = 0;
    for (let i = 0; i < 6; i++) ev.push(...t.process(frame((time += 0.01), 64)));
    for (let i = 0; i < 8; i++) ev.push(...t.process(frame((time += 0.01), 52, 0.05))); // ringing E3 under a decayed E4
    expect(ev.filter((e) => e.type === 'noteOn').map((e) => e.midi)).toEqual([64]);
    expect(ev.at(-1)?.type).toBe('noteOff');
  });

  it('a released pitch cannot restart without a new attack, but can with one', () => {
    const t = new NoteTracker();
    let time = 0;
    const ons: number[] = [];
    const push = (f: ReturnType<typeof frame> | { time: number; rms: number; freq: number; clarity: number; gateOpen: boolean }) => t.process(f).forEach((e) => e.type === 'noteOn' && ons.push(e.midi));
    for (let i = 0; i < 6; i++) push(frame((time += 0.01), 57));
    for (let i = 0; i < 10; i++) push({ time: (time += 0.01), rms: 0.1, freq: 0, clarity: 0, gateOpen: true }); // unclear → release
    for (let i = 0; i < 6; i++) push(frame((time += 0.01), 57, 0.08)); // same pitch returns, no attack
    expect(ons).toEqual([57]);
    push(frame((time += 0.01), 57, 0.2, 50)); // a pick
    for (let i = 0; i < 4; i++) push(frame((time += 0.01), 57, 0.2));
    expect(ons).toEqual([57, 57]);
  });
});

describe('sub-period rescue for ringing strings', () => {
  it('reports D3 (not silence) when D3, E4 and C5 ring together (string-skip benchmark frame)', () => {
    // in this frame MPM's best period is the mixture's ≈ 37 Hz, far below the guitar
    const { signal } = buildPerformance('string-skip', 120, 2, 'clean');
    const at = Math.round(2.336 * SR) - 2048;
    const frame = signal.slice(at, at + 2048);
    const r = rescueSubPeriod(frame, SR, 36.7, 75.6, 1500);
    expect(r).not.toBeNull();
    expect(Math.round(69 + 12 * Math.log2(r!.freq / 440))).toBe(50);
  });
});

describe('detection profiles', () => {
  it('every profile is complete and selectable', () => {
    for (const p of PROFILE_LIST) {
      const s = profileSettings(p);
      expect(s.detectionProfile).toBe(p.id);
      expect([1024, 2048, 4096]).toContain(s.bufferSize);
      expect(s.gateDb).toBeLessThan(-30);
      expect(Object.keys(p.tracker).every((k) => k in DEFAULT_TRACKER_PARAMS)).toBe(true);
    }
    expect(PROFILES.chords.detectionMode).toBe('poly');
    expect(trackerFor('legacy', {})).toEqual(LEGACY_TRACKER);
    expect(trackerFor('custom', { stableFrames: 4 })).toEqual({ stableFrames: 4 });
  });

  it('tracker parameters from a profile reach a running processor without releasing a sustained note', () => {
    const p = new AudioProcessor(base);
    const sig = synthPluck(220, SR, 0.6, 0.5, 9);
    for (let o = 0; o + HOP <= sig.length / 2; o += HOP) p.push(sig.subarray(o, o + HOP), (o + HOP) / SR);
    expect(p.configure({ tracker: PROFILES.lead.tracker })).toEqual([]);
  });
});

describe('HybridFusion (auto mode)', () => {
  const on = (midi: number): NoteEvent => ({ type: 'noteOn', midi, freq: 0, time: 0, velocity: 0.5, confidence: 0.9, articulation: 'picked', estimated: false });
  const tracker = (midi: number | null) => ({ activeMidi: midi, freq: 0, cents: 0, confidence: midi === null ? 0 : 0.9, onsetTime: 0, bendCents: 0, bending: false });
  const pn = (midi: number, salience = 1) => ({ midi, salience, strength: 1, support: 2 });

  it('single notes come from the fast detector, provisional until the polyphonic detector agrees', () => {
    const f = new HybridFusion();
    expect(f.update([on(57)], tracker(57), null)).toMatchObject([{ midi: 57, origin: 'mono', provisional: true }]);
    expect(f.update([], tracker(57), [pn(57)])).toMatchObject([{ midi: 57, origin: 'mono', provisional: false }]);
  });

  it('a strum switches to the polyphonic set; a single new pick switches back', () => {
    const f = new HybridFusion();
    f.update([], tracker(null), []);
    const chord = f.update([], tracker(null), [pn(48), pn(52, 0.8), pn(55, 0.7)]);
    expect(f.state.chordMode).toBe(true);
    expect(chord.map((n) => n.midi)).toEqual([48, 52, 55]);
    // a ringing chord note missing for one analysis is kept (no flicker)
    expect(f.update([], tracker(null), [pn(48), pn(52, 0.8)]).map((n) => n.midi)).toEqual([48, 52, 55]);
    f.update([on(62)], tracker(62), [pn(48), pn(52, 0.8), pn(62)]);
    expect(f.state.chordMode).toBe(false);
    expect(f.state.notes.map((n) => n.midi)).toEqual([62]);
  });

  it('a re-pick of the same pitch is a new attack', () => {
    const f = new HybridFusion();
    const a = f.update([on(57)], tracker(57), null)[0].attack;
    const b = f.update([{ type: 'noteOff', midi: 57, time: 0, duration: 0 }, on(57)], tracker(57), null)[0].attack;
    expect(b).not.toBe(a);
  });

  it('harmonics of the played note do not start chord mode', () => {
    const f = new HybridFusion();
    f.update([on(60)], tracker(60), [pn(60)]);
    f.update([], tracker(60), [pn(60), pn(72), pn(79, 0.4)]);
    expect(f.state.chordMode).toBe(false);
  });
});
