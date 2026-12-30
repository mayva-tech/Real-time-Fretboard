import { CHORD_BY_ID, chordPcs, chordSymbol, detectChords } from '../theory/ChordEngine';
import { diatonicChords } from '../theory/CircleOfFifths';
import { estimateKey, type KeyEstimate } from '../theory/KeyDetector';
import { mod12, prefersFlats } from '../theory/NoteUtils';
import type { TabEvent } from '../guitar/TablatureGenerator';

/**
 * Practice arpeggios from a tab: finds one chord per bar of the tab, then writes one
 * bar of flowing eighth notes per chord. Every line is built to lie under the hand:
 *  - the notes of a chord stay inside one hand position (`span` frets, default 4: one finger per fret);
 *  - between chords the hand moves at most MAX_SHIFT frets, following where the tab is played;
 *  - consecutive notes are never more than span − 1 frets apart, always on the same or the
 *    next string, and never more than MAX_LEAP semitones apart.
 * Chords read from a single-note tab are estimates (the chord that best fits the notes).
 * Pure and deterministic: the same tab, options and seed give the same exercise.
 */

export type ArpeggioStyle = 'melodic' | 'chord-tones';

export interface ArpeggioChord {
  rootPc: number;
  typeId: string;
  symbol: string;
  /** the part of the tab the chord came from (s) */
  start: number;
  end: number;
  /** mean fretted position and pitch of the tab there; null when it holds no such note */
  tabFret: number | null;
  tabMidi: number | null;
  /** the chord tone the tab leans on most there; the bar starts near it */
  anchorMidi: number | null;
}

export interface ArpeggioBar {
  chord: ArpeggioChord;
  /** hand position: lowest and highest fret of the box */
  frets: [number, number];
  /** time of the bar in the exercise (s) */
  start: number;
  end: number;
  /** shown instead of the chord, for a part without one */
  label?: string;
}

export interface ArpeggioOptions {
  tuning: number[];
  fretCount: number;
  capo?: number;
  /** highest comfortable fret per string (see comfortFrets) */
  maxFrets?: number[] | null;
  /** frets covered by the hand (4 = one finger per fret) */
  span?: number;
  tempo?: number;
  style?: ArpeggioStyle;
  /** another seed gives another melody over the same chords */
  seed?: number;
  /** key of the tab: supplies the passing notes of the melodic style */
  key?: Pick<KeyEstimate, 'rootPc' | 'mode'> | null;
  /** pitch classes the passing notes come from, instead of the key's (e.g. a hexatonic scale) */
  scale?: number[];
  /** keep the hand here for every chord: lowest fret of the box */
  position?: number;
}

export interface ArpeggioExercise {
  events: TabEvent[];
  bars: ArpeggioBar[];
  tempo: number;
}

export const MAX_SHIFT = 2;
export const MAX_LEAP = 9;
const NOTES_PER_BAR = 8;
/** share of a bar's notes a chord has to explain before it replaces the previous chord on a tie */
const KEEP_CHORD = 0.08;

const weight = (n: TabEvent) => Math.min(1, Math.max(0.05, n.duration));

/** Key of a tab from its notes; null when there is not enough evidence. */
export function tabKey(tab: TabEvent[]): KeyEstimate | null {
  const hist = new Array<number>(12).fill(0);
  for (const n of tab) hist[mod12(n.midi)] += weight(n);
  return estimateKey(hist)[0] ?? null;
}

function describe(rootPc: number, typeId: string, notes: TabEvent[], start: number, end: number, capo: number, flats: boolean): ArpeggioChord {
  const type = CHORD_BY_ID[typeId];
  const tones = chordPcs(rootPc, type);
  const fretted = notes.filter((n) => n.fret > capo);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const lean = notes.filter((n) => tones.includes(mod12(n.midi))).sort((a, b) => b.duration - a.duration || a.start - b.start)[0];
  return { rootPc, typeId, symbol: chordSymbol(rootPc, type, flats), start, end, tabFret: mean(fretted.map((n) => n.fret)), tabMidi: mean(notes.map((n) => n.midi)), anchorMidi: lean?.midi ?? null };
}

