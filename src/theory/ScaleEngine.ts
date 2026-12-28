import { Note, Scale } from 'tonal';
import { CHROMATIC_DEGREES, KEY_NAMES, mod12, pcName, prefersFlats, tonalIntervalToDegree } from './NoteUtils';

export interface ScaleDef {
  id: string;
  label: string;
  tonal: string | null; // tonal.js scale name
  /** interval of each note above the root (tonal.js names); absent for a custom scale */
  intervals?: string[];
  semitones: number[];
  degrees: string[];
  minorish: boolean;
}

/** id, label, tonal.js name, or the intervals of a scale tonal.js does not have */
const DEFS: [string, string, string | string[]][] = [
  ['major', 'Major', 'major'],
  ['natural-minor', 'Natural minor', 'aeolian'],
  ['harmonic-minor', 'Harmonic minor', 'harmonic minor'],
  ['melodic-minor', 'Melodic minor', 'melodic minor'],
  ['major-pentatonic', 'Major pentatonic', 'major pentatonic'],
  ['minor-pentatonic', 'Minor pentatonic', 'minor pentatonic'],
  ['blues', 'Blues', 'blues'],
  ['minor-hexatonic', 'Minor hexatonic', ['1P', '2M', '3m', '4P', '5P', '7m']],
  ['major-hexatonic', 'Major hexatonic', ['1P', '2M', '3M', '4P', '5P', '6M']],
  ['lydian-hexatonic', 'Lydian hexatonic', ['1P', '2M', '3M', '4A', '5P', '6M']],
  ['chromatic', 'Chromatic', 'chromatic'],
  ['ionian', 'Ionian', 'ionian'],
  ['dorian', 'Dorian', 'dorian'],
  ['phrygian', 'Phrygian', 'phrygian'],
  ['lydian', 'Lydian', 'lydian'],
  ['mixolydian', 'Mixolydian', 'mixolydian'],
  ['aeolian', 'Aeolian', 'aeolian'],
  ['locrian', 'Locrian', 'locrian'],
  ['phrygian-dominant', 'Phrygian dominant', 'phrygian dominant'],
  ['diminished', 'Diminished (W–H)', 'diminished'],
  ['diminished-hw', 'Diminished (H–W)', 'half-whole diminished'],
  ['whole-tone', 'Whole tone', 'whole tone'],
];

const IV_SEMIS: Record<string, number> = {
  '1P': 0, '2m': 1, '2M': 2, '2A': 3, '3m': 3, '3M': 4, '4d': 4, '4P': 5, '4A': 6, '5d': 6, '5P': 7, '5A': 8,
  '6m': 8, '6M': 9, '6A': 10, '7d': 9, '7m': 10, '7M': 11,
};

export const SCALES: ScaleDef[] = DEFS.map(([id, label, source]) => {
  const tonal = typeof source === 'string' ? source : null;
  const ivs = typeof source === 'string' ? Scale.get(`C ${source}`).intervals : source;
  const semitones = ivs.map((iv) => IV_SEMIS[iv] ?? 0);
  return { id, label, tonal, intervals: ivs, semitones, degrees: ivs.map(tonalIntervalToDegree), minorish: semitones.includes(3) && !semitones.includes(4) };
});

export const SCALE_BY_ID: Record<string, ScaleDef> = Object.fromEntries(SCALES.map((s) => [s.id, s]));

export function makeCustomScale(semitones: number[]): ScaleDef {
  const sorted = [...new Set(semitones.map(mod12))].sort((a, b) => a - b);
  if (!sorted.includes(0)) sorted.unshift(0);
  return {
    id: 'custom', label: 'Custom', tonal: null, semitones: sorted,
    degrees: sorted.map((s) => CHROMATIC_DEGREES[s]), minorish: sorted.includes(3) && !sorted.includes(4),
  };
}

export function getScale(id: string, custom?: number[]): ScaleDef {
  if (id === 'custom') return makeCustomScale(custom ?? [0, 2, 4, 5, 7, 9, 11]);
  return SCALE_BY_ID[id] ?? SCALE_BY_ID['major'];
}

export interface ScaleContext {
  rootPc: number;
  scale: ScaleDef;
  pcs: Set<number>;
  flats: boolean;
}

export function scaleContext(rootPc: number, scale: ScaleDef): ScaleContext {
  return {
    rootPc,
    scale,
    pcs: new Set(scale.semitones.map((s) => mod12(rootPc + s))),
    flats: prefersFlats(rootPc, scale.minorish) || KEY_NAMES[rootPc].includes('b'),
  };
}

export function scaleNoteNames(ctx: ScaleContext): string[] {
  if (ctx.scale.tonal) {
    const notes = Scale.get(`${KEY_NAMES[ctx.rootPc]} ${ctx.scale.tonal}`).notes;
    if (notes.length) return notes;
  }
  if (ctx.scale.intervals) return ctx.scale.intervals.map((iv) => Note.transpose(KEY_NAMES[ctx.rootPc], iv));
  return ctx.scale.semitones.map((s) => pcName(ctx.rootPc + s, ctx.flats));
}

