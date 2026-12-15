import { FLAT_NAMES, SHARP_NAMES, nameToPc } from '../utils/FrequencyUtils';

export const KEY_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;
export type KeyName = (typeof KEY_NAMES)[number];

export const INTERVAL_NAMES = ['R', 'm2', 'M2', 'm3', 'M3', 'P4', 'TT', 'P5', 'm6', 'M6', 'm7', 'M7'];
export const INTERVAL_LONG = [
  'root', 'minor 2nd', 'major 2nd', 'minor 3rd', 'major 3rd', 'perfect 4th', 'tritone',
  'perfect 5th', 'minor 6th', 'major 6th', 'minor 7th', 'major 7th',
];
export const CHROMATIC_DEGREES = ['1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7'];

export function mod12(n: number): number {
  return ((n % 12) + 12) % 12;
}

export function pcOf(name: string): number {
  return nameToPc(name);
}

/** Flat keys (as major tonics): F Bb Eb Ab Db Gb. */
const FLAT_MAJOR_TONICS = new Set([5, 10, 3, 8, 1, 6]);

/** Should note names in this context be spelled with flats? */
export function prefersFlats(rootPc: number, minorish: boolean): boolean {
  const majorTonic = minorish ? mod12(rootPc + 3) : rootPc;
  return FLAT_MAJOR_TONICS.has(majorTonic);
}

export function pcName(pc: number, flats: boolean): string {
  return (flats ? FLAT_NAMES : SHARP_NAMES)[mod12(pc)];
}

/** "4A" → "#4", "3m" → "b3", "1P" → "1" (tonal interval → scale-degree label) */
export function tonalIntervalToDegree(iv: string): string {
  const m = /^(\d+)([PMmAd]+)$/.exec(iv);
  if (!m) return iv;
  const num = m[1];
  const q = m[2];
  if (q === 'P' || q === 'M') return num;
  if (q === 'm') return `b${num}`;
  if (q === 'd') return ['1', '4', '5', '8'].includes(num) ? `b${num}` : `bb${num}`;
  if (q.startsWith('A')) return `#${num}`;
  return num;
}