/** Same chord twice in a row = one chord; silent bars are left out. */
function merge(chords: { rootPc: number; typeId: string; start: number; end: number }[]) {
  const out: typeof chords = [];
  for (const c of chords) {
    const p = out[out.length - 1];
    if (p && p.rootPc === c.rootPc && p.typeId === c.typeId) p.end = c.end;
    else out.push({ ...c });
  }
  return out;
}

/**
 * One chord per bar of the tab. Bars where several notes sound together use the chord
 * they spell; the others get the triad of the key that explains most of the notes
 * (without a clear key: any major or minor triad).
 */
export function chordsFromTab(tab: TabEvent[], o: { tempo: number; capo?: number; beatsPerBar?: number }): ArpeggioChord[] {
  if (!tab.length) return [];
  const capo = o.capo ?? 0;
  const bar = (60 / o.tempo) * (o.beatsPerBar ?? 4);
  const sorted = [...tab].sort((a, b) => a.start - b.start);
  const key = tabKey(sorted);
  const flats = key ? prefersFlats(key.rootPc, key.mode === 'minor') : false;
  const pool = key
    ? diatonicChords(key.rootPc, key.mode).map((c) => ({ rootPc: c.rootPc, typeId: c.type.id }))
    : Array.from({ length: 24 }, (_, i) => ({ rootPc: i % 12, typeId: i < 12 ? 'maj' : 'min' }));
  const t0 = sorted[0].start;
  const bars: TabEvent[][] = [];
  for (const n of sorted) (bars[Math.floor((n.start - t0) / bar + 1e-6)] ??= []).push(n);

  const found: { rootPc: number; typeId: string; start: number; end: number }[] = [];
  bars.forEach((notes, i) => {
    const start = t0 + i * bar, end = start + bar;
    const prev = found[found.length - 1];
    const played = strum(notes);
    if (played) { found.push({ ...played, start, end }); return; }
    const total = notes.reduce((a, n) => a + weight(n), 0);
    let best = pool[0], bestScore = -Infinity;
    for (const c of pool) {
      const tones = chordPcs(c.rootPc, CHORD_BY_ID[c.typeId]);
      let s = notes.reduce((a, n) => a + (tones.includes(mod12(n.midi)) ? weight(n) : 0), 0) / total;
      s += 0.15 * (notes.reduce((a, n) => a + (mod12(n.midi) === c.rootPc ? weight(n) : 0), 0) / total);
      if (mod12(notes[0].midi) === c.rootPc) s += 0.08;
      if (key && c.rootPc === key.rootPc) s += 0.04;
      if (c.typeId === 'dim') s -= 0.15;
      if (prev && prev.rootPc === c.rootPc && prev.typeId === c.typeId) s += KEEP_CHORD;
      if (s > bestScore + 1e-9) { bestScore = s; best = c; }
    }
    found.push({ ...best, start, end });
  });
  return merge(found).map((c) => describe(c.rootPc, c.typeId, sorted.filter((n) => n.start >= c.start - 1e-6 && n.start < c.end - 1e-6), c.start, c.end, capo, flats));
}

/** The chord of the largest group of three or more different notes struck together, if any. */
function strum(notes: TabEvent[]): { rootPc: number; typeId: string } | null {
  let group: TabEvent[] = [];
  for (const n of notes) {
    const g = notes.filter((m) => Math.abs(m.start - n.start) <= 0.05);
    if (g.length > group.length) group = g;
  }
  if (new Set(group.map((n) => mod12(n.midi))).size < 3) return null;
  const c = detectChords(group.map((n) => n.midi))[0];
  return c ? { rootPc: c.rootPc, typeId: c.type.id } : null;
}

export interface Pos { string: number; fret: number; midi: number }

export function boxPositions(lo: number, span: number, o: ArpeggioOptions): Pos[] {
  const capo = o.capo ?? 0;
  const out: Pos[] = [];
  o.tuning.forEach((open, string) => {
    const top = Math.min(lo + span - 1, o.fretCount, o.maxFrets?.[string] ?? Infinity);
    // in the first position the open strings belong to the box
    for (let fret = lo === capo + 1 ? capo : lo; fret <= top; fret++) out.push({ string, fret, midi: open + fret });
  });
  return out;
}