/** Degree label of a pitch class relative to the scale (falls back to chromatic labels). */
export function degreeLabel(ctx: ScaleContext, pc: number): string {
  const semi = mod12(pc - ctx.rootPc);
  const i = ctx.scale.semitones.indexOf(semi);
  return i >= 0 ? ctx.scale.degrees[i] : CHROMATIC_DEGREES[semi];
}

/** Spelled name of a pitch class in this key context. */
export function spell(ctx: ScaleContext, pc: number): string {
  const semi = mod12(pc - ctx.rootPc);
  const i = ctx.scale.semitones.indexOf(semi);
  if (i >= 0) {
    const names = scaleNoteNames(ctx);
    if (names[i]) return names[i];
  }
  return pcName(pc, ctx.flats);
}

export function relativeOf(rootPc: number, scaleId: string): { rootPc: number; scaleId: string } | null {
  const map: Record<string, [number, string]> = {
    major: [-3, 'natural-minor'], ionian: [-3, 'aeolian'],
    'natural-minor': [3, 'major'], aeolian: [3, 'ionian'],
    'major-pentatonic': [-3, 'minor-pentatonic'], 'minor-pentatonic': [3, 'major-pentatonic'],
  };
  const r = map[scaleId];
  return r ? { rootPc: mod12(rootPc + r[0]), scaleId: r[1] } : null;
}

export function parallelOf(scaleId: string): string | null {
  const map: Record<string, string> = {
    major: 'natural-minor', 'natural-minor': 'major', ionian: 'aeolian', aeolian: 'ionian',
    'major-pentatonic': 'minor-pentatonic', 'minor-pentatonic': 'major-pentatonic',
    'harmonic-minor': 'major', 'melodic-minor': 'major',
  };
  return map[scaleId] ?? null;
}

// ---------------------------------------------------------------------------
// Fretboard patterns
// ---------------------------------------------------------------------------

export interface FretPos {
  string: number; // 0 = lowest-pitched string
  fret: number;
}

/**
 * N-notes-per-string pattern starting from scale degree `start` on the lowest
 * string. With a pentatonic scale and n=2 this yields the five classic boxes;
 * with a 7-note scale and n=3 it yields three-notes-per-string patterns.
 */
export function notesPerStringPattern(rootPc: number, scale: ScaleDef, tuning: number[], start: number, n: number, maxFret: number): FretPos[] {
  const size = scale.semitones.length;
  // ascending list of scale midi notes across the guitar range
  const lowest = tuning[0];
  const scaleMidis: number[] = [];
  for (let m = lowest; m <= tuning[tuning.length - 1] + maxFret; m++) {
    if (scale.semitones.includes(mod12(m - rootPc))) scaleMidis.push(m);
  }
  const degreeOf = (m: number) => scale.semitones.indexOf(mod12(m - rootPc));
  // first occurrence of the start degree on the low string at/after the lowest root
  const rootFret = mod12(rootPc - tuning[0]);
  let idx = scaleMidis.findIndex((m) => degreeOf(m) === start % size && m - tuning[0] >= Math.max(0, rootFret - 1));
  if (idx < 0) return [];
  const out: FretPos[] = [];
  for (let s = 0; s < tuning.length; s++) {
    for (let k = 0; k < n; k++) {
      const m = scaleMidis[idx];
      if (m === undefined) return out;
      out.push({ string: s, fret: m - tuning[s] });
      idx++;
    }
  }
  return normalisePattern(out, maxFret);
}

function normalisePattern(p: FretPos[], maxFret: number): FretPos[] {
  if (p.some((x) => x.fret < 0)) p = p.map((x) => ({ ...x, fret: x.fret + 12 }));
  while (p.some((x) => x.fret > maxFret) && p.every((x) => x.fret - 12 >= 0)) p = p.map((x) => ({ ...x, fret: x.fret - 12 }));
  return p.filter((x) => x.fret >= 0 && x.fret <= maxFret);
}

export const CAGED_SHAPES = ['E', 'D', 'C', 'A', 'G'] as const;

/** Fret window for a CAGED shape, relative to the root on the low E string. */
export function cagedWindow(rootPc: number, tuning: number[], shape: (typeof CAGED_SHAPES)[number], maxFret: number): [number, number] {
  const r = mod12(rootPc - tuning[0]);
  const offsets: Record<string, [number, number]> = { E: [-1, 3], D: [1, 5], C: [4, 8], A: [6, 10], G: [9, 13] };
  let [a, b] = offsets[shape].map((o) => r + o) as [number, number];
  if (a < 0) {
    a += 12;
    b += 12;
  }
  if (b > maxFret && a - 12 >= -1) {
    a -= 12;
    b -= 12;
  }
  return [Math.max(0, a), Math.min(maxFret, b)];
}
