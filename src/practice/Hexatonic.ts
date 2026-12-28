import { boxPositions, generateArpeggios, type ArpeggioChord, type ArpeggioExercise, type Pos } from './ArpeggioGenerator';
import { CHORD_BY_ID } from '../theory/ChordEngine';
import { getScale, scaleContext, spell } from '../theory/ScaleEngine';
import { mod12 } from '../theory/NoteUtils';

/**
 * Hexatonic arpeggio practice: arpeggios built from a six-note scale, played in one hand
 * position. Every chord below is made only of notes of its scale, and so are the passing
 * notes. The lines come from ArpeggioGenerator; the run is the plain scale up and down.
 * Pure and deterministic.
 */

export type HexStyle = 'melodic' | 'chord-tones' | 'run';

export interface HexScale {
  /** id in ScaleEngine */
  id: string;
  /** what sets the scale apart, for the player */
  about: string;
  /** the chords of the exercise: semitones above the key, chord type */
  chords: [number, string][];
}

export const HEX_SCALES: HexScale[] = [
  { id: 'minor-hexatonic', about: 'Minor pentatonic plus the 2nd', chords: [[0, 'min'], [10, 'maj'], [3, 'maj'], [0, 'min']] },
  { id: 'blues', about: 'Minor pentatonic plus the ♭5', chords: [[0, 'm7'], [3, 'maj'], [0, 'dim'], [0, 'min']] },
  { id: 'major-hexatonic', about: 'Major scale without the 7th', chords: [[0, 'maj'], [2, 'min'], [5, 'maj'], [0, 'maj']] },
  { id: 'lydian-hexatonic', about: 'Two major triads a whole step apart', chords: [[0, 'maj'], [2, 'maj'], [9, 'min'], [0, 'maj']] },
  { id: 'whole-tone', about: 'Two augmented triads a whole step apart', chords: [[0, 'aug'], [2, 'aug'], [6, 'aug'], [0, 'aug']] },
];

/** frets of a position: in standard tuning every note of the scale lies under the hand, without gaps between strings */
export const HEX_SPAN = 5;

export interface HexOptions {
  rootPc: number;
  scaleId: string;
  tuning: number[];
  fretCount: number;
  capo?: number;
  maxFrets?: number[] | null;
  /** lowest fret of the position (see hexPositions) */
  position: number;
  /** frets the line may use: 5, or 4 for one finger per fret */
  span?: number;
  style?: HexStyle;
  seed?: number;
  tempo?: number;
}

const hexScale = (id: string) => HEX_SCALES.find((h) => h.id === id) ?? HEX_SCALES[0];

export function hexChords(rootPc: number, scaleId: string): ArpeggioChord[] {
  const h = hexScale(scaleId);
  const ctx = scaleContext(rootPc, getScale(h.id));
  return h.chords.map(([step, typeId]) => {
    const pc = mod12(rootPc + step);
    return { rootPc: pc, typeId, symbol: spell(ctx, pc) + CHORD_BY_ID[typeId].suffix, start: 0, end: 0, tabFret: null, tabMidi: null, anchorMidi: null };
  });
}

/**
 * The hand positions along the neck: one starting at each scale note of the lowest string,
 * plus the first position when it has open scale notes. Lowest fret of each, ascending.
 */
export function hexPositions(o: Pick<HexOptions, 'rootPc' | 'scaleId' | 'tuning' | 'fretCount' | 'capo' | 'maxFrets'>): number[] {
  const capo = o.capo ?? 0;
  const { pcs } = scaleContext(o.rootPc, getScale(o.scaleId));
  const top = Math.min(o.fretCount, ...(o.maxFrets ?? []));
  const out: number[] = [];
  for (let lo = capo + 1; lo + HEX_SPAN - 1 <= top; lo++) {
    if (pcs.has(mod12(o.tuning[0] + lo)) || (lo === capo + 1 && pcs.has(mod12(o.tuning[0] + capo)))) out.push(lo);
  }
  return out;
}

/** Where to start: the position with the key note on the lowest string nearest the 6th fret. */
export function homePosition(positions: number[], o: Pick<HexOptions, 'rootPc' | 'tuning' | 'capo'>): number {
  const capo = o.capo ?? 0;
  const onRoot = positions.filter((lo) => mod12(o.tuning[0] + lo - o.rootPc) === 0 || (lo === capo + 1 && mod12(o.tuning[0] + capo - o.rootPc) === 0));
  return [...(onRoot.length ? onRoot : positions)].sort((a, b) => Math.abs(a - 6) - Math.abs(b - 6))[0] ?? capo + 1;
}

export function generateHexatonic(o: HexOptions): ArpeggioExercise {
  const span = o.span ?? HEX_SPAN;
  const scale = [...scaleContext(o.rootPc, getScale(hexScale(o.scaleId).id)).pcs];
  if (o.style === 'run') return run(o, span, scale);
  return generateArpeggios(hexChords(o.rootPc, o.scaleId), {
    tuning: o.tuning, fretCount: o.fretCount, capo: o.capo, maxFrets: o.maxFrets, span, tempo: o.tempo, style: o.style, seed: o.seed, scale, position: o.position,
  });
}

/** Every scale note of the position in eighth notes: from the lowest key note to the top, down to the bottom, back to the key note. */
function run(o: Omit<HexOptions, 'style'>, span: number, scale: number[]): ArpeggioExercise {
  const tempo = o.tempo ?? 80, step = 30 / tempo;
  const byPitch = new Map<number, Pos>();
  // a note found on two strings is played on the higher one
  for (const p of boxPositions(o.position, span, { tuning: o.tuning, fretCount: o.fretCount, capo: o.capo, maxFrets: o.maxFrets })) if (scale.includes(mod12(p.midi))) byPitch.set(p.midi, p);
  const notes = [...byPitch.values()].sort((a, b) => a.midi - b.midi);
  const root = notes.findIndex((p) => mod12(p.midi) === o.rootPc);
  if (root < 0) return { events: [], bars: [], tempo };
  const line = [...notes.slice(root), ...notes.slice(0, -1).reverse(), ...notes.slice(1, root + 1)];
  // the last note is held to the end of its bar
  const total = Math.ceil(line.length / 8) * 8;
  const events = line.map((p, i) => ({
    id: i + 1, midi: p.midi, string: p.string, fret: p.fret, start: i * step, duration: (i === line.length - 1 ? total - i : 1) * step * 0.95,
    confirmed: true, articulation: 'picked' as const, velocity: i % 8 === 0 ? 0.8 : i % 2 === 0 ? 0.65 : 0.5,
  }));
  const tonic = hexChords(o.rootPc, o.scaleId).at(-1)!;
  return { events, tempo, bars: [{ chord: tonic, frets: [o.position, Math.min(o.fretCount, o.position + span - 1)], start: 0, end: total * step }] };
}
