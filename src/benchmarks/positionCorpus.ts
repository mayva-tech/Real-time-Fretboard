import { STANDARD } from '../guitar/TuningManager';
import { getScale, notesPerStringPattern, type FretPos } from '../theory/ScaleEngine';

/**
 * Ground-truth fingered phrases for the position benchmark (Phase 3).
 *
 * Two parts:
 * - HAND-WRITTEN phrases: common guitar idioms written out with the fingering a
 *   typical player uses (boxes, open position, 3-notes-per-string, triads, shifts).
 * - GENERATED phrases: seeded random walks through real scale patterns
 *   (pentatonic boxes, 3-notes-per-string), with position shifts between patterns.
 *
 * The "truth" is a conventional fingering. Real players sometimes choose other
 * valid fingerings, so this measures agreement with idiomatic fingerings, not a
 * physical ground truth from a real guitar.
 */
export interface FingeredNote {
  string: number; // 0 = lowest string
  fret: number;
  midi: number;
  time: number; // s
  legato: boolean; // no pick attack (hammer-on, pull-off, slide)
}

export interface Phrase {
  name: string;
  kind: 'hand-written' | 'generated';
  tuning: number[];
  notes: FingeredNote[];
}

const T = STANDARD.strings;
type Step = [number, number] | [number, number, 'l'];

function phrase(name: string, steps: Step[], ioi = 0.25): Phrase {
  return {
    name, kind: 'hand-written', tuning: T,
    notes: steps.map(([s, f, l], i) => ({ string: s, fret: f, midi: T[s] + f, time: i * ioi, legato: l === 'l' })),
  };
}

const up = (xs: [number, number][]): [number, number][] => xs;
const down = (xs: [number, number][]): [number, number][] => [...xs].reverse();

const BOX1_A: [number, number][] = [[0, 5], [0, 8], [1, 5], [1, 7], [2, 5], [2, 7], [3, 5], [3, 7], [4, 5], [4, 8], [5, 5], [5, 8]];
const BOX2_A: [number, number][] = [[0, 8], [0, 10], [1, 7], [1, 10], [2, 7], [2, 10], [3, 7], [3, 9], [4, 8], [4, 10], [5, 8], [5, 10]];
const BOX12_A: [number, number][] = [[0, 12], [0, 15], [1, 12], [1, 15], [2, 12], [2, 14], [3, 12], [3, 14], [4, 13], [4, 15], [5, 12], [5, 15]];
const E_MINOR_OPEN: [number, number][] = [[0, 0], [0, 2], [0, 3], [1, 0], [1, 2], [1, 3], [2, 0], [2, 2], [3, 0], [3, 2], [4, 0], [4, 1], [4, 3], [5, 0], [5, 2], [5, 3]];
const C_MAJOR_OPEN: [number, number][] = [[1, 3], [2, 0], [2, 2], [2, 3], [3, 0], [3, 2], [4, 0], [4, 1], [4, 3], [5, 0], [5, 1], [5, 3]];
const G_MAJOR_3NPS: [number, number][] = [[0, 3], [0, 5], [0, 7], [1, 3], [1, 5], [1, 7], [2, 4], [2, 5], [2, 7], [3, 4], [3, 5], [3, 7], [4, 5], [4, 7], [4, 8], [5, 5], [5, 7], [5, 8]];

export const HAND_WRITTEN: Phrase[] = [
  phrase('A minor pentatonic box 1 (5th fret), up and down', [...up(BOX1_A), ...down(BOX1_A)]),
  phrase('A minor pentatonic box 2 (7th–10th fret)', [...up(BOX2_A), ...down(BOX2_A)]),
  phrase('A minor pentatonic at the 12th fret', [...up(BOX12_A), ...down(BOX12_A)]),
  phrase('E minor scale, open position', [...up(E_MINOR_OPEN), ...down(E_MINOR_OPEN)]),
  phrase('C major scale, open position', [...up(C_MAJOR_OPEN), ...down(C_MAJOR_OPEN)]),
  phrase('G major, 3 notes per string from the 3rd fret', [...up(G_MAJOR_3NPS), ...down(G_MAJOR_3NPS)], 0.15),
  phrase('Box 1 lick sliding up to the 12th-fret box', [
    [5, 8], [5, 5], [4, 8], [4, 5], [3, 7], [3, 5], [3, 7], [3, 9, 'l'], [4, 10], [5, 10], [5, 12, 'l'], [4, 13], [5, 12], [4, 13], [4, 15], [5, 12], [4, 13], [3, 14], [3, 12],
  ]),
  phrase('Blues lick with hammer-ons and pull-offs in box 1', [
    [4, 8], [4, 5, 'l'], [3, 7], [3, 5, 'l'], [2, 7], [2, 5, 'l'], [3, 5], [3, 7, 'l'], [4, 5], [4, 8, 'l'], [5, 5], [5, 8, 'l'], [5, 5, 'l'], [4, 8], [4, 5, 'l'], [3, 7],
  ], 0.18),
  phrase('Melody sliding along the B string', [[4, 1], [4, 3, 'l'], [4, 5, 'l'], [4, 6], [4, 8, 'l'], [4, 10, 'l'], [4, 12], [4, 10], [4, 8, 'l'], [4, 6], [4, 5, 'l'], [4, 3]], 0.3),
  phrase('D major triads moving up the top three strings', [
    [3, 2], [4, 3], [5, 2], [3, 7], [4, 7], [5, 5], [3, 11], [4, 10], [5, 10], [3, 14], [4, 15], [5, 14], [3, 11], [4, 10], [5, 10], [3, 7], [4, 7], [5, 5],
  ]),
  phrase('A minor arpeggio, string skipping in 5th position', [
    [0, 5], [2, 7], [1, 7], [3, 5], [2, 7], [4, 5], [3, 5], [5, 5], [4, 5], [5, 8], [4, 5], [3, 5], [2, 7], [1, 7], [0, 5],
  ]),
  phrase('Low E riff with the open string', [[0, 0], [0, 0], [0, 3], [0, 0], [0, 5], [0, 0], [0, 6], [0, 5], [0, 3], [0, 0], [1, 2], [0, 0]], 0.2),
  phrase('A minor arpeggio sweep at the 12th–17th fret', [[1, 12], [2, 14], [3, 14], [4, 13], [5, 12], [5, 17], [5, 12], [4, 13], [3, 14], [2, 14], [1, 12]], 0.12),
];

