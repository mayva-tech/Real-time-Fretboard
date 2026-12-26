import type { HandSpan } from './PositionTracker';

/**
 * Playability checks on a finished tab: which notes cannot be reached from the
 * hand position implied by their neighbours. Open strings (and frets at or below
 * the capo) are always reachable; a slide on the same string is a legal shift.
 */

export interface TabNote {
  time: number;
  string: number;
  fret: number;
  /** slide/hammer/pull into this note */
  legato?: boolean;
}

function fretted(n: TabNote, capo: number): boolean {
  return n.fret > capo;
}

/** True when a and b (b later) are too far apart to fret without a shift. */
function stretch(a: TabNote, b: TabNote, span: HandSpan, adjacent: boolean): boolean {
  if (adjacent && b.legato && a.string === b.string) return false;
  return Math.abs(a.fret - b.fret) > span.maxStretch;
}

/** Pairs of notes (by index, time-sorted input) that break the hand span. */
export function stretchPairs(notes: TabNote[], span: HandSpan, capo = 0): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 1; i < notes.length; i++) {
    if (!fretted(notes[i], capo)) continue;
    for (let k = i - 1; k >= 0 && notes[i].time - notes[k].time <= span.shiftSec; k--) {
      if (!fretted(notes[k], capo)) continue;
      if (stretch(notes[k], notes[i], span, k === i - 1)) out.push([k, i]);
    }
  }
  return out;
}

/**
 * Notes that are out of reach of most of their fretted neighbours within the
 * shift window: a note the hand would have to leap to and straight back from.
 * With band bleed these are usually wrong notes (a pitch from another
 * instrument, an octave error) rather than real position shifts.
 */
export function outOfReach(notes: TabNote[], span: HandSpan, capo = 0): Set<number> {
  const conflicts = new Array<number>(notes.length).fill(0);
  const agrees = new Array<number>(notes.length).fill(0);
  for (let i = 1; i < notes.length; i++) {
    if (!fretted(notes[i], capo)) continue;
    for (let k = i - 1; k >= 0 && notes[i].time - notes[k].time <= span.shiftSec; k--) {
      if (!fretted(notes[k], capo)) continue;
      if (stretch(notes[k], notes[i], span, k === i - 1)) { conflicts[i]++; conflicts[k]++; } else { agrees[i]++; agrees[k]++; }
    }
  }
  const out = new Set<number>();
  for (let i = 0; i < notes.length; i++) if (conflicts[i] > 0 && conflicts[i] > agrees[i]) out.add(i);
  return out;
}

const LEGATO = new Set(['hammer-on', 'pull-off', 'slide', 'legato']);

/** Playability of a tablature: notes out of reach (by event id) and the stretch pairs left. */
export function tabPlayability(tab: { id: number; start: number; string: number; fret: number; articulation?: string }[], span: HandSpan, capo = 0): { outOfReach: Set<number>; stretches: number } {
  const sorted = [...tab].sort((a, b) => a.start - b.start);
  const notes: TabNote[] = sorted.map((t) => ({ time: t.start, string: t.string, fret: t.fret, legato: LEGATO.has(t.articulation ?? '') }));
  const idx = outOfReach(notes, span, capo);
  return { outOfReach: new Set([...idx].map((i) => sorted[i].id)), stretches: stretchPairs(notes, span, capo).length };
}

/**
 * Notes that leave the hand's box: fretted notes of one phrase (no more than
 * `span.boxSec` back, no rest over `span.restSec`) spread over more than
 * `span.maxStretch` frets. Each counted note is one where the hand had to move.
 */
export function boxBreaks(notes: TabNote[], span: HandSpan, capo = 0): number {
  const sec = span.boxSec ?? 2, rest = span.restSec ?? 0.8;
  let n = 0;
  for (let i = 1; i < notes.length; i++) {
    if (!fretted(notes[i], capo)) continue;
    let lo = notes[i].fret, hi = lo, later = notes[i].time;
    for (let k = i - 1; k >= 0 && notes[i].time - notes[k].time <= sec && later - notes[k].time <= rest; k--) {
      later = notes[k].time;
      if (!fretted(notes[k], capo)) continue;
      lo = Math.min(lo, notes[k].fret); hi = Math.max(hi, notes[k].fret);
    }
    if (hi - lo > span.maxStretch) n++;
  }
  return n;
}
