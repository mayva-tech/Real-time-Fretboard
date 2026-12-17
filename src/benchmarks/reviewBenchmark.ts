import { buildPerformance, PATTERN_NAMES, SR, type Condition, type Pattern } from './soloBenchmark';
import { synthPluck } from '../audio/ToneGenerator';
import { midiToFreq } from '../utils/FrequencyUtils';
import type { TabEvent } from '../guitar/TablatureGenerator';
import { buildPitchMap, reviewTab, type ReviewResult } from '../analysis/TabReview';
import { DEFAULT_HAND_SPAN } from '../guitar/PositionTracker';

/**
 * Tab review benchmark (synthetic): a known solo, optionally over a simulated band
 * (bass line, sustained chord, drum-like noise hits), and a tab with injected
 * errors (octave, semitone, extra notes). Scores how many errors the review fixes
 * and how many correct notes it damages.
 */

const STD = [40, 45, 50, 55, 59, 64];

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

/** Adds a simple band under the solo: A-minor bass on each beat, a held Am/C chord, noise hits. */
export function addBand(signal: Float32Array, bpm: number, seed = 1, level = 1): Float32Array {
  const out = signal.slice();
  const r = rng(seed * 31 + 7);
  const beat = 60 / bpm;
  const bass = [33, 33, 36, 38, 40, 38, 36, 35]; // A1 A1 C2 D2 E2 D2 C2 B1
  for (let b = 0, t = 0.1; t < out.length / SR - 0.2; b++, t += beat) {
    const tone = synthPluck(midiToFreq(bass[b % bass.length]), SR, beat * 0.95, 0.35 * level, 500 + b, 0.3);
    const s0 = Math.round(t * SR);
    for (let k = 0; k < tone.length && s0 + k < out.length; k++) out[s0 + k] += tone[k];
    // drum-like hit: decaying noise burst (kick on 1/3, snare-ish on 2/4)
    const len = Math.round(0.12 * SR);
    for (let k = 0; k < len && s0 + k < out.length; k++) out[s0 + k] += (r() * 2 - 1) * 0.12 * level * Math.exp(-k / (0.025 * SR)) * (b % 2 ? 1 : 0.6);
  }
  // held chord pad (A3 C4 E4 as soft sines) every two bars
  for (let t = 0.1; t < out.length / SR - 0.2; t += beat * 8) {
    for (const m of [57, 60, 64]) {
      const f = midiToFreq(m), s0 = Math.round(t * SR), len = Math.round(beat * 8 * SR);
      for (let k = 0; k < len && s0 + k < out.length; k++) out[s0 + k] += 0.03 * level * Math.sin((2 * Math.PI * f * k) / SR) * Math.min(1, k / 2000, (len - k) / 2000);
    }
  }
  return out;
}

export interface ReviewCase {
  pattern: Pattern;
  bpm: number;
  perBeat: number;
  condition: Condition;
  band: boolean;
}

export interface ReviewScore {
  notes: number;
  /** injected wrong pitches, and how many the review set right */
  wrong: number;
  fixed: number;
  /** injected extra notes, and how many the review removed */
  extra: number;
  removedExtra: number;
  /** notes that were right and became wrong or were removed (`damage` lists them as truth->result) */
  damaged: number;
  agreementBefore: number;
  agreementAfter: number;
  passes: number;
}

export async function runReviewCase(c: ReviewCase, seed = 1): Promise<{ score: ReviewScore; result: ReviewResult; damage: string[] }> {
  const { signal, truth } = buildPerformance(c.pattern, c.bpm, c.perBeat, c.condition, seed);
  const sig = c.band ? addBand(signal, c.bpm, seed) : signal;
  const r = rng(seed * 977 + c.bpm + PATTERN_NAMES.indexOf(c.pattern) * 131 + (c.condition === 'distorted' ? 17 : 0));
  const tab: TabEvent[] = [];
  const wrongIds = new Set<number>(), extraIds = new Set<number>();
  truth.forEach((t, i) => {
    let midi = t.midi;
    const x = r();
    if (x < 0.1) midi += r() < 0.5 ? 12 : -12;
    else if (x < 0.16) midi += r() < 0.5 ? 1 : -1;
    if (midi !== t.midi) wrongIds.add(i);
    const string = Math.max(0, STD.findLastIndex((o) => o <= midi && midi - o <= 22));
    tab.push({ id: i, midi, string, fret: midi - STD[string], start: t.onset + (r() - 0.5) * 0.02, duration: (t.end - t.onset) * (0.5 + r()), confirmed: false, source: 'file', velocity: 0.6 });
    if (r() < 0.12) {
      const m = 45 + Math.floor(r() * 36), s = Math.max(0, STD.findLastIndex((o) => o <= m));
      const id = 1000 + i;
      extraIds.add(id);
      tab.push({ id, midi: m, string: s, fret: m - STD[s], start: t.onset + 0.06 + r() * 0.05, duration: 0.15, confirmed: false, source: 'file', velocity: 0.4 });
    }
  });
  const map = await buildPitchMap(sig, SR);
  const result = reviewTab(map, tab, { tuning: STD, fretCount: 22, capo: 0, span: DEFAULT_HAND_SPAN });
  const out = new Map(result.tab.map((t) => [t.id, t]));
  let fixed = 0, removedExtra = 0, damaged = 0; const damage: string[] = [];
  truth.forEach((t, i) => {
    const n = out.get(i);
    if (wrongIds.has(i)) { if (n && n.midi === t.midi) fixed++; }
    else if (!n || n.midi !== t.midi) { damaged++; damage.push(`${t.midi}->${n ? n.midi : 'x'}`); }
  });
  for (const id of extraIds) if (!out.has(id)) removedExtra++;
  return {
    score: { notes: truth.length, wrong: wrongIds.size, fixed, extra: extraIds.size, removedExtra, damaged, agreementBefore: result.before, agreementAfter: result.after, passes: result.passes.length },
    result, damage,
  };
}

export function reviewCases(): ReviewCase[] {
  const out: ReviewCase[] = [];
  for (const pattern of PATTERN_NAMES) for (const band of [false, true]) for (const condition of ['clean', 'distorted'] as const)
    out.push({ pattern, bpm: 90, perBeat: 2, condition, band });
  return out;
}

export function sumReview(xs: ReviewScore[]): ReviewScore {
  const s = xs.reduce((a, b) => ({ ...a, notes: a.notes + b.notes, wrong: a.wrong + b.wrong, fixed: a.fixed + b.fixed, extra: a.extra + b.extra, removedExtra: a.removedExtra + b.removedExtra, damaged: a.damaged + b.damaged, agreementBefore: a.agreementBefore + b.agreementBefore * b.notes, agreementAfter: a.agreementAfter + b.agreementAfter * b.notes, passes: Math.max(a.passes, b.passes) }),
    { notes: 0, wrong: 0, fixed: 0, extra: 0, removedExtra: 0, damaged: 0, agreementBefore: 0, agreementAfter: 0, passes: 0 });
  return { ...s, agreementBefore: s.agreementBefore / Math.max(1, s.notes), agreementAfter: s.agreementAfter / Math.max(1, s.notes) };
}
