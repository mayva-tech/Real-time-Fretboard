import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { AudioProcessor, classifyConfigChange, type ProcessorConfig } from '../audio/AudioProcessor';
import { rangeFor, effectiveWindow } from '../audio/InstrumentRange';
import { effectiveHighPass } from '../audio/AudioEngine';
import { PolyphonicDetector } from '../audio/PolyphonicDetector';
import { NoteTracker } from '../audio/NoteTracker';
import type { NoteEvent } from '../audio/NoteTracker';
import { synthPluck } from '../audio/ToneGenerator';
import { midiToFreq, midiToNoteName, noteNameToMidi } from '../utils/FrequencyUtils';
import { concat, silence } from './signals';

const SR = 48000;
const HOP = 512;
const tune = (s: string) => s.split(' ').map(noteNameToMidi);
const STANDARD = tune('E2 A2 D3 G3 B3 E4');
const DROP_C = tune('C2 G2 C3 F3 A3 D4');
const B_STD_7 = tune('B1 E2 A2 D3 G3 B3 E4');
const E1_BASS_LIKE = tune('E1 A1 D2 G2 B2 E3'); // baritone/octave-down, reachable via custom tuning (E1 is in the settings list)

function cfg(over: Partial<ProcessorConfig> = {}): ProcessorConfig {
  return { sampleRate: SR, bufferSize: 2048, algorithm: 'mpm', gateDb: -52, clarityThreshold: 0.85, a4: 440, mode: 'mono', ...over };
}

function run(p: AudioProcessor, sig: Float32Array, t0 = 0) {
  const events: NoteEvent[] = [];
  const polys: number[][] = [];
  for (let o = 0; o + HOP <= sig.length; o += HOP) {
    const f = p.push(sig.subarray(o, o + HOP), t0 + (o + HOP) / SR);
    events.push(...f.events);
    if (f.poly) polys.push(f.poly.map((n) => n.midi));
  }
  return { events, polys };
}

const pluck = (midi: number, sec = 1.2, amp = 0.5) => synthPluck(midiToFreq(midi), SR, sec, amp, midi);

