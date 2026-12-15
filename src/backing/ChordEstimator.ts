import { FFT } from '../utils/FFT';
import { mod12 } from '../theory/NoteUtils';
import type { TimelineChord } from './ChordTimeline';

/**
 * EXPERIMENTAL automatic chord estimation for backing tracks (Phase 6, §27).
 * Chroma (pitch-class energy, 55 Hz – 2 kHz) per frame, template matching against
 * the 24 major and minor triads, a majority filter over neighbouring frames, and
 * merging of repeated labels. Only triads are recognised; sevenths, sus chords,
 * slash chords and key changes are beyond this method. Offline only.
 */
export interface EstimateOptions {
  fftSize?: number;
  /** seconds between analysis frames */
  hop?: number;
  /** frames on each side for the majority filter */
  smooth?: number;
  /** shortest chord kept (s) */
  minDuration?: number;
  /** called between chunks so a long file does not block the UI */
  yieldEvery?: () => Promise<void>;
}

const TEMPLATES: { rootPc: number; typeId: 'maj' | 'min'; v: number[] }[] = [];
for (let r = 0; r < 12; r++) {
  for (const [typeId, third] of [['maj', 4], ['min', 3]] as const) {
    const v = Array(12).fill(0);
    v[r] = 1; v[mod12(r + third)] = 0.8; v[mod12(r + 7)] = 0.9;
    TEMPLATES.push({ rootPc: r, typeId, v });
  }
}

export function chromaFrames(samples: Float32Array, sampleRate: number, fftSize = 8192, hop = 0.25): { chroma: number[][]; energy: number[]; times: number[] } {
  const fft = new FFT(fftSize);
  const re = new Float64Array(fftSize), im = new Float64Array(fftSize);
  const win = new Float64Array(fftSize).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  const step = Math.max(1, Math.round(hop * sampleRate));
  const binPc: number[] = [];
  const binW: number[] = [];
  for (let b = 0; b < fftSize / 2; b++) {
    const f = (b * sampleRate) / fftSize;
    if (f < 55 || f > 2000) { binPc.push(-1); binW.push(0); continue; }
    const midi = 69 + 12 * Math.log2(f / 440);
    binPc.push(mod12(Math.round(midi)));
    binW.push(1 - Math.min(1, Math.abs(midi - Math.round(midi)) * 1.6)); // favour bins near a semitone centre
  }
  const chroma: number[][] = [], energy: number[] = [], times: number[] = [];
  for (let start = 0; start + fftSize <= samples.length; start += step) {
    for (let i = 0; i < fftSize; i++) { re[i] = samples[start + i] * win[i]; im[i] = 0; }
    fft.transform(re, im);
    const c = Array(12).fill(0);
    let e = 0;
    for (let b = 1; b < fftSize / 2; b++) {
      if (binPc[b] < 0) continue;
      const mag = Math.sqrt(re[b] * re[b] + im[b] * im[b]);
      c[binPc[b]] += Math.sqrt(mag) * binW[b];
      e += mag * mag;
    }
    chroma.push(c);
    energy.push(e);
    times.push((start + fftSize / 2) / sampleRate);
  }
  return { chroma, energy, times };
}

function bestTemplate(c: number[]): { i: number; score: number } {
  const norm = Math.hypot(...c) || 1;
  let best = { i: -1, score: 0 };
  TEMPLATES.forEach((t, i) => {
    const s = t.v.reduce((a, w, k) => a + w * c[k], 0) / (norm * Math.hypot(...t.v));
    if (s > best.score) best = { i, score: s };
  });
  return best;
}

export async function estimateChords(samples: Float32Array, sampleRate: number, o: EstimateOptions = {}): Promise<TimelineChord[]> {
  const hop = o.hop ?? 0.25;
  const { chroma, energy, times } = chromaFrames(samples, sampleRate, o.fftSize ?? 8192, hop);
  if (o.yieldEvery) await o.yieldEvery();
  const maxE = Math.max(1e-12, ...energy);
  const labels = chroma.map((c, k) => (energy[k] < maxE * 1e-4 ? { i: -1, score: 0 } : bestTemplate(c)));
  // majority filter
  const w = o.smooth ?? 3;
  const smoothed = labels.map((_, k) => {
    const count = new Map<number, number>();
    for (let j = Math.max(0, k - w); j <= Math.min(labels.length - 1, k + w); j++) count.set(labels[j].i, (count.get(labels[j].i) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
  });
  // merge runs
  const runs: { i: number; t0: number; t1: number; score: number; n: number }[] = [];
  smoothed.forEach((i, k) => {
    const last = runs[runs.length - 1];
    const t = Math.max(0, times[k] - hop / 2);
    if (last && last.i === i) { last.t1 = t + hop; last.score += labels[k].score; last.n++; }
    else runs.push({ i, t0: t, t1: t + hop, score: labels[k].score, n: 1 });
  });
  const min = o.minDuration ?? 0.6;
  const kept = runs.filter((r) => r.i >= 0 && r.t1 - r.t0 >= min);
  const out: TimelineChord[] = [];
  for (const r of kept) {
    const tpl = TEMPLATES[r.i];
    const prev = out[out.length - 1];
    if (prev && prev.rootPc === tpl.rootPc && prev.typeId === tpl.typeId) continue;
    out.push({ t: Math.round(r.t0 * 1000) / 1000, rootPc: tpl.rootPc, typeId: tpl.typeId, source: 'estimated', score: Math.round((r.score / r.n) * 100) / 100 });
  }
  return out;
}
