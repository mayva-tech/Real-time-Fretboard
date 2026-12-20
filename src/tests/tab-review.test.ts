import { describe, expect, it } from 'vitest';
import { renderTab, soundingTabAt } from '../analysis/TabSynth';
import { computeMarkers } from '../guitar/FretboardModel';
import { pickModelSettings } from '../hooks/useFretboard';
import { DEFAULT_SETTINGS } from '../store/AppStore';
import { buildPitchMap, reviewTab } from '../analysis/TabReview';
import { reviewCases, runReviewCase, sumReview } from '../benchmarks/reviewBenchmark';
import { synthPluck } from '../audio/ToneGenerator';
import { midiToFreq } from '../utils/FrequencyUtils';
import { DEFAULT_HAND_SPAN } from '../guitar/PositionTracker';
import { stretchPairs } from '../guitar/Playability';
import type { TabEvent } from '../guitar/TablatureGenerator';

const SR = 48000;
const STD = [40, 45, 50, 55, 59, 64];
const ev = (id: number, start: number, string: number, fret: number, duration = 0.4, extra: Partial<TabEvent> = {}): TabEvent =>
  ({ id, midi: STD[string] + fret, string, fret, start, duration, confirmed: false, ...extra });
const rms = (x: Float32Array, a: number, b: number) => { let s = 0; for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, Math.round((b - a) * SR))); };

