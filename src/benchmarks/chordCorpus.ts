import { STANDARD } from '../guitar/TuningManager';

/**
 * Chord voicings with their real fingering (Phase 4 benchmark). Shapes are written
 * low E → high E; null = muted string. The pitch set, the expected chord name and
 * the shape are all ground truth for the synthetic test.
 */
export interface ChordCase {
  name: string;
  /** expected chord symbol (sharps), or null when the case is not a named chord */
  symbol: string | null;
  shape: (number | null)[];
  kind: 'power' | 'open' | 'barre' | 'seventh' | 'sus' | 'extended' | 'inversion' | 'double-stop' | 'semitone' | 'octave' | 'arpeggio';
  /** seconds between strings (15 ms strum; arpeggios are slower) */
  spread?: number;
}

const x = null;
export const CHORD_CASES: ChordCase[] = [
  { name: 'E5 power', symbol: 'E5', shape: [0, 2, 2, x, x, x], kind: 'power' },
  { name: 'A5 power', symbol: 'A5', shape: [x, 0, 2, 2, x, x], kind: 'power' },
  { name: 'F5 power (1st fret)', symbol: 'F5', shape: [1, 3, 3, x, x, x], kind: 'power' },
  { name: 'C major (open)', symbol: 'C', shape: [x, 3, 2, 0, 1, 0], kind: 'open' },
  { name: 'G major (open)', symbol: 'G', shape: [3, 2, 0, 0, 0, 3], kind: 'open' },
  { name: 'D major (open)', symbol: 'D', shape: [x, x, 0, 2, 3, 2], kind: 'open' },
  { name: 'A minor (open)', symbol: 'Am', shape: [x, 0, 2, 2, 1, 0], kind: 'open' },
  { name: 'E minor (open)', symbol: 'Em', shape: [0, 2, 2, 0, 0, 0], kind: 'open' },
  { name: 'F major (E-shape barre)', symbol: 'F', shape: [1, 3, 3, 2, 1, 1], kind: 'barre' },
  { name: 'B minor (A-shape barre)', symbol: 'Bm', shape: [x, 2, 4, 4, 3, 2], kind: 'barre' },
  { name: 'A# major (A-shape barre)', symbol: 'A#', shape: [x, 1, 3, 3, 3, 1], kind: 'barre' },
  { name: 'G major (E-shape barre, 3rd fret)', symbol: 'G', shape: [3, 5, 5, 4, 3, 3], kind: 'barre' },
  { name: 'Am7 (open)', symbol: 'Am7', shape: [x, 0, 2, 0, 1, 0], kind: 'seventh' },
  { name: 'G7 (open)', symbol: 'G7', shape: [3, 2, 0, 0, 0, 1], kind: 'seventh' },
  { name: 'Cmaj7 (open)', symbol: 'Cmaj7', shape: [x, 3, 2, 0, 0, 0], kind: 'seventh' },
  { name: 'Dm7 (open)', symbol: 'Dm7', shape: [x, x, 0, 2, 1, 1], kind: 'seventh' },
  { name: 'Dsus4', symbol: 'Dsus4', shape: [x, x, 0, 2, 3, 3], kind: 'sus' },
  { name: 'Asus2', symbol: 'Asus2', shape: [x, 0, 2, 2, 0, 0], kind: 'sus' },
  { name: 'Cadd9', symbol: 'Cadd9', shape: [x, 3, 2, 0, 3, 0], kind: 'extended' },
  { name: 'E9 (7th fret)', symbol: 'E9', shape: [x, 7, 6, 7, 7, 7], kind: 'extended' },
  { name: 'D/F# (inversion)', symbol: 'D/F#', shape: [2, x, 0, 2, 3, 2], kind: 'inversion' },
  { name: 'C/G (inversion)', symbol: 'C/G', shape: [3, 3, 2, 0, 1, 0], kind: 'inversion' },
  { name: 'Double stop G4 B4', symbol: null, shape: [x, x, x, x, 8, 7], kind: 'double-stop' },
  { name: 'Double stop D4 F#4', symbol: null, shape: [x, x, x, 7, 7, x], kind: 'double-stop' },
  { name: 'Adjacent semitones E4 F4', symbol: null, shape: [x, x, x, x, 6, 0], kind: 'semitone' },
  { name: 'Octave A2 + A3', symbol: null, shape: [x, 0, 7, x, x, x], kind: 'octave' },
  { name: 'Octave E3 + E4 (shape)', symbol: null, shape: [x, x, 2, x, 5, x], kind: 'octave' },
  { name: 'C major arpeggio (ringing)', symbol: 'C', shape: [x, 3, 2, 0, 1, 0], kind: 'arpeggio', spread: 0.12 },
  { name: 'Am arpeggio (ringing)', symbol: 'Am', shape: [x, 0, 2, 2, 1, 0], kind: 'arpeggio', spread: 0.12 },
];

export function caseMidis(c: ChordCase, tuning = STANDARD.strings): number[] {
  return c.shape.flatMap((f, s) => (f === null ? [] : [tuning[s] + f])).sort((a, b) => a - b);
}
