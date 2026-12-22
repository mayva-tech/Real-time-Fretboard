import { describe, expect, it } from 'vitest';
import { buildMix } from '../benchmarks/mixBenchmark';
import { analyzeRecording } from '../analysis/OfflineAnalyzer';
import { buildPerformance, scoreDetections, SR } from '../benchmarks/soloBenchmark';
import { panFocus, pickChannel } from '../analysis/GuitarFocus';

const opts = { sampleRate: SR, tuning: [40, 45, 50, 55, 59, 64], fretCount: 22, capo: 0, a4: 440, profile: 'distorted' as const, mode: 'mono' as const };
const f1 = (s: { tp: number; falsePositives: number; notes: number }) => (2 * s.tp) / (2 * s.tp + s.falsePositives + s.notes - s.tp);

describe('guitar focus in a full-band mix', () => {
  it('finds a guitar panned left or right and transcribes it far better than the whole mix', async () => {
    for (const pan of [-0.6, 0.8]) {
      const m = buildMix(undefined, { pan });
      const mid = pickChannel(m.left, m.right, 'mid');
      const pf = await panFocus(m.left, m.right, SR);
      expect(Math.sign(pf.pan)).toBe(Math.sign(pan));
      const det = async (x: Float32Array) => (await analyzeRecording(x, opts)).notes.map((n) => ({ midi: n.midi, on: n.start, off: n.end }));
      const before = scoreDetections(m.truth, await det(mid));
      const after = scoreDetections(m.truth, await det(pf.signal));
      expect(f1(after)).toBeGreaterThan(f1(before) + 0.25);
    }
  }, 120000);
  it('keeps the centre when nothing is panned (no gain, no loss) and leaves a lone guitar alone', async () => {
    const m = buildMix(undefined, { pan: 0 });
    expect(Math.abs((await panFocus(m.left, m.right, SR)).pan)).toBeLessThan(0.1);
    const solo = buildMix(undefined, { parts: [] });
    const pf = await panFocus(solo.left, solo.right, SR);
    const a = scoreDetections(solo.truth, (await analyzeRecording(pickChannel(solo.left, solo.right, 'mid'), opts)).notes.map((n) => ({ midi: n.midi, on: n.start, off: n.end })));
    const b = scoreDetections(solo.truth, (await analyzeRecording(pf.signal, opts)).notes.map((n) => ({ midi: n.midi, on: n.start, off: n.end })));
    expect(b.tp).toBeGreaterThanOrEqual(a.tp - 1);
  }, 120000);
});

describe('no false bends', () => {
  it('phrases without bends are not marked as bends (the tracker hand-over is not a bend)', async () => {
    for (const p of ['pentatonic', 'legato', 'chromatic'] as const) {
      const { signal } = buildPerformance(p, 96, 2, 'clean', 1);
      const r = await analyzeRecording(signal, { ...opts, profile: 'clean' });
      expect(r.notes.filter((n) => n.articulation === 'bend')).toHaveLength(0);
    }
  }, 60000);
});
