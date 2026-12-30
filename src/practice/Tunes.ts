/**
 * Tunes for chord melody practice: traditional melodies in the public domain and one
 * short study written for this app, each with a simple harmony. Pitches are semitones
 * above the key note, so a tune can be played in any key.
 *
 * Melody: one block per bar, "pitch:beats" (beats default to 1, "r" is a rest). A note
 * tied over a bar line is written again in the next bar, where a new chord supports it.
 * Chords: one block per bar, "root:type", with "@beat" when it does not start the bar.
 */

export interface Tune {
  id: string;
  title: string;
  /** where the melody comes from */
  source: string;
  about: string;
  beatsPerBar: 3 | 4;
  /** beats before the first full bar */
  pickup: number;
  /** key it is easiest to start in */
  keyPc: number;
  mode: 'major' | 'minor';
  tempo: number;
  melody: string;
  chords: string;
}

const ODE_A = '4 4 5 7 | 7 5 4 2 | 0 0 2 4';
const ODE_A_CHORDS = '0:maj | 7:7 | 9:min';

export const TUNES: Tune[] = [
  {
    id: 'ode-to-joy', title: 'Ode to Joy', source: 'Ludwig van Beethoven, 1824', about: 'Steps up and down the scale: the easiest one to start with',
    beatsPerBar: 4, pickup: 0, keyPc: 0, mode: 'major', tempo: 70,
    melody: `${ODE_A} | 4:1.5 2:.5 2:2 | ${ODE_A} | 2:1.5 0:.5 0:2 | 2 2 4 0 | 2 4:.5 5:.5 4 0 | 2 4:.5 5:.5 4 2 | 0 2 -5:2 | ${ODE_A} | 2:1.5 0:.5 0:2`,
    chords: `${ODE_A_CHORDS} | 0:maj 7:7@2 | ${ODE_A_CHORDS} | 7:7 0:maj@2 | 7:7 0:maj@2 | 7:7 0:maj@2 | 7:7 4:7@2 | 9:min 2:7@1 7:maj@2 | ${ODE_A_CHORDS} | 7:7 0:maj@2`,
  },
  {
    id: 'saints', title: 'When the Saints Go Marching In', source: 'Traditional', about: 'Long notes over the chords, with time to change grips',
    beatsPerBar: 4, pickup: 3, keyPc: 0, mode: 'major', tempo: 90,
    melody: '0 4 5 | 7:4 | 7 0 4 5 | 7:4 | 7 0 4 5 | 7:2 4:2 | 0:2 4:2 | 2:4 | 2 4 4 2 | 0:3 0 | 4:2 7 7 | 5:4 | 5:2 4 5 | 7:2 4:2 | 0:2 2:2 | 0:4',
    chords: '- | 0:maj | 0:maj | 0:maj | 0:maj | 0:maj | 0:maj | 7:7 | 7:7 | 0:maj | 0:7 | 5:maj | 5:min | 0:maj | 0:maj 7:7@2 | 0:maj',
  },
  {
    id: 'amazing-grace', title: 'Amazing Grace', source: 'New Britain, traditional, 1829', about: 'A slow waltz with one chord per bar',
    beatsPerBar: 3, pickup: 1, keyPc: 0, mode: 'major', tempo: 70,
    melody: '-5 | 0:2 4:.5 0:.5 | 4:2 2 | 0:2 -3 | -5:2 -5 | 0:2 4:.5 0:.5 | 4:2 2 | 7:3 | 7:2 4 | 7:2 4:.5 0:.5 | 4:2 2 | 0:2 -3 | -5:2 -5 | 0:2 4:.5 0:.5 | 4:2 2 | 0:3 | 0:2 r',
    chords: '- | 0:maj | 0:maj | 5:maj | 0:maj | 0:maj | 9:min | 7:maj | 7:7 | 0:maj | 0:7 | 5:maj | 0:maj | 0:maj | 9:min 7:7@2 | 0:maj | 0:maj',
  },
  {
    id: 'silent-night', title: 'Silent Night', source: 'Franz Xaver Gruber, 1818', about: 'A wide melody that takes the hand along the neck',
    beatsPerBar: 3, pickup: 0, keyPc: 7, mode: 'major', tempo: 75,
    melody: '7:1.5 9:.5 7 | 4:3 | 7:1.5 9:.5 7 | 4:3 | 14:2 14 | 11:3 | 12:2 12 | 7:3 | 9:2 9 | 12:1.5 11:.5 9 | 7:1.5 9:.5 7 | 4:3 | 9:2 9 | 12:1.5 11:.5 9 | 7:1.5 9:.5 7 | 4:3 | 14:2 14 | 17:1.5 14:.5 11 | 12:3 | 16:3 | 12 7 4 | 7:1.5 5:.5 2 | 0:3 | 0:3',
    chords: '0:maj | 0:maj | 0:maj | 0:maj | 7:7 | 7:7 | 0:maj | 0:maj | 5:maj | 5:maj | 0:maj | 0:maj | 5:maj | 5:maj | 0:maj | 0:maj | 7:7 | 7:7 | 0:maj | 0:maj | 0:maj | 7:7 | 0:maj | 0:maj',
  },
  {
    id: 'greensleeves', title: 'Greensleeves', source: 'Traditional English, 16th century', about: 'A minor key, with the raised 6th and 7th in the melody',
    beatsPerBar: 3, pickup: 1, keyPc: 4, mode: 'minor', tempo: 85,
    melody: '0 | 3:2 5 | 7:1.5 8:.5 7 | 5:2 2 | -2:1.5 0:.5 2 | 3:2 0 | 0:1.5 -1:.5 0 | 2:2 -1 | -5:2 0 | 3:2 5 | 7:1.5 8:.5 7 | 5:2 2 | -2:1.5 0:.5 2 | 3:1.5 2:.5 0 | -1:1.5 -3:.5 -1 | 0:3 | 0:3 | 10:3 | 10:1.5 9:.5 7 | 5:2 2 | -2:1.5 0:.5 2 | 3:2 0 | 0:1.5 -1:.5 0 | 2:2 -1 | -5:3 | 10:3 | 10:1.5 9:.5 7 | 5:2 2 | -2:1.5 0:.5 2 | 3:1.5 2:.5 0 | -1:1.5 -3:.5 -1 | 0:3 | 0:2 r',
    chords: '- | 0:min | 0:min | 10:maj | 10:maj | 0:min | 0:min | 7:maj | 7:maj | 0:min | 0:min | 10:maj | 10:maj | 0:min | 7:7 | 0:min | 0:min | 3:maj | 3:maj | 10:maj | 10:maj | 0:min | 0:min | 7:maj | 7:maj | 3:maj | 3:maj | 10:maj | 10:maj | 0:min | 7:7 | 0:min | 0:min',
  },
  {
    id: 'ii-v-i', title: 'ii–V–I study', source: 'Written for this app', about: 'Eight bars of seventh chords, the usual jazz movement',
    beatsPerBar: 4, pickup: 0, keyPc: 0, mode: 'major', tempo: 80,
    melody: '9:2 5 9 | 11:1.5 9:.5 7 5 | 4:2 7 11 | 9:2 7 4 | 5:2 9 12 | 11:2 7 5 | 4:2 7:2 | 4:4',
    chords: '2:m7 | 7:7 | 0:maj7 | 9:7 | 2:m7 | 7:7 | 0:maj7 | 0:maj7',
  },
];

