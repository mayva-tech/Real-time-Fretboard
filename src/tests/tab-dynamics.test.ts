import { describe, expect, it } from 'vitest';
import { analyzeRecording, toTabEvents } from '../analysis/OfflineAnalyzer';
import { noteDynamics, renderTab } from '../analysis/TabSynth';
import { buildPalmMuteRiff, PM_RIFFS } from '../benchmarks/palmMuteBenchmark';
import { buildPerformance, PATTERN_NAMES, SR } from '../benchmarks/soloBenchmark';
import { toAsciiTab, type TabEvent } from '../guitar/TablatureGenerator';

const STD = [40, 45, 50, 55, 59, 64];
const base = { sampleRate: SR, a4: 440, tuning: STD, fretCount: 22, capo: 0, mode: 'mono' as const };
const ev = (id: number, start: number, string: number, fret: number, x: Partial<TabEvent> = {}): TabEvent =>
  ({ id, midi: STD[string] + fret, string, fret, start, duration: 0.2, confirmed: false, articulation: 'picked', velocity: 0.6, ...x });
const rms = (x: Float32Array, a: number, b: number) => {
  let e = 0; const i0 = Math.round(a * SR), i1 = Math.round(b * SR);
  for (let i = i0; i < i1; i++) e += x[i] * x[i];
  return Math.sqrt(e / Math.max(1, i1 - i0));
};

describe('palm mutes and accents from the recording', () => {
  it('finds palm-muted notes in riffs (clean and distorted) and almost never marks ringing notes', async () => {
    for (const cond of ['clean', 'distorted'] as const) {
      let tp = 0, fp = 0, fn = 0, ringing = 0, falsePm = 0;
      for (let riff = 0; riff < PM_RIFFS; riff++) {
        const { signal, truth } = buildPalmMuteRiff(riff, cond, 1);
        const r = await analyzeRecording(signal, { ...base, profile: cond });
        const used = new Set<number>();
        for (const n of r.notes) {
          const t = truth.findIndex((x, k) => !used.has(k) && x.midi === n.midi && Math.abs(x.onset - n.start) < 0.13);
          if (t < 0) continue;
          used.add(t);
          const pm = n.articulation === 'palm-mute';
          if (pm && truth[t].muted) tp++; else if (pm) fp++; else if (truth[t].muted) fn++;
        }
      }
      for (const pat of PATTERN_NAMES) {
        const r = await analyzeRecording(buildPerformance(pat, 96, 2, cond).signal, { ...base, profile: cond });
        ringing += r.notes.length;
        falsePm += r.notes.filter((n) => n.articulation === 'palm-mute').length;
      }
      expect(tp / (tp + fp)).toBeGreaterThan(0.9);
      expect(tp / (tp + fn)).toBeGreaterThan(0.7);
      expect(falsePm / ringing).toBeLessThan(0.03);
    }
  }, 120000);

  it('accents reach the tab', async () => {
    const { signal } = buildPalmMuteRiff(0, 'clean', 1);
    const tab = toTabEvents((await analyzeRecording(signal, { ...base, profile: 'clean' })).notes);
    expect(tab.some((t) => t.accent)).toBe(true);
    expect(tab.some((t) => t.articulation === 'palm-mute')).toBe(true);
  }, 60000);
});

describe('expressive tab playback', () => {
  it('accented and harder-picked notes are louder; plain rendering is unchanged by it', () => {
    const tab = [ev(1, 0, 3, 5, { velocity: 0.4 }), ev(2, 0.25, 3, 7, { velocity: 0.5 }), ev(3, 0.5, 4, 5, { velocity: 0.45, accent: true }), ev(4, 0.75, 4, 8, { velocity: 0.42 })];
    const d = noteDynamics(tab);
    expect(d[2].gain).toBeGreaterThan(d[0].gain * 1.2);
    expect(d[1].gain).toBeGreaterThan(d[3].gain);
    const x = renderTab(tab, { sampleRate: SR, duration: 3 });
    expect(rms(x, 0.5, 0.6)).toBeGreaterThan(rms(x, 0.0, 0.1));
  });

  it('the last note of a phrase rings out instead of stopping at its detected end', () => {
    const tab = [ev(1, 0, 3, 5), ev(2, 0.25, 3, 7)];
    const expressive = renderTab(tab, { sampleRate: SR, duration: 3 });
    const plain = renderTab(tab, { sampleRate: SR, duration: 3, expressive: false });
    expect(rms(expressive, 1.0, 1.4)).toBeGreaterThan(0.001);
    expect(rms(plain, 1.0, 1.4)).toBe(0);
  });

  it('a palm-muted note is short and dark', () => {
    const m = renderTab([ev(1, 0, 0, 3, { articulation: 'palm-mute' })], { sampleRate: SR, duration: 1 });
    const o = renderTab([ev(1, 0, 0, 3)], { sampleRate: SR, duration: 1 });
    expect(rms(m, 0.3, 0.5)).toBeLessThan(0.1 * rms(o, 0.3, 0.5));
  });

  it('the tab shows P.M. runs and accents above the strings', () => {
    const t = [ev(1, 0, 0, 0, { articulation: 'palm-mute' }), ev(2, 0.25, 0, 0, { articulation: 'palm-mute' }), ev(3, 0.5, 0, 3, { accent: true })];
    const lines = toAsciiTab(t, STD, { tempo: 120 }).split('\n');
    const row = lines.find((l) => /^\s+PM/.test(l))!;
    expect(row).toMatch(/^ {2}PM-+ *>/);
    const eRow = lines.find((l) => l.startsWith('E|') && l.includes('3'))!;
    expect(eRow.indexOf('3')).toBe(row.indexOf('>'));
  });
});
