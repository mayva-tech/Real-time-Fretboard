import { CHORD_BY_ID, type ChordType } from './ChordEngine';
import { mod12, pcName, prefersFlats } from './NoteUtils';

/** Major keys clockwise from C. */
export const CIRCLE_MAJOR_PCS = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];
export const CIRCLE_MAJOR_NAMES = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'Db', 'Ab', 'Eb', 'Bb', 'F'];
export const CIRCLE_MINOR_NAMES = ['Am', 'Em', 'Bm', 'F#m', 'C#m', 'G#m', 'D#m', 'Bbm', 'Fm', 'Cm', 'Gm', 'Dm'];
export const KEY_SIGNATURES = ['0', '1♯', '2♯', '3♯', '4♯', '5♯', '6♯/6♭', '5♭', '4♭', '3♭', '2♭', '1♭'];

export interface DiatonicChord {
  roman: string;
  rootPc: number;
  type: ChordType;
  symbol: string;
  function: 'tonic' | 'subdominant' | 'dominant';
}

const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11];
const MINOR_STEPS = [0, 2, 3, 5, 7, 8, 10];

export function diatonicChords(tonicPc: number, mode: 'major' | 'minor', sevenths = false): DiatonicChord[] {
  const flats = prefersFlats(tonicPc, mode === 'minor');
  const steps = mode === 'major' ? MAJOR_STEPS : MINOR_STEPS;
  const triadIds = mode === 'major' ? ['maj', 'min', 'min', 'maj', 'maj', 'min', 'dim'] : ['min', 'dim', 'maj', 'min', 'min', 'maj', 'maj'];
  const seventhIds = mode === 'major' ? ['maj7', 'm7', 'm7', 'maj7', '7', 'm7', 'm7b5'] : ['m7', 'm7b5', 'maj7', 'm7', 'm7', 'maj7', '7'];
  const romans = mode === 'major' ? ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'] : ['i', 'ii°', 'III', 'iv', 'v', 'VI', 'VII'];
  const fn: DiatonicChord['function'][] = mode === 'major'
    ? ['tonic', 'subdominant', 'tonic', 'subdominant', 'dominant', 'tonic', 'dominant']
    : ['tonic', 'subdominant', 'tonic', 'subdominant', 'dominant', 'subdominant', 'dominant'];
  return steps.map((s, i) => {
    const t = CHORD_BY_ID[(sevenths ? seventhIds : triadIds)[i]];
    const rootPc = mod12(tonicPc + s);
    return { roman: romans[i], rootPc, type: t, symbol: `${pcName(rootPc, flats)}${t.suffix}`, function: fn[i] };
  });
}

export interface Progression {
  name: string;
  degrees: number[]; // indexes into diatonicChords
  style: string;
}

export const MAJOR_PROGRESSIONS: Progression[] = [
  { name: 'I – IV – V – I', degrees: [0, 3, 4, 0], style: 'Rock / folk / blues' },
  { name: 'I – V – vi – IV', degrees: [0, 4, 5, 3], style: 'Pop' },
  { name: 'ii – V – I', degrees: [1, 4, 0], style: 'Jazz cadence' },
  { name: 'I – vi – IV – V', degrees: [0, 5, 3, 4], style: '50s doo-wop' },
  { name: 'vi – IV – I – V', degrees: [5, 3, 0, 4], style: 'Pop (minor feel)' },
  { name: 'I – IV – I – V', degrees: [0, 3, 0, 4], style: 'Country / blues' },
];

export const MINOR_PROGRESSIONS: Progression[] = [
  { name: 'i – VI – III – VII', degrees: [0, 5, 2, 6], style: 'Epic pop / rock' },
  { name: 'i – iv – v – i', degrees: [0, 3, 4, 0], style: 'Natural minor cadence' },
  { name: 'i – VII – VI – VII', degrees: [0, 6, 5, 6], style: 'Aeolian rock' },
  { name: 'ii° – v – i', degrees: [1, 4, 0], style: 'Minor ii–V–i' },
  { name: 'i – iv – VII – III', degrees: [0, 3, 6, 2], style: 'Circle progression' },
];

export interface SecondaryDominant {
  symbol: string;
  target: string;
  explanation: string;
}

export function secondaryDominants(tonicPc: number, mode: 'major' | 'minor'): SecondaryDominant[] {
  const flats = prefersFlats(tonicPc, mode === 'minor');
  return diatonicChords(tonicPc, mode)
    .filter((c) => c.type.id !== 'dim' && c.roman.toLowerCase() !== 'i')
    .map((c) => {
      const domRoot = mod12(c.rootPc + 7);
      return {
        symbol: `${pcName(domRoot, flats)}7`,
        target: c.symbol,
        explanation: `V7/${c.roman}: the dominant of ${c.symbol}. Its 3rd (${pcName(domRoot + 4, flats)}) leads up a half-step to ${pcName(c.rootPc, flats)}.`,
      };
    });
}

export function borrowedChords(tonicPc: number, mode: 'major' | 'minor'): { symbol: string; roman: string; explanation: string }[] {
  const flats = true;
  if (mode === 'major') {
    const p = (s: number, suf: string) => `${pcName(tonicPc + s, flats)}${suf}`;
    return [
      { symbol: p(5, 'm'), roman: 'iv', explanation: 'Minor iv borrowed from the parallel minor; its b6 gives a bittersweet pull back to I.' },
      { symbol: p(10, ''), roman: 'bVII', explanation: 'bVII (Mixolydian/Aeolian) — classic rock “backdoor” to I.' },
      { symbol: p(8, ''), roman: 'bVI', explanation: 'bVI from the parallel minor — dramatic, cinematic colour.' },
      { symbol: p(3, ''), roman: 'bIII', explanation: 'bIII from the parallel minor — common in rock.' },
    ];
  }
  const p = (s: number, suf: string) => `${pcName(tonicPc + s, prefersFlats(tonicPc, true))}${suf}`;
  return [
    { symbol: p(7, '7'), roman: 'V7', explanation: 'Major V7 from harmonic minor — the raised 7th creates a strong leading tone.' },
    { symbol: p(5, ''), roman: 'IV', explanation: 'Major IV from Dorian — brighter minor sound (natural 6th).' },
    { symbol: p(0, ''), roman: 'I', explanation: 'Picardy third — ending a minor piece on a major tonic.' },
  ];
}

export function scaleSuggestions(mode: 'major' | 'minor'): string[] {
  return mode === 'major'
    ? ['Major (Ionian)', 'Major pentatonic', 'Mixolydian over the V chord', 'Lydian over the IV chord']
    : ['Natural minor (Aeolian)', 'Minor pentatonic', 'Blues', 'Dorian (brighter)', 'Harmonic minor over the V chord'];
}
