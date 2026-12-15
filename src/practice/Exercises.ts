import { CHORD_BY_ID, chordPcs } from '../theory/ChordEngine';
import { diatonicChords } from '../theory/CircleOfFifths';
import { INTERVAL_LONG, mod12 } from '../theory/NoteUtils';
import { spell, type ScaleContext } from '../theory/ScaleEngine';

export type ExerciseId = 'free' | 'note-find' | 'scale' | 'pattern' | 'arpeggio' | 'chord-tone' | 'interval' | 'ear' | 'picking' | 'bend' | 'vibrato';

export const EXERCISES: { id: ExerciseId; label: string; description: string }[] = [
  { id: 'free', label: 'Free improvisation', description: 'Play freely in the selected key. Tracks scale compatibility, accuracy and coverage.' },
  { id: 'note-find', label: 'Fretboard note memorisation', description: 'A random note name appears — find and play it anywhere (optionally on a given string).' },
  { id: 'scale', label: 'Scale memorisation', description: 'Play the selected scale degree by degree, ascending.' },
  { id: 'pattern', label: 'Scale pattern (box / CAGED / 3NPS)', description: 'Play the selected pattern note by note, up and back down, in the exact octave. Choose the pattern under Key & scale (pentatonic boxes, CAGED shapes, 3-notes-per-string).' },
  { id: 'arpeggio', label: 'Arpeggio practice', description: 'Play the arpeggio of a diatonic chord in order: root, 3rd, 5th, 7th.' },
  { id: 'chord-tone', label: 'Chord-tone targeting', description: 'Hit any chord tone of the displayed chord.' },
  { id: 'interval', label: 'Interval recognition', description: 'Play the requested interval above the given note.' },
  { id: 'ear', label: 'Ear training', description: 'Listen to a note, then find it on your guitar (use headphones to avoid mic bleed).' },
  { id: 'picking', label: 'Alternate picking / timing', description: 'Pick one note per click of the metronome; measures timing accuracy.' },
  { id: 'bend', label: 'String-bending accuracy', description: 'Bend the requested note up a whole step and hold it in tune.' },
  { id: 'vibrato', label: 'Vibrato consistency', description: 'Hold any note with even vibrato for 3 seconds.' },
];

export interface Prompt {
  text: string;
  sub?: string;
  /** pitch classes accepted as correct */
  accept: number[];
  /** exact MIDI notes (when octave matters) */
  acceptMidi?: number[];
  string?: number;
  /** pitch classes to show as targets on the neck (when hints are on) */
  hint: number[];
  /** for ear training: notes to play */
  play?: number[];
  sequence?: number[]; // for multi-step prompts (scale / arpeggio): remaining pcs
  /** exact MIDI notes of a multi-step prompt (pattern drills: octave matters) */
  midiSequence?: number[];
  step?: number;
}

/**
 * The notes of a fretboard pattern in playing order: ascending through the pattern and
 * back down, one entry per distinct pitch (Phase 6, §28). Positions come from
 * patternPositions(), so boxes, CAGED and 3NPS patterns share one definition.
 */
export function patternSequence(positions: Set<string>, tuning: number[]): number[] {
  const midis = [...new Set([...positions].map((k) => { const [st, f] = k.split(':').map(Number); return tuning[st] + f; }))].sort((a, b) => a - b);
  if (midis.length < 2) return midis;
  return [...midis, ...midis.slice(0, -1).reverse()];
}

export function patternPrompt(seq: number[], step: number, ctx: ScaleContext, label: string): Prompt {
  const m = seq[step];
  const up = step < Math.ceil(seq.length / 2);
  return {
    text: `Play ${spell(ctx, mod12(m))}${Math.floor(m / 12) - 1}`,
    sub: `${label} · note ${step + 1} of ${seq.length} (${up ? 'up' : 'down'})`,
    accept: [mod12(m)], acceptMidi: [m], hint: [mod12(m)], midiSequence: seq, step,
  };
}

const rand = <T,>(a: T[]): T => a[Math.floor(Math.random() * a.length)];

