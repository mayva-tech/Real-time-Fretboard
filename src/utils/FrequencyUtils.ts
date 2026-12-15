/** Equal-temperament helpers. All functions are pure and allocation-free. */

export const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

/** MIDI = 69 + 12 × log2(f / A4) — returns a fractional MIDI number. */
export function freqToMidi(freq: number, a4 = 440): number {
  return 69 + 12 * Math.log2(freq / a4);
}

export function midiToFreq(midi: number, a4 = 440): number {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

/** Cents deviation of `freq` from the nearest equal-tempered note. Range [-50, 50). */
export function centsOff(freq: number, a4 = 440): number {
  const m = freqToMidi(freq, a4);
  return (m - Math.round(m)) * 100;
}

export function centsBetween(f1: number, f2: number): number {
  return 1200 * Math.log2(f2 / f1);
}

export function pitchClass(midi: number): number {
  return ((Math.round(midi) % 12) + 12) % 12;
}

export function midiToOctave(midi: number): number {
  return Math.floor(Math.round(midi) / 12) - 1;
}

export function midiToName(midi: number, preferFlats = false): string {
  const names = preferFlats ? FLAT_NAMES : SHARP_NAMES;
  return names[pitchClass(midi)];
}

/** Scientific pitch notation, e.g. 40 → "E2". */
export function midiToNoteName(midi: number, preferFlats = false): string {
  return `${midiToName(midi, preferFlats)}${midiToOctave(midi)}`;
}

const NAME_TO_PC: Record<string, number> = {
  C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, 'E#': 5, F: 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11,
};

export function nameToPc(name: string): number {
  const pc = NAME_TO_PC[name];
  if (pc === undefined) throw new Error(`Unknown note name: ${name}`);
  return pc;
}

/** "E2" → 40, "A#3" → 58, "Bb3" → 58 */
export function noteNameToMidi(note: string): number {
  const m = /^([A-G](?:#|b)?)(-?\d+)$/.exec(note.trim());
  if (!m) throw new Error(`Invalid note: ${note}`);
  return nameToPc(m[1]) + (parseInt(m[2], 10) + 1) * 12;
}

export interface NoteInfo {
  midi: number; // rounded MIDI note number
  exactMidi: number;
  name: string; // pitch class name
  octave: number;
  fullName: string;
  cents: number;
  freq: number;
}

export function analyzeFrequency(freq: number, a4 = 440, preferFlats = false): NoteInfo {
  const exactMidi = freqToMidi(freq, a4);
  const midi = Math.round(exactMidi);
  return {
    midi,
    exactMidi,
    name: midiToName(midi, preferFlats),
    octave: midiToOctave(midi),
    fullName: midiToNoteName(midi, preferFlats),
    cents: (exactMidi - midi) * 100,
    freq,
  };
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function gainToDb(g: number): number {
  return g <= 1e-9 ? -180 : 20 * Math.log10(g);
}
