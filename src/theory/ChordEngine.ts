import { Chord } from 'tonal';
import { INTERVAL_NAMES, mod12, pcName } from './NoteUtils';

export interface ChordType {
  id: string;
  label: string;
  suffix: string;
  semitones: number[];
  /** tones that may be omitted in real voicings (usually the 5th) */
  optional?: number[];
}

export const CHORD_TYPES: ChordType[] = [
  { id: 'maj', label: 'Major', suffix: '', semitones: [0, 4, 7], optional: [7] },
  { id: 'min', label: 'Minor', suffix: 'm', semitones: [0, 3, 7], optional: [7] },
  { id: '5', label: 'Power chord', suffix: '5', semitones: [0, 7] },
  { id: '7', label: 'Dominant 7th', suffix: '7', semitones: [0, 4, 7, 10], optional: [7] },
  { id: 'maj7', label: 'Major 7th', suffix: 'maj7', semitones: [0, 4, 7, 11], optional: [7] },
  { id: 'm7', label: 'Minor 7th', suffix: 'm7', semitones: [0, 3, 7, 10], optional: [7] },
  { id: 'm7b5', label: 'Half-diminished', suffix: 'm7b5', semitones: [0, 3, 6, 10] },
  { id: 'dim', label: 'Diminished', suffix: 'dim', semitones: [0, 3, 6] },
  { id: 'dim7', label: 'Diminished 7th', suffix: 'dim7', semitones: [0, 3, 6, 9] },
  { id: 'aug', label: 'Augmented', suffix: 'aug', semitones: [0, 4, 8] },
  { id: 'sus2', label: 'Suspended 2nd', suffix: 'sus2', semitones: [0, 2, 7] },
  { id: 'sus4', label: 'Suspended 4th', suffix: 'sus4', semitones: [0, 5, 7] },
  { id: '7sus4', label: 'Dominant 7 sus4', suffix: '7sus4', semitones: [0, 5, 7, 10], optional: [7] },
  { id: 'add9', label: 'Add9', suffix: 'add9', semitones: [0, 2, 4, 7], optional: [7] },
  { id: 'madd9', label: 'Minor add9', suffix: 'madd9', semitones: [0, 2, 3, 7], optional: [7] },
  { id: '6', label: 'Major 6th', suffix: '6', semitones: [0, 4, 7, 9], optional: [7] },
  { id: 'm6', label: 'Minor 6th', suffix: 'm6', semitones: [0, 3, 7, 9], optional: [7] },
  { id: '9', label: 'Dominant 9th', suffix: '9', semitones: [0, 2, 4, 7, 10], optional: [7] },
  { id: 'maj9', label: 'Major 9th', suffix: 'maj9', semitones: [0, 2, 4, 7, 11], optional: [7] },
  { id: 'm9', label: 'Minor 9th', suffix: 'm9', semitones: [0, 2, 3, 7, 10], optional: [7] },
  { id: '11', label: 'Dominant 11th', suffix: '11', semitones: [0, 2, 5, 7, 10], optional: [7, 2] },
  { id: 'm11', label: 'Minor 11th', suffix: 'm11', semitones: [0, 2, 3, 5, 7, 10], optional: [7, 2] },
  { id: '13', label: 'Dominant 13th', suffix: '13', semitones: [0, 2, 4, 7, 9, 10], optional: [7, 2] },
  { id: 'm7b5', label: 'Half-diminished', suffix: 'ø7', semitones: [0, 3, 6, 10] },
].filter((c, i, a) => a.findIndex((x) => x.id === c.id) === i);

export const CHORD_BY_ID: Record<string, ChordType> = Object.fromEntries(CHORD_TYPES.map((c) => [c.id, c]));

export function chordPcs(rootPc: number, type: ChordType): number[] {
  return type.semitones.map((s) => mod12(rootPc + s));
}

export function chordSymbol(rootPc: number, type: ChordType, flats: boolean, bassPc?: number): string {
  const base = `${pcName(rootPc, flats)}${type.suffix}`;
  return bassPc !== undefined && bassPc !== rootPc ? `${base}/${pcName(bassPc, flats)}` : base;
}

export interface ChordCandidate {
  symbol: string;
  rootPc: number;
  type: ChordType;
  bassPc: number;
  /** 0 = root position, 1 = first inversion, … ; -1 = slash chord with non-chord bass */
  inversion: number;
  tones: number[];
  intervals: string[];
  missing: number[];
  extra: number[];
  score: number;
}

/**
 * Ranks chord interpretations for a set of pitches. Returns several candidates
 * when the evidence is ambiguous instead of forcing a single answer.
 */