/** Hand position for each chord: close to where the tab is played, moving as little as possible. */
function handPositions(chords: ArpeggioChord[], span: number, o: ArpeggioOptions): number[] {
  const first = (o.capo ?? 0) + 1;
  const last = Math.max(first, o.fretCount - span + 1);
  const los = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const known = chords.map((c) => c.tabFret).filter((f): f is number => f !== null);
  const overall = known.length ? known.reduce((a, b) => a + b, 0) / known.length : first + 4;
  let cost = los.map(() => 0);
  const back: number[][] = [];
  chords.forEach((c, i) => {
    const tones = chordPcs(c.rootPc, CHORD_BY_ID[c.typeId]);
    const own = los.map((lo) => {
      const midis = [...new Set(boxPositions(lo, span, o).filter((p) => tones.includes(mod12(p.midi))).map((p) => p.midi))].sort((a, b) => a - b);
      // holes in the arpeggio: chord tones this position cannot reach (worst in the register the line is played in)
      const mid = c.tabMidi ?? (midis[0] + midis[midis.length - 1]) / 2;
      let holes = 0;
      for (let k = 1; k < midis.length; k++) if (midis[k] - midis[k - 1] > 5) holes += midis[k] > mid - 7 && midis[k - 1] < mid + 7 ? 3 : 0.5;
      return 0.5 * Math.abs(lo + (span - 1) / 2 - (c.tabFret ?? overall)) + holes + (midis.length < 4 ? 20 : 0);
    });
    if (i === 0) { cost = own; return; }
    const from: number[] = [];
    cost = los.map((_, j) => {
      let best = Infinity;
      for (let k = Math.max(0, j - MAX_SHIFT); k <= Math.min(los.length - 1, j + MAX_SHIFT); k++) {
        const v = cost[k] + 0.8 * Math.abs(j - k);
        if (v < best) { best = v; from[j] = k; }
      }
      return best + own[j];
    });
    back.push(from);
  });
  let j = cost.indexOf(Math.min(...cost));
  const out = [los[j]];
  for (let i = back.length - 1; i >= 0; i--) { j = back[i][j]; out.unshift(los[j]); }
  return out;
}

function mulberry(seed: number): () => number {
  let a = (seed * 0x9e3779b1) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Melodic shapes of a bar: height (−1…1) at x (0…1). */
const SHAPES: ((x: number) => number)[] = [
  (x) => 1 - Math.abs(2 * x - 1) * 2, // up and back down
  (x) => Math.abs(2 * x - 1) * 2 - 1, // down and back up
  (x) => 2 * x - 1, // climbing
  (x) => 1 - 2 * x, // falling
  (x) => Math.sin(2 * Math.PI * x), // wave
];

interface BarShape { shape: number; size: number }
interface Slot { bar: number; beat: boolean; steps: number; allowed: Pos[]; target: number; anchor: number | null }

/** Pitch classes for passing notes, and the preferred (pentatonic) ones among them. */
function passing(tones: number[], key: ArpeggioOptions['key'], scale?: number[]): { all: Set<number>; penta: Set<number> } {
  if (scale) { const all = new Set([...tones, ...scale]); return { all, penta: all }; }
  if (!key) return { all: new Set(tones), penta: new Set(tones) };
  const minor = key.mode === 'minor';
  const outside = tones.filter((t) => !(minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]).includes(mod12(t - key.rootPc)));
  // a chord from outside the key replaces the scale notes next to its own (E7 in A minor: G♯, not G)
  const pcs = (steps: number[]) => new Set([...tones, ...steps.map((s) => mod12(key.rootPc + s)).filter((p) => !outside.some((t) => mod12(p - t) === 1 || mod12(t - p) === 1))]);
  return { all: pcs(minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]), penta: pcs(minor ? [0, 3, 5, 7, 10] : [0, 2, 4, 7, 9]) };
}

