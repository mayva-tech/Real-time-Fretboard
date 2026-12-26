import { PositionEstimator } from '../guitar/PositionEstimator';
import { DEFAULT_HAND_SPAN, PositionTracker, pentatonicBoxes, pentatonicRoot, type TrackerContext } from '../guitar/PositionTracker';
import type { Phrase } from './positionCorpus';

/**
 * Scores a position engine against fingered phrases.
 * - online: the position shown the moment the note arrives (what the live fretboard displays)
 * - refined: the final best path (what the tablature ends up with after later notes refine it)
 * - string: the string is right (fret follows from string + pitch, so position = string here)
 * - jumps: consecutive fretted notes < 0.2 s apart shown > 5 frets apart (an unplayable display)
 *
 * Options model what the app lets the player add: `correctFirst` = the player fixes the
 * first wrongly placed note (user correction); `region` = the player locks the playing region.
 */
export interface PositionScore {
  notes: number;
  online: number;
  refined: number;
  jumps: number;
  /** tab entries rewritten after they were first shown */
  rewrites: number;
  /** final-tab note pairs that break the playable hand span (DEFAULT_HAND_SPAN rule) */
  stretches: number;
}

export type Engine = 'greedy' | { width: number; weights?: import('../guitar/PositionTracker').CostWeights; handSpan?: import('../guitar/PositionTracker').HandSpan | null };

export interface ScoreOptions {
  correctFirst?: boolean;
  region?: boolean;
  /** per-note extra evidence (simulated camera); beam engine only */
  /** pentatonic box shapes for the phrase's key (as the offline analyzer detects it) */
  boxes?: boolean;
  evidence?: (i: number) => { positionEvidence: (p: { string: number; fret: number }) => number; handHint?: number } | null;
}

export function scorePhrase(p: Phrase, engine: Engine, opts: ScoreOptions = {}): PositionScore {
  const fretted = p.notes.filter((n) => n.fret > 0).map((n) => n.fret);
  const range: [number, number] | null = opts.region && fretted.length ? [Math.min(...fretted), Math.max(...fretted)] : null;
  const root = opts.boxes ? pentatonicRoot(p.notes.map((n, i) => ({ midi: n.midi, start: n.time, end: p.notes[i + 1]?.time ?? n.time + 0.3 }))) : null;
  const ctx: TrackerContext = { tuning: p.tuning, fretCount: 22, capo: 0, range, style: 'balanced', boxes: root === null ? null : pentatonicBoxes(root, p.tuning, 22) };
  let online = 0, rewrites = 0, jumps = 0;
  const shown: { string: number; fret: number }[] = [];
  const final: { string: number; fret: number }[] = [];
  let corrected = !opts.correctFirst;
  if (engine === 'greedy') {
    const e = new PositionEstimator();
    for (const n of p.notes) {
      const est = e.estimate(n.midi, ctx, n.time, n.legato);
      let pos = est.best ? { string: est.best.string, fret: est.best.fret } : { string: -1, fret: -1 };
      if (!corrected && pos.string !== n.string) { pos = { string: n.string, fret: n.fret }; corrected = true; }
      if (pos.string >= 0) e.commit({ ...pos, midi: n.midi }, n.time, 0);
      shown.push(pos);
      final.push(pos);
    }
  } else {
    const t = new PositionTracker({ width: engine.width, window: 1e9, weights: engine.weights, ...(engine.handSpan !== undefined ? { handSpan: engine.handSpan } : {}) });
    for (const [i, n] of p.notes.entries()) {
      const ev = opts.evidence?.(i) ?? null;
      const r = t.push(n.midi, ev ? { ...ctx, ...ev } : ctx, n.time, n.legato);
      rewrites += r.refined.length;
      let pos = r.best ? { string: r.best.string, fret: r.best.fret } : { string: -1, fret: -1 };
      if (!corrected && pos.string !== n.string) {
        t.constrain(r.index, { string: n.string, fret: n.fret });
        pos = { string: n.string, fret: n.fret };
        corrected = true;
      }
      shown.push(pos);
    }
    for (const x of t.bestPath()) final[x.index] = x;
  }
  p.notes.forEach((n, i) => {
    if (shown[i].string === n.string) online++;
    if (i > 0 && n.time - p.notes[i - 1].time < 0.2 && shown[i].fret > 0 && shown[i - 1].fret > 0 && Math.abs(shown[i].fret - shown[i - 1].fret) > 5) jumps++;
  });
  let refined = 0;
  p.notes.forEach((n, i) => { if (final[i] && final[i].string === n.string) refined++; });
  return { notes: p.notes.length, online, refined, jumps, rewrites, stretches: countStretches(p.notes, final) };
}

export function sumPosition(xs: PositionScore[]): PositionScore {
  return xs.reduce((a, b) => ({ notes: a.notes + b.notes, online: a.online + b.online, refined: a.refined + b.refined, jumps: a.jumps + b.jumps, rewrites: a.rewrites + b.rewrites, stretches: a.stretches + b.stretches }),
    { notes: 0, online: 0, refined: 0, jumps: 0, rewrites: 0, stretches: 0 });
}

/**
 * Note pairs in a tab that a hand cannot play: fretted, within `span.shiftSec` of each
 * other, more than `span.maxStretch` frets apart (open strings and same-string legato
 * slides exempt). The same rule the tracker's hand-span cost uses.
 */
export function countStretches(notes: { time: number; legato?: boolean }[], pos: ({ string: number; fret: number } | undefined)[], span = DEFAULT_HAND_SPAN, capo = 0): number {
  let n = 0;
  for (let i = 1; i < notes.length; i++) {
    const p = pos[i];
    if (!p || p.fret <= capo) continue;
    for (let k = i - 1; k >= 0 && notes[i].time - notes[k].time <= span.shiftSec; k--) {
      const q = pos[k];
      if (!q || q.fret <= capo) continue;
      if (k === i - 1 && notes[i].legato && q.string === p.string) continue;
      if (Math.abs(p.fret - q.fret) > span.maxStretch) n++;
    }
  }
  return n;
}