describe('dynamic instrument range (Phase 1 §3)', () => {
  it('derives limits from tuning, frets, capo and bend range', () => {
    expect(rangeFor({ tuning: STANDARD, fretCount: 22 })).toMatchObject({ minMidi: 40, maxMidi: 64 + 22 + 3 });
    expect(rangeFor({ tuning: DROP_C, fretCount: 24 })).toMatchObject({ minMidi: 36, maxMidi: 62 + 24 + 3 });
    expect(rangeFor({ tuning: B_STD_7, fretCount: 24 }).minMidi).toBe(35);
    expect(rangeFor({ tuning: STANDARD, fretCount: 22, capo: 3 }).minMidi).toBe(43);
    expect(rangeFor({ tuning: STANDARD, fretCount: 22, bendUpSemis: 0 }).maxMidi).toBe(86);
    // reference pitch moves the frequency limits, not the note limits
    const r432 = rangeFor({ tuning: STANDARD, fretCount: 22, a4: 432 });
    const r440 = rangeFor({ tuning: STANDARD, fretCount: 22, a4: 440 });
    expect(r432.minFreq).toBeLessThan(r440.minFreq);
    expect(r432.minMidi).toBe(r440.minMidi);
  });

  it('the old fixed 40–88 polyphonic range missed Drop C; the configured range finds C2', () => {
    const sig = new Float32Array(SR);
    for (const m of [36, 43, 48]) { // C5 power chord C2 G2 C3
      const p = synthPluck(midiToFreq(m), SR, 1, 0.35, 200 + m);
      for (let k = 0; k < p.length; k++) sig[k] += p[k];
    }
    const detect = (d: PolyphonicDetector) => {
      let res: number[] = [];
      for (let o = 4800; o <= 4800 + 2048 * 3; o += 2048) res = d.detect(sig.subarray(o, o + 8192)).map((n) => n.midi);
      return res;
    };
    const legacy = detect(new PolyphonicDetector({ sampleRate: SR })); // defaults = old fixed range
    const r = rangeFor({ tuning: DROP_C, fretCount: 22 });
    const dynamic = detect(new PolyphonicDetector({ sampleRate: SR, minMidi: r.minMidi, maxMidi: r.maxMidi }));
    console.log(`Drop C power chord — legacy: ${legacy.map((m) => midiToNoteName(m)).join(' ')} · dynamic: ${dynamic.map((m) => midiToNoteName(m)).join(' ')}`);
    expect(legacy).not.toContain(36);
    expect(dynamic).toContain(36);
  });

  it.each([
    ['Drop C low string (C2, 65.4 Hz)', DROP_C, 36],
    ['7-string B standard (B1, 61.7 Hz)', B_STD_7, 35],
    ['E1 custom tuning (41.2 Hz)', E1_BASS_LIKE, 28],
  ])('monophonic pipeline detects %s once the range is configured', (_, tuning, midi) => {
    const range = rangeFor({ tuning, fretCount: 22 });
    const legacy = new AudioProcessor(cfg());
    const dyn = new AudioProcessor(cfg({ range }));
    const sig = concat(silence(2400), pluck(midi, 1.5), silence(SR / 2));
    const legacyOn = run(legacy, sig).events.filter((e) => e.type === 'noteOn').map((e) => e.midi);
    const dynOn = run(dyn, sig).events.filter((e) => e.type === 'noteOn').map((e) => e.midi);
    console.log(`${_}: legacy [${legacyOn.map((m) => midiToNoteName(m))}] · dynamic [${dynOn.map((m) => midiToNoteName(m))}] · window ${dyn.windowSize}`);
    expect(dynOn).toEqual([midi]);
    if (midi < 36) expect(legacyOn).not.toEqual([midi]); // B1 / E1 were below the old fixed 60 Hz floor
  });

  it('detects a bent note above the 24th fret (old fixed 1500 Hz ceiling)', () => {
    const range = rangeFor({ tuning: STANDARD, fretCount: 24 }); // E6 + 3-semitone bend = G6 ≈ 1568 Hz
    const target = 64 + 24 + 3;
    const sig = concat(silence(2400), pluck(target, 1, 0.4), silence(SR / 4));
    const legacy = run(new AudioProcessor(cfg()), sig).events.filter((e) => e.type === 'noteOn').map((e) => e.midi);
    const dyn = run(new AudioProcessor(cfg({ range })), sig).events.filter((e) => e.type === 'noteOn').map((e) => e.midi);
    expect(legacy).not.toContain(target);
    expect(dyn).toEqual([target]);
  });

  it('raises the analysis window only when the lowest string needs it', () => {
    const std = rangeFor({ tuning: STANDARD, fretCount: 22 });
    expect(effectiveWindow(1024, std, 44100, 'mpm')).toBe(1024); // unchanged default behaviour
    expect(effectiveWindow(2048, std, 48000, 'mpm')).toBe(2048);
    const e1 = rangeFor({ tuning: E1_BASS_LIKE, fretCount: 22 });
    expect(effectiveWindow(1024, e1, 48000, 'mpm')).toBe(2048); // 1.5 periods of 41 Hz ≈ 1750 samples
    expect(effectiveWindow(2048, e1, 48000, 'yin')).toBe(4096);
    expect(effectiveWindow(1024, std, 48000, 'yin')).toBe(2048); // YIN needs 2 periods in half the window
  });

  it('caps the high-pass filter below the lowest string', () => {
    expect(effectiveHighPass(60, rangeFor({ tuning: STANDARD, fretCount: 22 }).minFreq)).toBe(60);
    const b1 = rangeFor({ tuning: B_STD_7, fretCount: 22 }).minFreq;
    expect(effectiveHighPass(60, b1)).toBeLessThan(b1);
  });

  it('a running processor picks up a new range (tuning change) in both mono and poly paths', () => {
    const p = new AudioProcessor(cfg({ mode: 'poly' }));
    expect(p.detectorInfo.polyMinMidi).toBe(40);
    p.configure({ range: rangeFor({ tuning: DROP_C, fretCount: 22 }) });
    expect(p.detectorInfo.polyMinMidi).toBe(36);
    expect(p.detectorInfo.minFreq).toBeLessThan(midiToFreq(36));
  });
});

