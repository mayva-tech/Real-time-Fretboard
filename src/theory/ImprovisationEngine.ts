import { chordPcs, type ChordType } from './ChordEngine';
import { INTERVAL_LONG, mod12 } from './NoteUtils';
import { degreeLabel, spell, type ScaleContext } from './ScaleEngine';

export type NoteRole = 'chord-tone' | 'tension' | 'avoid' | 'chromatic';

export interface ImprovAdvice {
  noteName: string;
  role: NoteRole;
  degreeInKey: string;
  intervalToChordRoot: string;
  headline: string;
  explanation: string;
  chordTones: string[];
  tensions: string[];
  resolutionTargets: string[];
  resolutionPcs: number[];
  suggestedScales: string[];
}

/**
 * Explains *why* a note works (or creates tension) over the current chord,
 * rather than just telling the player what to play.
 */
export function adviseNote(pc: number, ctx: ScaleContext, chordRoot: number, chord: ChordType): ImprovAdvice {
  const tones = chordPcs(chordRoot, chord);
  const rel = mod12(pc - chordRoot);
  const name = spell(ctx, pc);
  const chordName = `${spell(ctx, chordRoot)}${chord.suffix}`;
  const inKey = ctx.pcs.has(pc);
  const isChordTone = tones.includes(pc);
  const has = (s: number) => chord.semitones.includes(s);
  const minor3 = has(3);

  // tensions = scale notes that are not chord tones; "avoid" = half-step above a chord tone (e.g. 4 over major)
  const tensionsPcs = [...ctx.pcs].filter((p) => !tones.includes(p));
  const avoid = !isChordTone && tones.some((t) => mod12(pc - t) === 1) && rel !== 1 && !(rel === 1 && has(10));

  let role: NoteRole;
  if (isChordTone) role = 'chord-tone';
  else if (!inKey) role = 'chromatic';
  else if (avoid) role = 'avoid';
  else role = 'tension';

  // resolution: nearest chord tones by half/whole step
  const targets = tones
    .map((t) => ({ t, d: Math.min(mod12(t - pc), mod12(pc - t)) }))
    .filter((x) => x.d > 0 && x.d <= 2)
    .sort((a, b) => a.d - b.d)
    .map((x) => x.t);
  // chord tones (other than the root) resolve to the most stable tones: root and 5th
  const stable = [chordRoot, mod12(chordRoot + 7)].filter((p) => tones.includes(p) && p !== pc);
  const resolutionPcs = isChordTone ? (rel === 0 ? [] : stable) : targets.length ? targets : [chordRoot];

  const ivl = INTERVAL_LONG[rel];
  let headline = `${name} is the ${ivl} of ${spell(ctx, chordRoot)}`;
  let explanation: string;
  switch (role) {
    case 'chord-tone':
      explanation = rel === 0
        ? `The root of ${chordName} — maximum stability, a natural landing note.`
        : `A chord tone of ${chordName}, so it sounds consonant and stable. ${rel === 3 || rel === 4 ? 'The 3rd defines the chord’s major/minor quality — great for outlining changes.' : rel === 10 || rel === 11 ? 'The 7th adds colour and wants to move by step to the next chord.' : ''}`;
      break;
    case 'tension':
      explanation = `Not in ${chordName}, but it is in the key — a colour/tension note (${degreeLabel(ctx, pc)} of the key). Resolve it by step to ${resolutionPcs.map((p) => spell(ctx, p)).join(' or ')} for a satisfying release.`;
      break;
    case 'avoid':
      explanation = `Sits a half-step above a chord tone, so it clashes if held over ${chordName}. Use it as a passing note and resolve down to ${resolutionPcs.map((p) => spell(ctx, p)).join(' or ')}.`;
      break;
    default:
      headline = `${name} is outside the key`;
      explanation = `Outside the selected scale. That is not a mistake: chromatic passing tones, blue notes and borrowed notes are common. Approach a chord tone (${resolutionPcs.map((p) => spell(ctx, p)).join(' or ')}) by half-step to make it sound intentional.`;
  }

  const suggestedScales: string[] = [];
  const r = spell(ctx, chordRoot);
  if (has(10) && has(4)) suggestedScales.push(`${r} Mixolydian`, `${r} major pentatonic + b7`, `${r} blues`);
  else if (has(10) && minor3) suggestedScales.push(`${r} minor pentatonic`, `${r} Dorian`, `${r} natural minor`);
  else if (has(11)) suggestedScales.push(`${r} major (Ionian)`, `${r} Lydian`, `${r} major pentatonic`);
  else if (minor3) suggestedScales.push(`${r} minor pentatonic`, `${r} natural minor`);
  else suggestedScales.push(`${r} major pentatonic`, `${r} major`);

  return {
    noteName: name,
    role,
    degreeInKey: degreeLabel(ctx, pc),
    intervalToChordRoot: ivl,
    headline,
    explanation,
    chordTones: tones.map((t) => spell(ctx, t)),
    tensions: tensionsPcs.map((t) => spell(ctx, t)),
    resolutionTargets: resolutionPcs.map((p) => spell(ctx, p)),
    resolutionPcs,
    suggestedScales,
  };
}
