import { rateShape } from '../guitar/ChordFingering';
import type { TabEvent } from '../guitar/TablatureGenerator';
import { CHORD_BY_ID, chordPcs } from '../theory/ChordEngine';
import { mod12, pcName, prefersFlats } from '../theory/NoteUtils';
import type { ArpeggioBar, ArpeggioExercise, Pos } from './ArpeggioGenerator';
import { parseTune, type Tune } from './Tunes';

/**
 * Chord melody practice: a tune arranged for one guitar, the melody on top and a chord
 * under it wherever the harmony changes and at the start of each bar.
 *  - every chord is a shape a hand can hold (at most 4 fingers) inside a box of SPAN
 *    frets, open strings exempt, and the melody is always its highest note;
 *  - the melody notes that follow lie in the same box, so the hand only moves between
 *    chords, and as little as possible;
 *  - a chord rings until the next one, unless a melody note needs its string or fingers.
 * The three steps (melody, melody and bass, chord melody) use the same fingering, so
 * each one adds notes to what the hand already knows. Pure and deterministic.
 */

export type ChordMelodyLevel = 'melody' | 'bass' | 'full';
/** where the hand plays: near the nut with open strings, or in the middle of the neck */
export type NeckArea = 'low' | 'middle';

/** frets covered by the hand: one finger per fret, no stretching */
export const SPAN = 4;
/** bars in one part of a tune */
export const PART_BARS = 4;

export interface ChordMelodyOptions {
  /** key note; the tune's own key when left out */
  keyPc?: number;
  /** default: low */
  area?: NeckArea;
  tuning: number[];
  fretCount: number;
  capo?: number;
  /** highest comfortable fret per string (see comfortFrets) */
  maxFrets?: number[] | null;
}

export interface ArrangedNote extends Pos {
  /** beats */
  start: number;
  beats: number;
  role: 'melody' | 'bass' | 'inner';
}

export interface ArrangedChord {
  rootPc: number;
  typeId: string;
  symbol: string;
  /** hand position: lowest and highest fret of the box */
  frets: [number, number];
  start: number;
  end: number;
  /** fret per string, low string first; null for a pickup, which has no chord */
  grip: (number | null)[] | null;
}

export interface Arrangement {
  notes: ArrangedNote[];
  chords: ArrangedChord[];
  beats: number;
  lead: number;
  pickup: number;
  beatsPerBar: number;
  keyPc: number;
  mode: 'major' | 'minor';
}

interface Tone { midi: number; start: number; beats: number }
interface Segment { rootPc: number; typeId: string; strike: boolean; tones: Tone[]; end: number }
interface Placed { lo: number; grip: (number | null)[] | null; line: Pos[]; /** index of the melody note at which the chord lets go */ release: number; cost: number }

/** Hand positions kept per box while looking for the best path. */
const KEEP = 3;

/** One segment per chord and bar; notes before the first chord make a segment of their own. */
function segmentsOf(tune: Tune, keyMidi: number): Segment[] {
  const t = parseTune(tune);
  const keyPc = mod12(keyMidi);
  const out: Segment[] = [];
  let chordAt = -1;
  for (const n of t.notes) {
    const i = t.chords.findLastIndex((c) => c.start <= n.start + 1e-6);
    const chord = t.chords[Math.max(0, i)];
    if (!out.length || i !== chordAt) {
      out.push({ rootPc: mod12(keyPc + chord.step), typeId: chord.typeId, strike: i >= 0, tones: [], end: 0 });
      chordAt = i;
    }
    out[out.length - 1].tones.push({ midi: keyMidi + n.step, start: n.start, beats: n.beats });
  }
  out.forEach((s, i) => { s.end = out[i + 1]?.tones[0].start ?? t.beats; });
  return out;
}

/** The key note's octave that puts the tune in range: around the top open string, or a little above it for the middle of the neck. */
function placeKey(tune: Tune, keyPc: number, o: ChordMelodyOptions): number {
  const steps = parseTune(tune).notes.map((n) => n.step);
  const centre = (Math.min(...steps) + Math.max(...steps)) / 2;
  const goal = o.tuning[o.tuning.length - 1] + (o.capo ?? 0) + (o.area === 'middle' ? 5 : 0);
  const base = keyPc + 12 * Math.round((goal - centre - keyPc) / 12);
  // the lowest note still needs two strings under it
  const low = o.tuning[Math.min(2, o.tuning.length - 1)] + (o.capo ?? 0);
  return base + Math.min(...steps) < low ? base + 12 : base;
}

