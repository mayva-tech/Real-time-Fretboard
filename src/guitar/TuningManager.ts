import { midiToNoteName, noteNameToMidi } from '../utils/FrequencyUtils';

export interface Tuning {
  id: string;
  name: string;
  /** MIDI note per string, index 0 = lowest-pitched string (string 6 on a 6-string). */
  strings: number[];
}

const t = (id: string, name: string, notes: string): Tuning => ({ id, name, strings: notes.split(' ').map(noteNameToMidi) });

export const TUNINGS: Tuning[] = [
  t('standard', 'Standard E', 'E2 A2 D3 G3 B3 E4'),
  t('eb-standard', 'E♭ standard', 'Eb2 Ab2 Db3 Gb3 Bb3 Eb4'),
  t('d-standard', 'D standard', 'D2 G2 C3 F3 A3 D4'),
  t('c-standard', 'C standard', 'C2 F2 Bb2 Eb3 G3 C4'),
  t('drop-d', 'Drop D', 'D2 A2 D3 G3 B3 E4'),
  t('drop-c', 'Drop C', 'C2 G2 C3 F3 A3 D4'),
  t('open-g', 'Open G', 'D2 G2 D3 G3 B3 D4'),
  t('open-d', 'Open D', 'D2 A2 D3 F#3 A3 D4'),
  t('dadgad', 'DADGAD', 'D2 A2 D3 G3 A3 D4'),
];

export const STANDARD = TUNINGS[0];

export function tuningById(id: string): Tuning | undefined {
  return TUNINGS.find((x) => x.id === id);
}

/** String number as guitarists count it: 1 = highest-pitched string. */
export function stringNumber(index: number, count = 6): number {
  return count - index;
}

export function describeTuning(strings: number[]): string {
  return strings.map((m) => midiToNoteName(m)).join(' ');
}

/** Effective open-string pitches with a capo. */
export function withCapo(strings: number[], capo: number): number[] {
  return strings.map((m) => m + capo);
}

export function matchPreset(strings: number[]): Tuning | null {
  return TUNINGS.find((x) => x.strings.length === strings.length && x.strings.every((m, i) => m === strings[i])) ?? null;
}
