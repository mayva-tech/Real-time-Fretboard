import { describe, expect, it } from 'vitest';
import { ampTone, renderTab } from '../analysis/TabSynth';
import type { TabEvent } from '../guitar/TablatureGenerator';

const SR = 48000;
const STD = [40, 45, 50, 55, 59, 64];
const ev = (id: number, start: number, string: number, fret: number): TabEvent =>
  ({ id, midi: STD[string] + fret, string, fret, start, duration: 0.5, confirmed: false, articulation: 'picked', velocity: 0.6 });
const rms = (x: Float32Array, a = 0, b = x.length / SR) => { let e = 0; const i0 = Math.round(a * SR), i1 = Math.round(b * SR); for (let i = i0; i < i1; i++) e += x[i] * x[i]; return Math.sqrt(e / Math.max(1, i1 - i0)); };
/** energy of the upper harmonics (4–16) against the lowest three */
function harmonicRatio(x: Float32Array, f: number, a: number, b: number): number {
  const i0 = Math.round(a * SR), i1 = Math.round(b * SR);
  const mag = (k: number) => { let re = 0, im = 0; for (let i = i0; i < i1; i++) { const w = (2 * Math.PI * k * f * i) / SR; re += x[i] * Math.cos(w); im += x[i] * Math.sin(w); } return re * re + im * im; };
  let lo = 0, up = 0;
  for (let k = 1; k <= 3; k++) lo += mag(k);
  for (let k = 4; k <= 16; k++) up += mag(k);
  return up / lo;
}

describe('distortion for tab playback', () => {
  const tab = [ev(1, 0, 1, 2), ev(2, 0.5, 2, 2), ev(3, 1.0, 1, 5)];
  it('blues adds harmonics and metal far more, at about the clean level', () => {
    const clean = renderTab(tab, { sampleRate: SR, duration: 2.5 });
    const blues = renderTab(tab, { sampleRate: SR, duration: 2.5, tone: 'blues' });
    const metal = renderTab(tab, { sampleRate: SR, duration: 2.5, tone: 'metal' });
    // a sustained note late in its life: the clean pluck has become nearly a sine, the amp keeps it rich
    const f = 440 * Math.pow(2, (STD[1] + 5 - 69) / 12);
    const hc = harmonicRatio(clean, f, 1.1, 1.4), hb = harmonicRatio(blues, f, 1.1, 1.4), hm = harmonicRatio(metal, f, 1.1, 1.4);
    expect(hb).toBeGreaterThan(1.3 * hc); // overdrive: richer, still touch-sensitive
    expect(hm).toBeGreaterThan(2 * hb); // high gain: far more upper harmonics
    for (const x of [blues, metal]) {
      expect(rms(x) / rms(clean)).toBeGreaterThan(0.5);
      expect(rms(x) / rms(clean)).toBeLessThan(1.2);
    }
  });
  it('distortion sustains: the note stays loud longer than clean', () => {
    const one = [ev(1, 0, 1, 2)];
    one[0].duration = 2;
    const clean = renderTab(one, { sampleRate: SR, duration: 2.5 });
    const metal = renderTab(one, { sampleRate: SR, duration: 2.5, tone: 'metal' });
    const decay = (x: Float32Array) => rms(x, 1.2, 1.5) / rms(x, 0.05, 0.35);
    expect(decay(metal)).toBeGreaterThan(1.5 * decay(clean));
  });
  it('silence stays silent and clean is untouched', () => {
    const z = new Float32Array(1000);
    ampTone(z, SR, 'metal');
    expect(z.every((v) => v === 0)).toBe(true);
    const a = renderTab(tab, { sampleRate: SR, duration: 2 }), b = renderTab(tab, { sampleRate: SR, duration: 2, tone: 'clean' });
    expect(b).toEqual(a);
  });
});