/** Shapes for one chord under one melody note, cheapest first. */
function gripsFor(rootPc: number, typeId: string, melody: Pos, lo: number, o: ChordMelodyOptions): { shape: (number | null)[]; cost: number }[] {
  const capo = o.capo ?? 0;
  const type = CHORD_BY_ID[typeId];
  const tones = chordPcs(rootPc, type);
  const has = (steps: number[]) => type.semitones.filter((s) => steps.includes(s)).map((s) => mod12(rootPc + s));
  const third = has([3, 4]), seventh = has([9, 10, 11]);
  const melodyPc = mod12(melody.midi);
  const options = o.tuning.slice(0, melody.string).map((open, string) => {
    const out: number[] = [];
    if (tones.includes(mod12(open + capo)) && open + capo < melody.midi) out.push(capo);
    const top = Math.min(lo + SPAN - 1, o.fretCount, o.maxFrets?.[string] ?? Infinity);
    for (let f = Math.max(lo, capo + 1); f <= top; f++) if (tones.includes(mod12(open + f)) && open + f < melody.midi) out.push(f);
    return out;
  });
  const found: { shape: (number | null)[]; cost: number }[] = [];
  const shape: (number | null)[] = Array(o.tuning.length).fill(null);
  shape[melody.string] = melody.fret;
  const rate = (count: number) => {
    const played = rateShape(shape, { tuning: o.tuning, fretCount: o.fretCount, capo });
    if (!played) return;
    const midis = played.positions.map((p) => p.midi);
    // voices in order, so that the melody is on top and the bass at the bottom
    if (midis.some((m, i) => i > 0 && m <= midis[i - 1])) return;
    const pcs = new Set(midis.map(mod12));
    const bass = mod12(midis[0]);
    let cost = played.cost;
    if (bass !== rootPc) cost += bass === mod12(rootPc + 7) || third.includes(bass) ? 1 : 2.5;
    if (third.length && !third.some((p) => pcs.has(p))) cost += 3;
    if (seventh.length && !seventh.some((p) => pcs.has(p))) cost += 1.5;
    if (!pcs.has(rootPc)) cost += 0.6;
    cost += [0, 8, 3, 0.7, 0, 0.3, 0.9][count] ?? 1.5;
    // two low notes close together sound muddy; a semitone against the melody clashes
    if (midis.length > 2 && midis[0] < 52 && midis[1] - midis[0] < 5) cost += 0.6;
    if (midis.slice(0, -1).some((m) => mod12(melodyPc - mod12(m)) === 1 || mod12(mod12(m) - melodyPc) === 1)) cost += 0.8;
    // open strings under a hand far up the neck
    if (lo > capo + 3) cost += 0.25 * played.positions.filter((p) => p.fret === capo).length;
    found.push({ shape: [...shape], cost });
  };
  // from the melody down, at most one string skipped between two played ones
  const pick = (string: number, count: number, gap: number) => {
    rate(count);
    if (string < 0 || count >= 5) return;
    for (let s = string; s >= Math.max(0, string - 1 + gap); s--) {
      for (const f of options[s]) {
        shape[s] = f;
        pick(s - 1, count + 1, s < string ? 1 : gap);
        shape[s] = null;
      }
    }
  };
  pick(melody.string - 1, 1, 0);
  return found.sort((a, b) => a.cost - b.cost).slice(0, KEEP);
}

/** The places of a pitch inside the box, on any string. */
function spots(midi: number, lo: number, o: ChordMelodyOptions): Pos[] {
  const capo = o.capo ?? 0;
  return o.tuning.flatMap((open, string) => {
    const fret = midi - open;
    if (fret > Math.min(o.fretCount, o.maxFrets?.[string] ?? Infinity)) return [];
    const inBox = fret > capo && fret >= lo && fret < lo + SPAN;
    return inBox || (fret === capo && lo <= capo + 3) ? [{ string, fret, midi }] : [];
  });
}

