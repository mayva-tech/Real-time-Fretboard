import { mod12 } from '../theory/NoteUtils';

export interface Position {
  string: number; // index, 0 = lowest-pitched string
  fret: number; // absolute fret number on the neck (capo included)
  midi: number;
}

export interface MapperOptions {
  tuning: number[];
  fretCount: number;
  capo?: number;
}

/**
 * Highest fret that is comfortable to press on each string (index 0 = lowest string):
 * high up the neck the thick strings are hard to fret. `low` applies to the lowest
 * string, `mid` to the next two; the others go to the last fret.
 */
export function comfortFrets(stringCount: number, fretCount: number, low: number, mid: number): number[] {
  return Array.from({ length: stringCount }, (_, s) => Math.min(fretCount, s === 0 ? low : s <= 2 ? mid : fretCount));
}

/**
 * Positions the tab may use for a pitch: within `maxFrets` (per string) when that leaves
 * at least one; otherwise every position (a pitch is never dropped).
 */
export function tabPositions(midi: number, o: MapperOptions & { maxFrets?: number[] | null }): Position[] {
  const all = positionsForMidi(midi, o);
  if (!o.maxFrets) return all;
  const ok = all.filter((p) => p.fret <= (o.maxFrets![p.string] ?? Infinity));
  return ok.length ? ok : all;
}

/**
 * Every (string, fret) that produces `midi`. Frets behind a capo are not
 * playable, so with a capo the lowest playable fret on each string is the capo fret.
 */
export function positionsForMidi(midi: number, o: MapperOptions): Position[] {
  const capo = o.capo ?? 0;
  const out: Position[] = [];
  o.tuning.forEach((open, s) => {
    const fret = midi - open;
    if (fret >= capo && fret <= o.fretCount) out.push({ string: s, fret, midi });
  });
  return out;
}

/** Every position with the same pitch class (any octave). */
export function positionsForPitchClass(pc: number, o: MapperOptions): Position[] {
  const capo = o.capo ?? 0;
  const out: Position[] = [];
  o.tuning.forEach((open, s) => {
    for (let f = capo; f <= o.fretCount; f++) if (mod12(open + f) === pc) out.push({ string: s, fret: f, midi: open + f });
  });
  return out;
}

export function inRange(p: { fret: number }, range: [number, number], capo = 0): boolean {
  // an open string (or the capo fret) is reachable from any low position
  const isOpen = p.fret === capo;
  return (p.fret >= range[0] && p.fret <= range[1]) || (isOpen && range[0] <= capo + 1);
}

export function midiAt(tuning: number[], string: number, fret: number): number {
  return tuning[string] + fret;
}

/** Lowest and highest playable MIDI notes. */
export function guitarRange(o: MapperOptions): [number, number] {
  return [Math.min(...o.tuning) + (o.capo ?? 0), Math.max(...o.tuning) + o.fretCount];
}
