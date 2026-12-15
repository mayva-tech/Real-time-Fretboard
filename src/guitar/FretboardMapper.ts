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