/** The melody after the chord, in the same box, keeping the chord down as long as the fingers allow. */
function playOn(tones: Tone[], first: Pos | null, grip: (number | null)[] | null, lo: number, o: ChordMelodyOptions): Omit<Placed, 'lo' | 'grip'> | null {
  const line: Pos[] = first ? [first] : [];
  let cost = 0, release = tones.length;
  for (let i = line.length; i < tones.length; i++) {
    const places = spots(tones[i].midi, lo, o);
    if (!places.length) return null;
    let best: { p: Pos; cost: number; holds: boolean } | null = null;
    for (const p of places) {
      let c = 0.1 * (o.tuning.length - 1 - p.string);
      const prev = line[i - 1];
      if (prev) c += 0.3 * Math.max(0, Math.abs(prev.string - p.string) - 1);
      let holds = false;
      if (grip && release === tones.length && first) {
        const shape = [...grip];
        shape[first.string] = null;
        const taken = shape[p.string] !== null && shape[p.string] !== p.fret;
        shape[p.string] = p.fret;
        holds = !taken && rateShape(shape, { tuning: o.tuning, fretCount: o.fretCount, capo: o.capo ?? 0 }) !== null;
        if (!holds) c += 0.5;
      }
      if (!best || c < best.cost) best = { p, cost: c, holds };
    }
    line.push(best!.p);
    cost += best!.cost;
    if (!best!.holds && release === tones.length) release = i;
  }
  return { line, cost, release };
}

function placesFor(seg: Segment, o: ChordMelodyOptions, memo: Map<string, { shape: (number | null)[]; cost: number }[]>): Placed[] {
  const capo = o.capo ?? 0;
  const out: Placed[] = [];
  // low: stay near the nut; middle: between the 5th and the 12th fret
  const away = (lo: number) => (o.area === 'middle' ? 0.3 * Math.max(0, 5 - lo + capo) + 0.15 * Math.max(0, lo - capo - 9) : 0.2 * (lo - capo - 1));
  for (let lo = capo + 1; lo <= Math.max(capo + 1, o.fretCount - SPAN + 1); lo++) {
    const here: Placed[] = [];
    if (!seg.strike) {
      const r = playOn(seg.tones, null, null, lo, o);
      if (r) here.push({ lo, grip: null, ...r });
    } else {
      for (const top of spots(seg.tones[0].midi, lo, o)) {
        const key = `${seg.rootPc} ${seg.typeId} ${top.string} ${top.fret} ${lo}`;
        let grips = memo.get(key);
        if (!grips) memo.set(key, (grips = gripsFor(seg.rootPc, seg.typeId, top, lo, o)));
        for (const g of grips) {
          const r = playOn(seg.tones, top, g.shape, lo, o);
          if (r) here.push({ lo, grip: g.shape, line: r.line, release: r.release, cost: r.cost + g.cost });
        }
      }
    }
    out.push(...here.sort((a, b) => a.cost - b.cost).slice(0, KEEP).map((p) => ({ ...p, cost: p.cost + away(lo) })));
  }
  return out;
}