// ------------------------------------------------------------------ generated walks

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface PatternSpec { rootPc: number; scale: string; perString: number; start: number }

/** Several patterns of one key, sorted low → high on the neck. */
function keyPatterns(rootPc: number, scale: string, perString: number, count: number): FretPos[][] {
  const def = getScale(scale);
  const out: FretPos[][] = [];
  for (let start = 0; start < count; start++) {
    const p = notesPerStringPattern(rootPc, def, T, start, perString, 22);
    if (p.length >= 10) out.push(p);
  }
  return out;
}

function walk(name: string, specs: PatternSpec, seed: number, length: number): Phrase {
  const r = rng(seed);
  const patterns = keyPatterns(specs.rootPc, specs.scale, specs.perString, specs.scale.includes('pentatonic') ? 5 : 7);
  let pi = Math.floor(r() * patterns.length);
  const sorted = (p: FretPos[]) => [...p].sort((a, b) => T[a.string] + a.fret - (T[b.string] + b.fret));
  let cur = sorted(patterns[pi]);
  let idx = Math.floor(r() * cur.length);
  let t = 0;
  const notes: FingeredNote[] = [];
  for (let n = 0; n < length; n++) {
    const p = cur[idx];
    const prev = notes[notes.length - 1];
    const legato = !!prev && prev.string === p.string && prev.fret !== p.fret && r() < 0.35;
    notes.push({ string: p.string, fret: p.fret, midi: T[p.string] + p.fret, time: t, legato });
    t += [0.12, 0.18, 0.25, 0.35][Math.floor(r() * 4)];
    // occasionally move to a neighbouring pattern (position shift), keeping the pitch continuous
    if (r() < 0.08 && patterns.length > 1) {
      pi = Math.max(0, Math.min(patterns.length - 1, pi + (r() < 0.5 ? -1 : 1)));
      const next = sorted(patterns[pi]);
      const target = T[p.string] + p.fret;
      let best = 0;
      next.forEach((q, i) => { if (Math.abs(T[q.string] + q.fret - target) < Math.abs(T[next[best].string] + next[best].fret - target)) best = i; });
      cur = next;
      idx = best;
      continue;
    }
    // melodic step: mostly scale steps, sometimes a skip, direction changes now and then
    const step = r() < 0.7 ? 1 : r() < 0.8 ? 2 : 3;
    const dir = r() < 0.5 ? -1 : 1;
    idx = Math.max(0, Math.min(cur.length - 1, idx + dir * step));
  }
  return { name, kind: 'generated', tuning: T, notes };
}

export function generatedPhrases(count = 60): Phrase[] {
  const keys: [string, PatternSpec][] = [
    ['A minor pentatonic', { rootPc: 9, scale: 'minor-pentatonic', perString: 2, start: 0 }],
    ['E minor pentatonic', { rootPc: 4, scale: 'minor-pentatonic', perString: 2, start: 0 }],
    ['G major pentatonic', { rootPc: 7, scale: 'major-pentatonic', perString: 2, start: 0 }],
    ['C major 3nps', { rootPc: 0, scale: 'major', perString: 3, start: 0 }],
    ['D minor 3nps', { rootPc: 2, scale: 'natural-minor', perString: 3, start: 0 }],
    ['B minor pentatonic', { rootPc: 11, scale: 'minor-pentatonic', perString: 2, start: 0 }],
  ];
  const out: Phrase[] = [];
  for (let i = 0; i < count; i++) {
    const [label, spec] = keys[i % keys.length];
    out.push(walk(`${label} walk #${i}`, spec, 1000 + i, 24));
  }
  return out;
}
