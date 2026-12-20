import { describe, expect, it } from 'vitest';
import { renderTab, techniqueCents } from '../analysis/TabSynth';
import { analyzeRecording, toTabEvents } from '../analysis/OfflineAnalyzer';
import { ContourRecorder, contourTechnique, PITCH_STEP } from '../guitar/PitchContour';
import type { TabEvent } from '../guitar/TablatureGenerator';

const SR = 48000;
const STD = [40, 45, 50, 55, 59, 64];
const note = (extra: Partial<TabEvent> = {}): TabEvent => ({ id: 1, midi: 57, string: 2, fret: 7, start: 0.1, duration: 1.2, confirmed: false, velocity: 0.7, ...extra });

/** Pitch (Hz) by autocorrelation in [t, t+0.05] s. */
function pitchAt(x: Float32Array, t: number): number {
  const s0 = Math.round(t * SR), n = 2400;
  const lo = Math.round(SR / 900), hi = Math.round(SR / 100);
  const r: number[] = [];
  for (let lag = lo; lag <= hi; lag++) {
    let c = 0, e = 1e-12;
    for (let i = 0; i < n; i++) { c += x[s0 + i] * x[s0 + i + lag]; e += x[s0 + i + lag] ** 2; }
    r.push(c / Math.sqrt(e));
  }
  const max = Math.max(...r);
  // first local maximum close to the best one (avoids octave-low lags), refined by a parabola
  for (let i = 1; i < r.length - 1; i++) if (r[i] >= 0.95 * max && r[i] >= r[i - 1] && r[i] >= r[i + 1]) {
    const d = (r[i - 1] - r[i + 1]) / (2 * (r[i - 1] - 2 * r[i] + r[i + 1]) || 1);
    return SR / (lo + i + d);
  }
  return 0;
}
const cents = (f: number, midi: number) => 1200 * Math.log2(f / (440 * 2 ** ((midi - 69) / 12)));
const rms = (x: Float32Array, a: number, b: number) => { let s = 0; for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) s += x[i] ** 2; return Math.sqrt(s / Math.round((b - a) * SR)); };

describe('tab playback techniques', () => {
  it('a plain note keeps its pitch', () => {
    const x = renderTab([note()], { sampleRate: SR, duration: 1.5 });
    expect(Math.abs(cents(pitchAt(x, 0.6), 57))).toBeLessThan(15);
  });
  it('a bend rises to the measured amount (or a whole tone) and is held', () => {
    const x = renderTab([note({ articulation: 'bend', bendCents: 100 })], { sampleRate: SR, duration: 1.5 });
    expect(Math.abs(cents(pitchAt(x, 0.11), 57))).toBeLessThan(25);
    expect(Math.abs(cents(pitchAt(x, 0.7), 57) - 100)).toBeLessThan(20);
    const y = renderTab([note({ articulation: 'bend' })], { sampleRate: SR, duration: 1.5 });
    expect(Math.abs(cents(pitchAt(y, 0.7), 57) - 200)).toBeLessThan(20);
  });
  it('vibrato swings around the note', () => {
    const x = renderTab([note({ articulation: 'vibrato' })], { sampleRate: SR, duration: 1.5 });
    const c = [0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75].map((t) => cents(pitchAt(x, t), 57));
    expect(Math.max(...c) - Math.min(...c)).toBeGreaterThan(35);
    expect(Math.abs(c.reduce((a, b) => a + b, 0) / c.length)).toBeLessThan(15);
  });
  it('a measured contour is played as detected (bend and release)', () => {
    const contour = Array.from({ length: 60 }, (_, i) => (i < 10 ? 0 : i < 30 ? 200 : i < 40 ? 200 - (i - 30) * 20 : 0));
    const x = renderTab([note({ articulation: 'bend', pitchCents: contour })], { sampleRate: SR, duration: 1.5 });
    expect(Math.abs(cents(pitchAt(x, 0.1 + 25 * PITCH_STEP), 57) - 200)).toBeLessThan(25);
    expect(Math.abs(cents(pitchAt(x, 0.1 + 50 * PITCH_STEP), 57))).toBeLessThan(25);
  });
  it('a bend edited to picked plays the written pitch (KI-29)', () => {
    const contour = Array.from({ length: 40 }, () => 200);
    const x = renderTab([note({ articulation: 'picked', pitchCents: contour, bendCents: 200 })], { sampleRate: SR, duration: 1.5 });
    expect(Math.abs(cents(pitchAt(x, 0.7), 57))).toBeLessThan(15);
  });
  it('a slide glides in from the previous note on the string; legato has no pick attack', () => {
    const prev = note({ id: 1, midi: 55, fret: 5, start: 0.1, duration: 0.3 });
    const slide = note({ id: 2, start: 0.4, articulation: 'slide' });
    expect(techniqueCents(slide, 0, 55)).toBe(-200);
    expect(techniqueCents(slide, 0.3, 55)).toBe(0);
    const picked = renderTab([note({ start: 0 })], { sampleRate: SR, duration: 1 });
    const hammer = renderTab([note({ start: 0, articulation: 'hammer-on' })], { sampleRate: SR, duration: 1 });
    expect(rms(hammer, 0, 0.003)).toBeLessThan(rms(picked, 0, 0.003) * 0.5);
    expect(renderTab([prev, slide], { sampleRate: SR, duration: 2 }).length).toBe(2 * SR);
  });
  it('palm mute dies away fast; a harmonic rings almost pure', () => {
    const mute = renderTab([note({ articulation: 'palm-mute' })], { sampleRate: SR, duration: 1.5 });
    const open = renderTab([note()], { sampleRate: SR, duration: 1.5 });
    expect(rms(mute, 0.35, 0.6)).toBeLessThan(rms(open, 0.35, 0.6) * 0.1);
    const harm = renderTab([note({ articulation: 'harmonic' })], { sampleRate: SR, duration: 1.5 });
    expect(rms(harm, 1, 1.2)).toBeGreaterThan(0.01);
    expect(Math.abs(cents(pitchAt(harm, 0.5), 57))).toBeLessThan(15);
  });
});