/** Arranges a tune; null when a melody note is not on the neck in this tuning. */
export function arrange(tune: Tune, o: ChordMelodyOptions): Arrangement | null {
  if (!o.tuning.length) return null;
  const keyPc = o.keyPc ?? tune.keyPc;
  const { beats, lead } = parseTune(tune);
  const memo = new Map<string, { shape: (number | null)[]; cost: number }[]>();
  const todo = segmentsOf(tune, placeKey(tune, keyPc, o));
  const segs: Segment[] = [], places: Placed[][] = [];
  while (todo.length) {
    const seg = todo.shift()!;
    const found = placesFor(seg, o, memo);
    if (found.length) { segs.push(seg); places.push(found); continue; }
    if (seg.tones.length < 2) return null;
    // the melody leaves the box under this chord: play the chord again where the hand moves
    const half = Math.ceil(seg.tones.length / 2);
    todo.unshift({ ...seg, tones: seg.tones.slice(0, half), end: seg.tones[half].start }, { ...seg, tones: seg.tones.slice(half) });
  }

  // the cheapest way through: easy shapes, small moves
  let cost = places[0].map((p) => p.cost);
  const back: number[][] = [];
  for (let i = 1; i < places.length; i++) {
    const from: number[] = [];
    const prev = places[i - 1], before = cost;
    cost = places[i].map((p, j) => {
      let best = Infinity;
      prev.forEach((q, k) => {
        const move = Math.abs(p.lo - q.lo);
        const c = before[k] + 0.3 * move + (move > 3 ? move - 3 : 0);
        if (c < best) { best = c; from[j] = k; }
      });
      return best + p.cost;
    });
    back.push(from);
  }
  let j = cost.indexOf(Math.min(...cost));
  const path = [places[places.length - 1][j]];
  for (let i = back.length - 1; i >= 0; i--) { j = back[i][j]; path.unshift(places[i][j]); }

  const flats = prefersFlats(keyPc, tune.mode === 'minor');
  const notes: ArrangedNote[] = [];
  const chords = segs.map((seg, i): ArrangedChord => {
    const p = path[i];
    const start = i === 0 ? 0 : seg.tones[0].start;
    if (p.grip) {
      const under = p.grip.flatMap((fret, string) => (fret === null || string >= p.line[0].string ? [] : [{ string, fret, midi: o.tuning[string] + fret }]));
      const end = seg.tones[p.release]?.start ?? seg.end;
      under.forEach((q, k) => {
        // the melody may pick a string of the chord again at the same fret
        const again = seg.tones.find((_, m) => m > 0 && p.line[m].string === q.string)?.start ?? Infinity;
        notes.push({ ...q, start: seg.tones[0].start, beats: Math.min(end, again) - seg.tones[0].start, role: k === 0 ? 'bass' : 'inner' });
      });
    }
    seg.tones.forEach((t, k) => notes.push({ ...p.line[k], start: t.start, beats: t.beats, role: 'melody' }));
    return { rootPc: seg.rootPc, typeId: seg.typeId, symbol: pcName(seg.rootPc, flats) + CHORD_BY_ID[seg.typeId].suffix, frets: [p.lo, Math.min(o.fretCount, p.lo + SPAN - 1)], start, end: seg.end, grip: p.grip };
  });
  return { notes, chords, beats, lead, pickup: tune.pickup, beatsPerBar: tune.beatsPerBar, keyPc, mode: tune.mode };
}

const inLevel = (role: ArrangedNote['role'], level: ChordMelodyLevel) => role === 'melody' || level === 'full' || (level === 'bass' && role === 'bass');

/** How many parts of PART_BARS bars a tune has. */
export function partCount(a: Arrangement): number {
  return Math.ceil((a.beats - a.lead) / a.beatsPerBar / PART_BARS);
}

export interface ChordMelodyExercise extends ArpeggioExercise {
  /** the shape to hold for each bar of `bars`, with the notes of this level only; null for a pickup */
  grips: ((number | null)[] | null)[];
  steps: Step[];
}

/** What to play at one moment: a melody note, with or without notes under it. */
export interface Step {
  /** time in the exercise (s) */
  time: number;
  /** ids of the tab notes, and their pitches, lowest first; the last one is the melody */
  ids: number[];
  midis: number[];
}

/**
 * The exercise for one learning step: the whole tune (part null) or one part of it.
 * A part starts with its pickup notes, as the tune does.
 */