export function makePrompt(id: ExerciseId, ctx: ScaleContext, tuning: number[]): Prompt | null {
  const scalePcs = [...ctx.pcs];
  switch (id) {
    case 'note-find': {
      const pc = Math.floor(Math.random() * 12);
      const string = Math.random() < 0.5 ? Math.floor(Math.random() * tuning.length) : undefined;
      return { text: `Play ${spell(ctx, pc)}`, sub: string !== undefined ? `on string ${tuning.length - string}` : 'anywhere on the neck', accept: [pc], string, hint: [pc] };
    }
    case 'scale': {
      const seq = ctx.scale.semitones.map((s) => mod12(ctx.rootPc + s)).concat(ctx.rootPc);
      return { text: `Play ${spell(ctx, seq[0])}`, sub: `degree 1 of ${seq.length - 1} (+ octave)`, accept: [seq[0]], hint: [seq[0]], sequence: seq, step: 0 };
    }
    case 'arpeggio': {
      const mode = ctx.scale.minorish ? 'minor' : 'major';
      const ch = rand(diatonicChords(ctx.rootPc, mode, true));
      const seq = chordPcs(ch.rootPc, ch.type);
      return { text: `${ch.symbol} arpeggio — play ${spell(ctx, seq[0])}`, sub: `${ch.roman} · step 1 of ${seq.length}`, accept: [seq[0]], hint: [seq[0]], sequence: seq, step: 0 };
    }
    case 'chord-tone': {
      const mode = ctx.scale.minorish ? 'minor' : 'major';
      const ch = rand(diatonicChords(ctx.rootPc, mode, true));
      const pcs = chordPcs(ch.rootPc, ch.type);
      return { text: `Target a chord tone of ${ch.symbol}`, sub: `${ch.roman} — ${pcs.map((p) => spell(ctx, p)).join(' ')}`, accept: pcs, hint: pcs };
    }
    case 'interval': {
      const base = rand(scalePcs.length ? scalePcs : [0]);
      const iv = 1 + Math.floor(Math.random() * 11);
      const target = mod12(base + iv);
      return { text: `Play a ${INTERVAL_LONG[iv]} above ${spell(ctx, base)}`, sub: 'any octave', accept: [target], hint: [target] };
    }
    case 'ear': {
      const midi = 52 + Math.floor(Math.random() * 17);
      return { text: 'Listen… then play the note you heard', sub: 'press “Replay” to hear it again', accept: [mod12(midi)], hint: [], play: [midi] };
    }
    case 'bend': {
      const midi = rand([62, 64, 66, 67, 69, 71, 72, 74, 76]);
      return { text: `Bend ${spell(ctx, mod12(midi))} up a whole step`, sub: `target: ${spell(ctx, mod12(midi + 2))} (+200 cents)`, accept: [mod12(midi)], hint: [mod12(midi)] };
    }
    case 'vibrato':
      return { text: 'Hold a note with steady vibrato', sub: 'aim for 4–7 Hz, ±20–40 cents', accept: [], hint: [] };
    case 'picking':
      return { text: 'Pick one note per click', sub: 'stay on the beat', accept: [], hint: [] };
    default:
      return null;
  }
}

export function advanceSequence(p: Prompt, ctx: ScaleContext): Prompt | null {
  if (p.midiSequence) {
    const step = (p.step ?? 0) + 1;
    return step < p.midiSequence.length ? patternPrompt(p.midiSequence, step, ctx, p.sub?.split(' · ')[0] ?? 'Pattern') : null;
  }
  if (!p.sequence) return null;
  const step = (p.step ?? 0) + 1;
  if (step >= p.sequence.length) return null;
  const pc = p.sequence[step];
  const base = p.text.includes('arpeggio') ? p.text.replace(/play .*$/, `play ${spell(ctx, pc)}`) : `Play ${spell(ctx, pc)}`;
  return { ...p, text: base, sub: p.text.includes('arpeggio') ? `step ${step + 1} of ${p.sequence.length}` : `degree ${step + 1} of ${p.sequence.length - 1}${step === p.sequence.length - 1 ? ' (octave)' : ''}`, accept: [pc], hint: [pc], step };
}

export { CHORD_BY_ID };