export function detectChords(midis: number[], flats = false, max = 5): ChordCandidate[] {
  if (midis.length < 2) return [];
  const sorted = [...midis].sort((a, b) => a - b);
  const bassPc = mod12(sorted[0]);
  const pcs = [...new Set(sorted.map(mod12))];
  if (pcs.length < 2) return [];
  const out: ChordCandidate[] = [];
  for (const root of pcs) {
    for (const t of CHORD_TYPES) {
      const tones = chordPcs(root, t);
      const required = t.semitones.filter((s) => !(t.optional ?? []).includes(s)).map((s) => mod12(root + s));
      if (!required.every((p) => pcs.includes(p))) continue;
      const extra = pcs.filter((p) => !tones.includes(p));
      if (extra.length > 0) continue;
      const missing = tones.filter((p) => !pcs.includes(p));
      const covered = tones.length - missing.length;
      let score = covered / tones.length;
      score -= missing.length * 0.08;
      if (bassPc === root) score += 0.25;
      if (t.semitones.length > 4) score -= 0.05; // prefer simpler names
      if (t.id === '5' && pcs.length === 2) score += 0.15;
      const inversion = tones.indexOf(bassPc);
      out.push({
        symbol: chordSymbol(root, t, flats, bassPc),
        rootPc: root, type: t, bassPc, inversion,
        tones,
        intervals: t.semitones.map((s) => INTERVAL_NAMES[s]),
        missing, extra, score,
      });
    }
  }
  out.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  return out.filter((c) => (seen.has(c.symbol) ? false : (seen.add(c.symbol), true))).slice(0, max);
}

export function inversionName(inv: number): string {
  return ['Root position', '1st inversion', '2nd inversion', '3rd inversion', '4th inversion', '5th inversion'][inv] ?? 'Slash chord';
}

/** Compatible scales via tonal.js (chord-scale theory). */
export function compatibleScales(rootPc: number, type: ChordType): string[] {
  const sym = `${pcName(rootPc, false)}${tonalSuffix(type)}`;
  try {
    return Chord.chordScales(sym).slice(0, 6);
  } catch {
    return [];
  }
}

function tonalSuffix(t: ChordType): string {
  const map: Record<string, string> = { maj: 'M', min: 'm', dim: 'dim', aug: 'aug', 'm7b5': 'm7b5' };
  return map[t.id] ?? t.suffix;
}

export function arpeggioSuggestions(rootPc: number, type: ChordType, flats: boolean): string[] {
  const n = (s: number) => pcName(rootPc + s, flats);
  const out = [`${chordSymbol(rootPc, type, flats)} arpeggio: ${type.semitones.map(n).join(' – ')}`];
  const has = (s: number) => type.semitones.includes(s);
  if (has(10) && has(4)) out.push(`Upper-structure ${pcName(rootPc + 4, flats)}m7b5 (3–5–7–9) for a dominant sound`);
  if (has(10) && has(3)) out.push(`${pcName(rootPc + 3, flats)}maj7 from the 3rd gives 3–5–7–9 colour`);
  if (has(11)) out.push(`${pcName(rootPc + 4, flats)}m7 from the 3rd outlines 3–5–7–9`);
  if (type.id === 'maj' || type.id === 'min') out.push(`Add the 7th: ${chordSymbol(rootPc, CHORD_BY_ID[type.id === 'maj' ? 'maj7' : 'm7'], flats)}`);
  return out;
}

export interface Resolution {
  symbol: string;
  why: string;
}

/**
 * Common places a chord tends to move to (functional harmony rules of thumb, not
 * a prediction): dominants resolve down a fifth, diminished chords up a semitone,
 * sus chords to their major/minor triad, half-diminished as ii of a minor ii–V–i.
 */
export function resolutionChords(rootPc: number, type: ChordType, flats: boolean): Resolution[] {
  const n = (pc: number, id: string) => chordSymbol(mod12(pc), CHORD_BY_ID[id], flats);
  const has = (s: number) => type.semitones.includes(s);
  const out: Resolution[] = [];
  if (has(4) && has(10)) {
    out.push({ symbol: n(rootPc + 5, 'maj'), why: 'V7 → I (down a fifth)' }, { symbol: n(rootPc + 5, 'min'), why: 'V7 → i' });
  } else if (type.id === 'dim' || type.id === 'dim7') {
    out.push({ symbol: n(rootPc + 1, 'maj'), why: 'leading-tone chord → up a semitone' }, { symbol: n(rootPc + 1, 'min'), why: 'vii° → i' });
  } else if (type.id === 'm7b5') {
    out.push({ symbol: n(rootPc + 5, '7'), why: 'iiø → V7 (minor ii–V)' });
  } else if (type.id === 'sus4' || type.id === '7sus4' || type.id === 'sus2') {
    out.push({ symbol: n(rootPc, 'maj'), why: 'suspension resolves' }, { symbol: n(rootPc, 'min'), why: 'suspension resolves (minor)' });
  } else if (has(3)) {
    out.push({ symbol: n(rootPc + 7, '7'), why: 'i → V7 (and back)' }, { symbol: n(rootPc + 5, 'min'), why: 'i → iv' }, { symbol: n(rootPc + 3, 'maj'), why: 'relative major' });
  } else if (has(4)) {
    out.push({ symbol: n(rootPc + 5, 'maj'), why: 'I → IV' }, { symbol: n(rootPc + 7, '7'), why: 'I → V7' }, { symbol: n(rootPc + 9, 'min'), why: 'relative minor' });
  } else if (type.id === '5') {
    out.push({ symbol: n(rootPc + 5, '5'), why: 'up a fourth' }, { symbol: n(rootPc + 7, '5'), why: 'up a fifth' });
  }
  return out;
}