describe('tab playback synth', () => {
  it('renders each note at its time, within full scale', () => {
    const pcm = renderTab([ev(1, 0.5, 2, 7), ev(2, 1.5, 3, 5)], { sampleRate: SR, duration: 3 });
    expect(pcm.length).toBe(3 * SR);
    expect(rms(pcm, 0, 0.45)).toBe(0);
    expect(rms(pcm, 0.5, 0.7)).toBeGreaterThan(0.01);
    expect(rms(pcm, 1.5, 1.7)).toBeGreaterThan(0.01);
    expect(pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeLessThanOrEqual(0.95 + 1e-6);
  });
  it('a string sounds one note: the next note on the same string stops the previous one', () => {
    const one = renderTab([ev(1, 0, 2, 7, 2)], { sampleRate: SR, duration: 2 });
    const cut = renderTab([ev(1, 0, 2, 7, 2), ev(2, 0.3, 2, 9, 0.05)], { sampleRate: SR, duration: 2, maxRing: 0.4 });
    expect(rms(one, 1, 1.5)).toBeGreaterThan(0.001);
    expect(rms(cut, 1, 1.5)).toBe(0); // first note stopped at 0.3 s, second rang at most 0.4 s
  });
  it('soundingTabAt lights the exact tab position while the note rings (and stops with the next note on that string)', () => {
    const tab = [ev(1, 0, 2, 7, 0.05), ev(2, 0.4, 2, 9, 0.05), ev(3, 0.1, 3, 5, 0.2)];
    expect(soundingTabAt(tab, 0.1).map((n) => n.id).sort()).toEqual([1, 3]);
    expect(soundingTabAt(tab, 0.2).map((n) => n.id).sort()).toEqual([1, 3]); // short detection still rings ≥0.25 s
    expect(soundingTabAt(tab, 0.3).map((n) => n.id)).toEqual([3]); // note 1 finished its min ring
    expect(soundingTabAt(tab, 0.45).map((n) => n.id)).toEqual([2]); // note 1 would still be cut by note 2 on string 2
    expect(soundingTabAt(tab, 1.0)).toEqual([]);
    const toActive = (n: TabEvent) => ({
      id: n.id, midi: n.midi, freq: 0, cents: 0, confidence: 1, start: 0, source: 'live' as const,
      ...(n.confirmed ? { string: n.string, fret: n.fret } : {}),
      estimate: { string: n.string, fret: n.fret, probability: 0.5, alternatives: [] },
    });
    const s = pickModelSettings(DEFAULT_SETTINGS);
    const markers = computeMarkers({ s, active: soundingTabAt(tab, 0.1).map(toActive), modeOverride: 'smart' }).filter((m) => m.kind === 'live');
    expect(markers.map((m) => `${m.string}:${m.fret}`).sort()).toEqual(['2:7', '3:5']);
    // audio-estimated tab positions must never render as confirmed (honesty rule 1)
    expect(markers.every((m) => m.estimated && !m.confirmed)).toBe(true);
    const midi = computeMarkers({ s, active: [toActive({ ...tab[0], confirmed: true })], modeOverride: 'smart' }).filter((m) => m.kind === 'live');
    expect(midi.map((m) => [`${m.string}:${m.fret}`, m.confirmed])).toEqual([['2:7', true]]);
  });
});

describe('tab review against the recording', () => {
  it('the pitch map peaks at the played note', async () => {
    const map = await buildPitchMap(synthPluck(midiToFreq(57), SR, 1, 0.5), SR);
    const row = map.harm[10];
    let best = 0;
    row.forEach((v, k) => { if (v > row[best]) best = k; });
    expect(map.lo + best).toBe(57);
  });
  it('fixes octave and semitone errors and removes extra notes in a solo without harming correct notes', async () => {
    const scores = [];
    for (const c of reviewCases().filter((x) => !x.band)) for (const seed of [1, 2]) scores.push((await runReviewCase(c, seed)).score);
    const s = sumReview(scores);
    expect(s.fixed / s.wrong).toBeGreaterThan(0.65);
    expect(s.removedExtra / Math.max(1, s.extra)).toBeGreaterThan(0.6);
    expect(s.damaged).toBe(0);
    expect(s.agreementAfter).toBeGreaterThan(s.agreementBefore);
  }, 60000);
  it('with a band underneath it still helps and rarely harms', async () => {
    const scores = [];
    for (const c of reviewCases().filter((x) => x.band)) for (const seed of [1, 2]) scores.push((await runReviewCase(c, seed)).score);
    const s = sumReview(scores);
    expect(s.fixed / s.wrong).toBeGreaterThan(0.3);
    expect(s.damaged / s.notes).toBeLessThan(0.01);
  }, 60000);
  it('never changes MIDI-confirmed or edited notes, keeps positions consistent and within the hand span', async () => {
    const { result } = await runReviewCase({ pattern: 'pentatonic', bpm: 90, perBeat: 2, condition: 'clean', band: false });
    for (const n of result.tab) expect(STD[n.string] + n.fret).toBe(n.midi);
    const moved = result.tab.filter((n) => n.reviewed === 'octave' || n.reviewed === 'semitone');
    expect(moved.length).toBeGreaterThan(0);
    const tabNotes = result.tab.map((n) => ({ time: n.start, string: n.string, fret: n.fret }));
    const pairs = stretchPairs(tabNotes, DEFAULT_HAND_SPAN);
    const movedIdx = new Set(result.tab.flatMap((n, i) => (moved.includes(n) ? [i] : [])));
    expect(pairs.filter(([a, b]) => movedIdx.has(a) || movedIdx.has(b))).toHaveLength(0);
    // a wrong note marked edited (or MIDI) is left alone
    const sig = synthPluck(midiToFreq(57), SR, 1.5, 0.5);
    const map = await buildPitchMap(new Float32Array([...new Float32Array(SR / 2), ...sig]), SR);
    const wrong = [ev(1, 0.5, 2, 7 - 12 + 12, 0.5, { midi: 45, string: 1, fret: 0, edited: true }), ev(2, 0.5, 0, 5, 0.5, { midi: 45, confirmed: true })];
    const r = reviewTab(map, wrong, { tuning: STD, fretCount: 22, capo: 0, span: DEFAULT_HAND_SPAN });
    expect(r.tab.map((n) => n.midi)).toEqual([45, 45]);
    const free = reviewTab(map, [ev(3, 0.5, 0, 5, 0.5)], { tuning: STD, fretCount: 22, capo: 0, span: DEFAULT_HAND_SPAN });
    expect(free.tab[0].midi).toBe(57); // the same error is fixed when the note is an estimate
    expect(free.passes.length).toBeGreaterThanOrEqual(2); // a second pass confirms nothing is left to change
  }, 60000);
  it('leaves bent notes unmoved and long enough to play the contour (KI-28)', async () => {
    const contour = Array.from({ length: 50 }, (_, i) => Math.min(200, i * 8));
    const n = ev(1, 0.1, 2, 7, 1.2, { articulation: 'bend', pitchCents: contour, bendCents: 200 });
    const pcm = renderTab([n], { sampleRate: SR, duration: 1.6 });
    const map = await buildPitchMap(pcm, SR);
    const { tab } = reviewTab(map, [n], { tuning: STD, fretCount: 22, capo: 0, span: DEFAULT_HAND_SPAN });
    expect(tab).toHaveLength(1);
    expect(tab[0].midi).toBe(n.midi);
    expect(tab[0].duration).toBeGreaterThanOrEqual(0.8 * n.duration);
    const played = renderTab(tab, { sampleRate: SR, duration: 1.6 });
    const s0 = Math.round(1.0 * SR), nn = 2400, lo = Math.round(SR / 900), hi = Math.round(SR / 100);
    const r: number[] = [];
    for (let lag = lo; lag <= hi; lag++) {
      let c = 0, e = 1e-12;
      for (let i = 0; i < nn; i++) { c += played[s0 + i] * played[s0 + i + lag]; e += played[s0 + i + lag] ** 2; }
      r.push(c / Math.sqrt(e));
    }
    const max = Math.max(...r);
    let hz = 0;
    for (let i = 1; i < r.length - 1; i++) if (r[i] >= 0.95 * max && r[i] >= r[i - 1] && r[i] >= r[i + 1]) {
      const d = (r[i - 1] - r[i + 1]) / (2 * (r[i - 1] - 2 * r[i] + r[i + 1]) || 1);
      hz = SR / (lo + i + d);
      break;
    }
    const cents = 1200 * Math.log2(hz / midiToFreq(n.midi));
    expect(Math.abs(cents - 200)).toBeLessThan(35);
  });
});
