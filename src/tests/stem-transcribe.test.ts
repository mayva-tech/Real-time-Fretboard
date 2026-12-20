import { describe, expect, it } from 'vitest';
import { toTabEvents } from '../analysis/OfflineAnalyzer';
import { buildPerformance, scoreDetections, SR } from '../benchmarks/soloBenchmark';
import { midiToFreq } from '../utils/FrequencyUtils';
import { guitarTone } from './signals';
import {
  engineFor, mixToMono, rmsDb, shiftNotes, sliceSeconds, SILENCE_DB, tagNotes,
  transcribeBlocked, transcribeSignal,
} from '../studio/StemTranscribe';

const STD = [40, 45, 50, 55, 59, 64];
const OPTS = { sampleRate: SR, tuning: STD, fretCount: 22, capo: 0, a4: 440, profile: 'clean' as const, mode: 'mono' as const };

function add(a: Float32Array, b: Float32Array, gb = 1): Float32Array {
  const n = Math.max(a.length, b.length);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (a[i] ?? 0) + (b[i] ?? 0) * gb;
  return out;
}

describe('stem transcription helpers', () => {
  it('mixes channels, slices a range, and reports silence', () => {
    const L = new Float32Array([1, 1, 1, 1]);
    const R = new Float32Array([-1, -1, -1, -1]);
    expect([...mixToMono([L, R])]).toEqual([0, 0, 0, 0]);
    const x = new Float32Array(SR);
    x[Math.floor(0.5 * SR)] = 1;
    const cut = sliceSeconds(x, SR, [0.4, 0.6]);
    expect(cut.offset).toBeCloseTo(0.4, 5);
    expect(cut.signal.length).toBeCloseTo(0.2 * SR, -2);
    expect(rmsDb(new Float32Array(1000))).toBeLessThan(SILENCE_DB);
  });

  it('refuses an absent guitar stem and near-silence, not a present stem', () => {
    expect(transcribeBlocked('absent', -10)).toMatch(/empty/);
    expect(transcribeBlocked('present', -60)).toMatch(/quiet/);
    expect(transcribeBlocked('present', -20)).toBeNull();
    expect(transcribeBlocked('weak', -20)).toBeNull();
    expect(transcribeBlocked(undefined, -20)).toBeNull();
  });

  it('tags notes with stem and engine; toTabEvents keeps them; a section offset shifts times', () => {
    expect(engineFor('mono', 'mpm')).toBe('mpm-mono');
    expect(engineFor('mono', 'yin')).toBe('yin-mono');
    expect(engineFor('poly')).toBe('poly');
    const tagged = tagNotes([{ id: 1, midi: 57, start: 0.2, end: 0.5, velocity: 0.5, confidence: 0.9, articulation: 'picked', bendCents: 0, vibrato: false, string: 2, fret: 7, positionScore: 0.6 }], 'guitar', 'mpm-mono');
    expect(tagged[0]).toMatchObject({ sourceStem: 'guitar', engine: 'mpm-mono' });
    const tab = toTabEvents(shiftNotes(tagged, 1.5));
    expect(tab[0]).toMatchObject({ start: 1.7, sourceStem: 'guitar', engine: 'mpm-mono', confirmed: false, source: 'file' });
  });
});

describe('transcribe the guitar part, not the mix (gate for defaulting to the stem)', () => {
  it('a competing guitar-range line in the mix hurts F1; the isolated guitar recovers it', async () => {
    const { signal: guitar, truth } = buildPerformance('pentatonic', 80, 2, 'clean');
    const distractor = new Float32Array(guitar.length);
    const hop = Math.round(0.25 * SR);
    for (let k = 0, midi = 54; k < 8; k++, midi += k % 2 ? -1 : 2) {
      const tone = guitarTone(midiToFreq(midi), SR, hop, { amp: 0.35 });
      distractor.set(tone, Math.min(guitar.length - hop, k * hop));
    }
    const mix = add(guitar, distractor, 1);
    const stem = await transcribeSignal(guitar, { ...OPTS, sourceStem: 'guitar' });
    const mixed = await transcribeSignal(mix, { ...OPTS, sourceStem: 'mix' });
    const stemSc = scoreDetections(truth, stem.result.notes.map((n) => ({ midi: n.midi, on: n.start, off: n.end })));
    const mixSc = scoreDetections(truth, mixed.result.notes.map((n) => ({ midi: n.midi, on: n.start, off: n.end })));
    expect(stem.result.notes[0]?.sourceStem).toBe('guitar');
    expect(stemSc.f1).toBeGreaterThanOrEqual(0.7);
    expect(stemSc.f1).toBeGreaterThan(mixSc.f1);
  }, 30_000);

  it('does not invent confirmed fingerings', async () => {
    const { signal } = buildPerformance('pentatonic', 80, 2, 'clean');
    const { tab } = await transcribeSignal(signal, { ...OPTS, sourceStem: 'guitar' });
    expect(tab.length).toBeGreaterThan(0);
    expect(tab.every((n) => n.confirmed === false && n.source === 'file' && n.sourceStem === 'guitar')).toBe(true);
  }, 20_000);
});