export function toExercise(a: Arrangement, o: { level: ChordMelodyLevel; part: number | null; tempo: number }): ChordMelodyExercise {
  const beat = 60 / o.tempo;
  const shift = (o.part ?? 0) * PART_BARS * a.beatsPerBar;
  const from = o.part === null ? 0 : a.lead + shift - a.pickup;
  const to = o.part === null ? a.beats : Math.min(a.beats, a.lead + shift + PART_BARS * a.beatsPerBar);
  // the last beats of a part belong to the next one when the tune has a pickup
  const last = o.part !== null && to < a.beats ? to - a.pickup : to;
  const notes = a.notes.filter((n) => n.start >= from - 1e-6 && n.start < last - 1e-6 && inLevel(n.role, o.level))
    .sort((x, y) => x.start - y.start || x.midi - y.midi);
  const at = (beats: number) => (beats - shift) * beat;
  const events = notes.map((n, i): TabEvent => ({
    id: i + 1, midi: n.midi, string: n.string, fret: n.fret, start: at(n.start), duration: Math.min(n.beats, to - n.start) * beat * 0.97,
    confirmed: true, articulation: 'picked', velocity: n.role === 'melody' ? 0.85 : n.role === 'bass' ? 0.6 : 0.45,
  }));
  const steps: Step[] = [];
  for (const e of events) {
    const s = steps[steps.length - 1];
    if (s && Math.abs(s.time - e.start) < 1e-6) { s.ids.push(e.id); s.midis.push(e.midi); } else steps.push({ time: e.start, ids: [e.id], midis: [e.midi] });
  }
  const bars: ArpeggioBar[] = [], grips: ChordMelodyExercise['grips'] = [];
  for (const c of a.chords) {
    if (c.end <= from + 1e-6 || c.start >= last - 1e-6) continue;
    const cut = c.start < from - 1e-6;
    // the end of the previous phrase, without a pickup note
    if (cut && !notes.some((n) => n.start < c.end - 1e-6)) continue;
    // the tab begins on a bar line, before the pickup
    const start = bars.length ? at(c.start) : 0;
    const end = at(c.end >= last - 1e-6 ? to : c.end);
    const melody = a.notes.find((n) => n.role === 'melody' && n.start >= c.start - 1e-6);
    const grip = c.grip && !cut ? c.grip.map((f, s) => {
      const bass = c.grip!.findIndex((x) => x !== null);
      return s === melody?.string || o.level === 'full' || (o.level === 'bass' && s === bass) ? f : null;
    }) : null;
    bars.push({ chord: { rootPc: c.rootPc, typeId: c.typeId, symbol: c.symbol, start: 0, end: 0, tabFret: null, tabMidi: null, anchorMidi: null }, frets: c.frets, start, end, ...(grip ? {} : { label: 'Pickup' }) });
    grips.push(grip);
  }
  return { events, bars, tempo: o.tempo, grips, steps };
}

// ---------------------------------------------------------------- listening

/** After a melody note, the rest of its chord may still be on its way from the detector (ms). */
const LATE_MS = 300;
/** the same melody note again sooner than this is one attack detected twice (ms) */
const REPEAT_MS = 90;

export interface Listening {
  /** the step being waited for; steps.length when finished */
  index: number;
  /** pitches of this step heard so far */
  heard: number[];
  /** the step just passed: chord notes that may still arrive */
  late: { midi: number; at: number; missing: number[] } | null;
  melodyHeard: number;
  chordHeard: number;
  /** chord notes in the steps passed or skipped */
  chordTotal: number;
  /** notes that are not in the step */
  other: number;
  skipped: number;
}

export const START: Listening = { index: 0, heard: [], late: null, melodyHeard: 0, chordHeard: 0, chordTotal: 0, other: 0, skipped: 0 };

/**
 * One detected note (time in ms). A step is passed when its melody note is heard; the
 * notes under it are counted but not required, because one guitar signal does not
 * always reveal every note of a chord.
 */
export function hear(s: Listening, steps: Step[], midi: number, at: number): Listening {
  const step = steps[s.index];
  if (s.late && at < s.late.at + LATE_MS && s.late.missing.includes(midi)) {
    return { ...s, late: { ...s.late, missing: s.late.missing.filter((m) => m !== midi) }, chordHeard: s.chordHeard + 1 };
  }
  if (!step || (s.late && midi === s.late.midi && at < s.late.at + REPEAT_MS)) return s;
  const melody = step.midis[step.midis.length - 1];
  if (midi === melody) {
    return {
      ...s, index: s.index + 1, heard: [], melodyHeard: s.melodyHeard + 1, chordTotal: s.chordTotal + step.midis.length - 1,
      late: { midi, at, missing: step.midis.slice(0, -1).filter((m) => !s.heard.includes(m)) },
    };
  }
  if (s.heard.includes(midi)) return s;
  if (step.midis.includes(midi)) return { ...s, heard: [...s.heard, midi], chordHeard: s.chordHeard + 1 };
  return { ...s, other: s.other + 1 };
}

export function skip(s: Listening, steps: Step[]): Listening {
  const step = steps[s.index];
  return step ? { ...s, index: s.index + 1, heard: [], late: null, chordTotal: s.chordTotal + step.midis.length - 1, skipped: s.skipped + 1 } : s;
}

/** Share of the notes asked for so far that were heard (0…1), null before the first one. */
export function heardShare(s: Listening): number | null {
  const asked = s.index + s.chordTotal;
  return asked ? (s.melodyHeard + s.chordHeard) / asked : null;
}