/** The cheapest playable line through the slots (Viterbi); null when none exists. */
function bestLine(slots: Slot[], span: number, capo: number, tonesOf: number[][], pentaOf: Set<number>[]): { line: Pos[]; cost: number } | null {
  let cost: number[] = [];
  const back: number[][] = [];
  slots.forEach((slot, i) => {
    const tones = tonesOf[slot.bar], prev = i > 0 ? slots[i - 1] : null;
    const from: number[] = [];
    const now = slot.allowed.map((p, j) => {
      const isTone = tones.includes(mod12(p.midi));
      let own = 0.22 * Math.abs(p.midi - slot.target);
      if (!isTone) own += pentaOf[slot.bar].has(mod12(p.midi)) ? 0.5 : 0.9;
      if (slot.anchor !== null) own += 0.15 * Math.abs(p.midi - slot.anchor);
      if (!prev) return own;
      let best = Infinity;
      prev.allowed.forEach((q, k) => {
        const leap = Math.abs(p.midi - q.midi);
        const move = p.fret > capo && q.fret > capo ? Math.abs(p.fret - q.fret) : 0;
        if (Math.abs(p.string - q.string) > 1 || move > span - 1 || leap > MAX_LEAP) return;
        let c = cost[k];
        if (leap === 0) c += 6;
        else if (leap > 5) c += 0.5 * (leap - 5);
        // passing notes move by step on both sides
        if (leap > 2 && (!isTone || !tonesOf[prev.bar].includes(mod12(q.midi)))) c += 2;
        // the same fret on the next string needs the finger rolled over
        if (p.string !== q.string && p.fret === q.fret && p.fret > capo) c += 0.3;
        if (c < best) { best = c; from[j] = k; }
      });
      return best + own;
    });
    cost = now;
    if (prev) back.push(from);
  });
  const total = Math.min(...cost);
  if (!Number.isFinite(total)) return null;
  let j = cost.indexOf(total);
  const line = [slots[slots.length - 1].allowed[j]];
  for (let i = back.length - 1; i >= 0; i--) { j = back[i][j]; line.unshift(slots[i].allowed[j]); }
  return { line, cost: total };
}

/**
 * Writes the exercise: one bar per chord, the last bar landing on a held root. When the
 * hand positions that follow the tab leave no playable line, the hand stays in one place.
 */
export function generateArpeggios(chords: ArpeggioChord[], o: ArpeggioOptions): ArpeggioExercise {
  const none: ArpeggioExercise = { events: [], bars: [], tempo: o.tempo ?? 80 };
  if (!chords.length || !o.tuning.length) return none;
  const span = o.span ?? 4;
  if (o.position !== undefined) return writeLine(chords, chords.map(() => o.position!), span, o) ?? none;
  const los = handPositions(chords, span, o);
  const direct = writeLine(chords, los, span, o);
  if (direct) return direct;
  const first = (o.capo ?? 0) + 1;
  const fixed = Array.from({ length: Math.max(1, o.fretCount - span + 2 - first) }, (_, i) => first + i).sort((a, b) => Math.abs(a - los[0]) - Math.abs(b - los[0]));
  for (const lo of fixed) {
    const r = writeLine(chords, chords.map(() => lo), span, o);
    if (r) return r;
  }
  return none;
}