export interface TuneNote { /** semitones above the key note */ step: number; /** beats from the start of the first bar shown */ start: number; beats: number }
export interface TuneChord { step: number; typeId: string; start: number }
export interface ParsedTune {
  notes: TuneNote[];
  chords: TuneChord[];
  /** length in beats, with the pickup in a full bar of its own */
  beats: number;
  /** beats before the first full bar line (0 without a pickup) */
  lead: number;
}

const blocks = (s: string) => s.split('|').map((b) => b.trim().split(/\s+/));

/** The notes and chords of a tune on one time line. A pickup sits at the end of a bar of its own. */
export function parseTune(t: Tune): ParsedTune {
  const lead = t.pickup ? t.beatsPerBar : 0;
  const notes: TuneNote[] = [];
  const melody = blocks(t.melody);
  melody.forEach((bar, i) => {
    let at = t.pickup && i === 0 ? t.beatsPerBar - t.pickup : i * t.beatsPerBar;
    for (const token of bar) {
      const [pitch, len] = token.split(':');
      const beats = len === undefined ? 1 : Number(len);
      if (pitch !== 'r') notes.push({ step: Number(pitch), start: at, beats });
      at += beats;
    }
  });
  const chords: TuneChord[] = [];
  blocks(t.chords).forEach((bar, i) => {
    for (const token of bar) {
      if (token === '-') continue;
      const [name, beat] = token.split('@');
      const [root, typeId] = name.split(':');
      chords.push({ step: Number(root), typeId, start: i * t.beatsPerBar + Number(beat ?? 0) });
    }
  });
  return { notes, chords, beats: melody.length * t.beatsPerBar, lead };
}
