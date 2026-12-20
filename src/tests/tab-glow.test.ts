import { describe, expect, it } from 'vitest';
import { layoutAsciiTab, playingAt, toAsciiTab, type TabEvent } from '../guitar/TablatureGenerator';
import { buildRingIndex } from '../guitar/TabTiming';
import { renderTab } from '../analysis/TabSynth';

const STD = [40, 45, 50, 55, 59, 64];
const ev = (id: number, start: number, string: number, fret: number, duration = 0.2, articulation?: string): TabEvent =>
  ({ id, midi: STD[string] + fret, string, fret, start, duration, confirmed: false, articulation });

describe('tab highlighting', () => {
  const tab = [ev(1, 0, 0, 5), ev(2, 0.5, 4, 12, 0.2, 'hammer-on'), ev(3, 1, 2, 7), ev(4, 1, 3, 9)];
  it('the layout gives each note the exact column of its number, and the text equals the export', () => {
    const lines = layoutAsciiTab(tab, STD, { tempo: 90 });
    expect(lines.map((l) => l.text).join('\n') + '\n').toBe(toAsciiTab(tab, STD, { tempo: 90 }));
    const found = new Map<number, string>();
    for (const l of lines) for (const n of l.notes) found.set(n.id, l.text.slice(n.col, n.col + n.len));
    expect(Object.fromEntries(found)).toEqual({ 1: '5', 2: '12h', 3: '7', 4: '9' });
  });
  it('a note glows while the tab synth plays it; chord notes glow together', () => {
    expect([...playingAt(tab, 0.1)]).toEqual([1]);
    expect([...playingAt(tab, 0.45)]).toEqual([]); // first note's ring (0.2 + 0.15 s) ended before the next one
    expect([...playingAt(tab, 0.55)]).toEqual([2]);
    expect([...playingAt(tab, 1.05)].sort()).toEqual([3, 4]);
    // a held note on another string keeps sounding (and glowing) under the next note, as in the audio
    expect([...playingAt([ev(1, 0, 0, 5, 2), ev(2, 0.3, 1, 7)], 0.4)].sort()).toEqual([1, 2]);
    // the next note on the same string stops it
    expect([...playingAt([ev(1, 0, 0, 5, 2), ev(2, 0.3, 0, 7)], 0.4)]).toEqual([2]);
    // palm mute rings at most 0.18 s
    expect([...playingAt([ev(1, 0, 0, 5, 1, 'palm-mute')], 0.2)]).toEqual([]);
  });

  it('the glow matches the synth: a note glows exactly when renderTab gives it signal (KI-06)', () => {
    const SR = 8000;
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const notes: TabEvent[] = Array.from({ length: 12 }, (_, i) => {
      const string = Math.floor(rnd() * 6), fret = Math.floor(rnd() * 12);
      // low velocity keeps renderTab below its peak normaliser, so the subtraction below is exact
      return { ...ev(i + 1, Math.round(rnd() * 400) / 100, string, fret, Math.round(rnd() * 120) / 100, rnd() < 0.15 ? 'palm-mute' : undefined), velocity: 0.1 };
    });
    const index = buildRingIndex(notes);
    const rms = (x: Float32Array, a: number, b: number) => {
      let s = 0, n = 0;
      for (let i = Math.max(0, Math.round(a * SR)); i < Math.min(x.length, Math.round(b * SR)); i++, n++) s += x[i] * x[i];
      return n ? Math.sqrt(s / n) : 0;
    };
    for (const span of index.spans) {
      const n = span.note;
      // the note's own signal: it with the note that stops it on its string, minus that note alone
      const next = index.spans.find((s) => s.note.string === n.string && s.note.start > n.start)?.note;
      const pair = renderTab(next ? [n, next] : [n], { sampleRate: SR, duration: 7 });
      const rest = next ? renderTab([next], { sampleRate: SR, duration: 7 }) : new Float32Array(pair.length);
      const own = pair.map((v, i) => v - rest[i]);
      expect(rms(own, n.start, Math.min(span.end, n.start + 0.05))).toBeGreaterThan(1e-3); // audible while glowing
      expect(rms(own, span.end + 0.035, 7)).toBeLessThan(1e-6); // silent once the glow ends (+30 ms release)
      expect(playingAt(index, (n.start + span.end) / 2).has(n.id)).toBe(true);
      expect(playingAt(index, span.end + 0.001).has(n.id)).toBe(false);
    }
  });

  it('per-frame queries are fast and agree with a naive scan on random tabs', () => {
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const big: TabEvent[] = Array.from({ length: 5000 }, (_, i) => ev(i + 1, rnd() * 600, Math.floor(rnd() * 6), Math.floor(rnd() * 15), rnd() * 3));
    const index = buildRingIndex(big);
    const naive = (t: number) => new Set(index.spans.filter((s) => s.note.start <= t && t < s.end).map((s) => s.note.id));
    for (let k = 0; k < 200; k++) {
      const t = rnd() * 600;
      expect([...playingAt(index, t)].sort((a, b) => a - b)).toEqual([...naive(t)].sort((a, b) => a - b));
    }
    const t0 = performance.now();
    for (let k = 0; k < 1000; k++) playingAt(index, (k / 1000) * 600);
    expect((performance.now() - t0) / 1000).toBeLessThan(1); // ms per query
  });
});