function writeLine(chords: ArpeggioChord[], los: number[], span: number, o: ArpeggioOptions): ArpeggioExercise | null {
  const tempo = o.tempo ?? 80;
  const capo = o.capo ?? 0, step = 30 / tempo;
  const melodic = (o.style ?? 'melodic') === 'melodic';
  const boxes = los.map((lo) => boxPositions(lo, span, o));
  const tonesOf = chords.map((c) => chordPcs(c.rootPc, CHORD_BY_ID[c.typeId]));
  const scales = tonesOf.map((t) => passing(t, melodic ? o.key : null, melodic ? o.scale : undefined));
  const rnd = mulberry((o.seed ?? 0) + 1);
  // a root the hand cannot get to from its neighbours: end on any chord tone instead
  let endOnRoot = true;

  // start from random melodic shapes, then redraw bars (first those that miss a chord tone or go back and forth) while the line gets better
  const draw = (): BarShape => ({ shape: Math.floor(rnd() * SHAPES.length), size: 0.6 + 0.4 * rnd() });
  // each seed likes other shapes in other bars, so a new variation is a new melody
  const taste = chords.map(() => SHAPES.map(() => 8 * rnd()));
  let best: { line: Pos[]; slots: Slot[]; cost: number; shapes: BarShape[]; flaws: number[] } | null = null;
  for (let attempt = 0; attempt < 24 + 10 * chords.length; attempt++) {
    const shapes: BarShape[] = best ? [...best.shapes] : chords.map(draw);
    if (best) {
      const poor = best.flaws.flatMap((m, bar) => (m > 0 ? [bar] : []));
      shapes[poor.length ? poor[Math.floor(rnd() * poor.length)] : Math.floor(rnd() * chords.length)] = draw();
    }
    const slots: Slot[] = [];
    chords.forEach((c, bar) => {
      const box = boxes[bar];
      const lo = Math.min(...box.map((p) => p.midi)), hi = Math.max(...box.map((p) => p.midi));
      const { shape, size } = shapes[bar];
      const reach = Math.min(9, (hi - lo) / 2) * size;
      const centre = Math.max(lo + reach, Math.min(hi - reach, c.tabMidi ?? (lo + hi) / 2));
      const lastBar = bar === chords.length - 1;
      const n = lastBar ? NOTES_PER_BAR / 2 + 1 : NOTES_PER_BAR;
      for (let i = 0; i < n; i++) {
        const held = lastBar && i === n - 1;
        const beat = i % 2 === 0;
        const pcs = held && endOnRoot ? new Set([c.rootPc]) : beat ? new Set(tonesOf[bar]) : scales[bar].all;
        slots.push({ bar, beat, steps: held ? NOTES_PER_BAR - i : 1, allowed: box.filter((p) => pcs.has(mod12(p.midi))), target: centre + reach * SHAPES[shape](i / (n - 1)), anchor: i === 0 ? c.anchorMidi : null });
      }
    });
    if (slots.some((s) => !s.allowed.length)) break;
    const r = bestLine(slots, span, capo, tonesOf, scales.map((s) => s.penta));
    if (!r) { if (!endOnRoot) break; endOnRoot = false; continue; }
    const flaws = tonesOf.map((tones, bar) => {
      const used = new Set(r.line.filter((_, i) => slots[i].bar === bar).map((p) => mod12(p.midi)));
      return tones.filter((t) => !used.has(t)).length;
    });
    // going back and forth between two notes is an exercise, not a melody
    r.line.forEach((p, i) => { if (i >= 3 && p.midi === r.line[i - 2].midi && r.line[i - 1].midi === r.line[i - 3].midi) flaws[slots[i].bar] += 0.25; });
    const cost: number = r.cost + shapes.reduce((a, x, bar) => a + taste[bar][x.shape], 0) + 12 * flaws.reduce((a, b) => a + b, 0);
    if (!best || cost < best.cost) best = { line: r.line, slots, cost, shapes, flaws };
  }
  if (!best) return null;

  const barLen = NOTES_PER_BAR * step;
  let at = 0;
  const events = best.line.map((p, i): TabEvent => {
    const s = best.slots[i];
    const start = at * step;
    at += s.steps;
    const downbeat = i === 0 || best.slots[i - 1].bar !== s.bar;
    return { id: i + 1, midi: p.midi, string: p.string, fret: p.fret, start, duration: s.steps * step * 0.95, confirmed: true, articulation: 'picked', velocity: downbeat ? 0.8 : s.beat ? 0.65 : 0.5 };
  });
  return { events, tempo, bars: chords.map((chord, i) => ({ chord, frets: [los[i], Math.min(o.fretCount, los[i] + span - 1)], start: i * barLen, end: (i + 1) * barLen })) };
}

/**
 * The frets to show the scale in: the hand position widened to five frets, so that no
 * scale note is missing between two strings. The fifth fret goes on the side that holds
 * more scale notes (above on a tie). In the first position the open strings belong to it.
 */
export function scaleFrets(hand: [number, number], pcs: ReadonlySet<number>, o: Pick<ArpeggioOptions, 'tuning' | 'fretCount' | 'capo'>): [number, number] {
  const capo = o.capo ?? 0;
  let [lo, hi] = hand;
  if (hi - lo + 1 < 5) {
    const notes = (fret: number) => (fret <= capo || fret > o.fretCount ? -1 : o.tuning.filter((open) => pcs.has(mod12(open + fret))).length);
    if (notes(lo - 1) > notes(hi + 1)) lo--;
    else if (hi < o.fretCount) hi++;
  }
  return [lo === capo + 1 ? capo : lo, hi];
}