describe('pitch contours', () => {
  it('records medians per step and recognises bends and vibrato', () => {
    const r = new ContourRecorder(0);
    for (let t = 0; t < 0.6; t += 0.005) r.push(t, t < 0.2 ? 0 : 180);
    const c = r.finish()!;
    expect(c.length).toBe(30);
    expect(contourTechnique(c)).toBe('bend');
    const v = new ContourRecorder(0);
    for (let t = 0; t < 1; t += 0.005) v.push(t, 30 * Math.sin(2 * Math.PI * 5 * t));
    expect(contourTechnique(v.finish())).toBe('vibrato');
    const flat = new ContourRecorder(0);
    for (let t = 0; t < 1; t += 0.005) flat.push(t, 2);
    expect(flat.finish()).toBeUndefined(); // steady: no contour stored
  });
  it('recording analysis keeps the bend of a bent note, so the tab plays it back bent', async () => {
    const rise = Array.from({ length: 70 }, (_, i) => Math.round(200 * Math.min(1, Math.max(0, (i - 5) / 15))));
    const played = renderTab([note({ start: 0.2, duration: 1.4, articulation: 'bend', pitchCents: rise })], { sampleRate: SR, duration: 2.2 });
    const r = await analyzeRecording(played, { sampleRate: SR, tuning: STD, fretCount: 22, capo: 0, a4: 440, profile: 'clean', mode: 'mono' });
    const tab = toTabEvents(r.notes);
    const main = tab.find((t) => t.midi === 57)!;
    expect(main).toBeTruthy();
    expect(main.articulation).toBe('bend');
    expect(Math.max(...(main.pitchCents ?? [0]))).toBeGreaterThan(150);
    const back = renderTab(tab, { sampleRate: SR, duration: 2.2 });
    expect(Math.abs(cents(pitchAt(back, 1.0), 57) - 200)).toBeLessThan(35);
  });
});

describe('bend chains from the single-note tracker', () => {
  it('joins a gliding chain into one bent note but keeps real hammer-ons separate', async () => {
    const { mergeBendChains } = await import('../analysis/OfflineAnalyzer');
    const glide = [
      { midi: 57, start: 0, end: 0.2, articulation: 'picked', bendCents: 0, vibrato: false, pitchCents: [0, 0, 10, 30, 50, 60, 73] },
      { midi: 58, start: 0.2, end: 0.35, articulation: 'hammer-on', bendCents: 0, vibrato: false, pitchCents: [-8, 10, 30, 50, 70] },
      { midi: 59, start: 0.35, end: 1.2, articulation: 'hammer-on', bendCents: 0, vibrato: false, pitchCents: [-9, -3, 0, 0, 0] },
    ];
    mergeBendChains(glide);
    expect(glide).toHaveLength(1);
    expect(glide[0]).toMatchObject({ midi: 57, end: 1.2 });
    expect(Math.max(...glide[0].pitchCents!)).toBeGreaterThanOrEqual(190);
    const hammer = [
      { midi: 57, start: 0, end: 0.2, articulation: 'picked', bendCents: 0, vibrato: false, pitchCents: [0, 0, 1, 0, -1, 0] },
      { midi: 59, start: 0.2, end: 0.5, articulation: 'hammer-on', bendCents: 0, vibrato: false, pitchCents: [0, 0, 0] },
    ];
    mergeBendChains(hammer);
    expect(hammer).toHaveLength(2);
  });
});