describe('complete reset vs light parameter changes (Phase 1 §6)', () => {
  const fresh = new NoteTracker().debugInternals();

  it('NoteTracker.reset clears every piece of history', () => {
    const p = new AudioProcessor(cfg());
    run(p, concat(pluck(57, 0.4), pluck(60, 0.4))); // note still sounding at the end
    const tracker = (p as unknown as { tracker: NoteTracker }).tracker;
    expect(tracker.debugInternals()).not.toEqual(fresh);
    const off = tracker.reset();
    expect(off.map((e) => e.type)).toEqual(['noteOff']);
    expect(tracker.debugInternals()).toEqual(fresh);
  });

  it('gate / clarity changes keep a sustained note; reference pitch changes release it', () => {
    const p = new AudioProcessor(cfg());
    run(p, pluck(57, 0.5));
    expect(p.configure({ gateDb: -45 })).toEqual([]);
    expect(p.configure({ clarityThreshold: 0.8 })).toEqual([]);
    expect(classifyConfigChange(cfg(), cfg({ gateDb: -40 }))).toBe('light');
    expect(classifyConfigChange(cfg(), cfg({ algorithm: 'yin' }))).toBe('detector');
    expect(classifyConfigChange(cfg(), cfg({ a4: 442 }))).toBe('full');
    expect(classifyConfigChange(cfg(), cfg({ range: rangeFor({ tuning: DROP_C, fretCount: 22 }) }))).toBe('full');
    const ev = p.configure({ a4: 442 });
    expect(ev.map((e) => e.type)).toEqual(['noteOff']);
  });

  it('the note keeps sounding through a gate change mid-note (no re-trigger)', () => {
    const p = new AudioProcessor(cfg());
    const sig = pluck(57, 1.0);
    const half = Math.floor(sig.length / 2 / HOP) * HOP;
    const a = run(p, sig.subarray(0, half));
    p.configure({ gateDb: -48 });
    const b = run(p, sig.subarray(half), half / SR);
    expect(a.events.filter((e) => e.type === 'noteOn')).toHaveLength(1);
    expect(b.events.filter((e) => e.type === 'noteOn')).toHaveLength(0);
  });

  it('processor reset clears ring buffer, polyphonic history and the tracker', () => {
    const p = new AudioProcessor(cfg({ mode: 'poly' }));
    run(p, pluck(45, 0.6));
    p.reset();
    // right after a reset, a short burst cannot reuse stale samples or stale poly history
    const f = p.push(new Float32Array(HOP), 10);
    expect(f.poly).toEqual([]);
    expect(f.tracker.activeMidi).toBeNull();
  });
});

// ---------------------------------------------------------------------------- capture worklet channel selection

const WORKLET = resolve(dirname(fileURLToPath(import.meta.url)), '../../public/worklets/capture-processor.js');

function loadWorklet(channel: unknown) {
  let Proc: new (o: unknown) => { process(i: Float32Array[][]): boolean; port: { onmessage: ((e: { data: unknown }) => void) | null; postMessage(m: unknown): void } };
  const ctx = {
    currentTime: 0,
    sampleRate: SR,
    AudioWorkletProcessor: class { port = { onmessage: null, postMessage: (m: unknown) => infos.push(m) }; },
    registerProcessor: (_: string, c: typeof Proc) => (Proc = c),
  };
  const infos: unknown[] = [];
  runInNewContext(readFileSync(WORKLET, 'utf8'), ctx);
  const proc = new Proc!({ processorOptions: { hop: 128, channel } });
  const hops: Float32Array[] = [];
  proc.port.onmessage!({ data: { type: 'port', port: { postMessage: (m: { samples: Float32Array }) => hops.push(m.samples) } } });
  return { proc, ctx, hops, infos };
}

const block = (amp: number) => Float32Array.from({ length: 128 }, (_, i) => amp * Math.sin(i / 3));

describe('input channel selection (Phase 1 §8)', () => {
  it('auto mode does not jump to another channel while a note sustains on the current one', () => {
    const { proc, ctx, hops } = loadWorklet('auto');
    // guitar on channel 0, sustaining
    for (let i = 0; i < 40; i++) proc.process([[block(0.2), block(0)]]);
    // a short loud burst on channel 1 (another instrument, 100 ms)
    for (let i = 0; i < 37; i++) {
      ctx.currentTime += 128 / SR;
      proc.process([[block(0.2), block(0.9)]]);
    }
    expect(Math.abs(hops.at(-1)![10] - block(0.2)[10])).toBeLessThan(1e-6); // still channel 0
  });

  it('auto mode follows the guitar when the current channel is silent', () => {
    const { proc, hops } = loadWorklet('auto');
    for (let i = 0; i < 5; i++) proc.process([[block(0), block(0.3)]]);
    expect(Math.abs(hops.at(-1)![10] - block(0.3)[10])).toBeLessThan(1e-6);
  });

  it('fixed channel and stereo mix', () => {
    const right = loadWorklet(1);
    right.proc.process([[block(0.5), block(0.1)]]);
    expect(right.hops[0][10]).toBeCloseTo(block(0.1)[10], 6);
    expect(right.infos).toContainEqual({ type: 'channel-info', count: 2, active: 1 });
    const mix = loadWorklet('mix');
    mix.proc.process([[block(0.5), block(0.1)]]);
    expect(mix.hops[0][10]).toBeCloseTo((block(0.5)[10] + block(0.1)[10]) / 2, 6);
    const missing = loadWorklet(5); // not present on a 2-channel input → channel 0
    missing.proc.process([[block(0.5), block(0.1)]]);
    expect(missing.hops[0][10]).toBeCloseTo(block(0.5)[10], 6);
  });
});
