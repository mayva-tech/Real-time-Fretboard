import { tabPositions, inRange, type Position } from './FretboardMapper';
import type { EstimatorContext, Estimate, RankedPosition } from './PositionEstimator';

/**
 * Multi-hypothesis fretboard position tracking (Phase 3, §14).
 *
 * The greedy `PositionEstimator` commits to one position per note. This tracker
 * keeps the `width` cheapest fingering paths (beam search over a hidden-Markov
 * style model: positions are hidden states, the hand position is carried with
 * each path) and so can let later notes decide an ambiguous earlier one.
 *
 * - `push()` returns the best position for the *current* note immediately, with
 *   alternatives, and the refined positions of recent notes when the best path
 *   changed its mind about them (for tablature; the live display is not changed).
 * - `constrain()` pins a note to a position (MIDI string data, user correction)
 *   and re-decodes the remembered window.
 *
 * Scores are heuristic path costs turned into relative weights. They are not
 * calibrated probabilities.
 */

export interface TrackerContext extends EstimatorContext {
  /** learned per-position bonus (user corrections); larger = more preferred */
  learned?: (midi: number, p: Position, hand: number | null) => number;
  /** optional per-string evidence (e.g. timbre), natural-log likelihood per string index */
  stringEvidence?: number[];
  /** optional per-position evidence (e.g. camera fingertips), natural-log likelihood ≤ 0 */
  positionEvidence?: (p: Position) => number;
  /** observed fretting-hand centre (fret), e.g. from the camera; replaces the tracker's own guess for shift costs */
  handHint?: number;
}

export interface TrackerParams {
  /** number of paths kept (1 = greedy) */
  width: number;
  weights?: CostWeights;
  /** notes kept for refinement and re-decoding */
  window: number;
  /** playable-hand limit; null = off */
  handSpan?: HandSpan | null;
}

/**
 * Playability limit: fretted notes played within `shiftSec` of each other must lie
 * within `maxStretch` frets (a hand cannot stretch further, nor move that far in that
 * time). Open strings need no finger and are exempt; so is a legato note on the same
 * string as the note before it (a slide). It is a strong cost, not a hard rule, so a
 * path always exists when a phrase really does demand a jump.
 */
export interface HandSpan {
  maxStretch: number;
  shiftSec: number;
  /** cost per fret beyond the stretch */
  penalty: number;
}

export const DEFAULT_HAND_SPAN: HandSpan = { maxStretch: 4, shiftSec: 0.6, penalty: 20 };

/** Window choices offered in Settings (seconds within which no shift is assumed). */
export const HAND_SPAN_WINDOWS = { fast: 0.35, normal: 0.6, strict: 1 } as const;
export type HandSpanStrictness = keyof typeof HAND_SPAN_WINDOWS;

/** The hand-span rule from user settings, or null when it is switched off. */
export function handSpanFor(enabled: boolean, maxStretch: number, strictness: HandSpanStrictness): HandSpan | null {
  if (!enabled) return null;
  return { ...DEFAULT_HAND_SPAN, maxStretch: Math.max(2, Math.min(8, Math.round(maxStretch))), shiftSec: HAND_SPAN_WINDOWS[strictness] ?? DEFAULT_HAND_SPAN.shiftSec };
}

export const DEFAULT_TRACKER_PARAMS: TrackerParams = { width: 8, window: 24, handSpan: DEFAULT_HAND_SPAN };

/**
 * Weights of the path cost. LEGACY_WEIGHTS = the greedy estimator's hand model.
 * DEFAULT_WEIGHTS were fitted by coordinate search on the generated position corpus
 * (one round; later rounds improved that corpus but got worse on the held-out
 * hand-written phrases, so they were not kept). See BENCHMARKS.md.
 */
export interface CostWeights {
  /** frets around the hand centre reachable without a shift */
  reach: number;
  /** cost per fret of shifting beyond the reach */
  shift: number;
  /** small cost per fret of distance from the hand centre */
  distance: number;
  /** cost per string crossed */
  stringChange: number;
  /** bonus for a legato note on the same string */
  legatoSameString: number;
  /** how fast the hand centre follows a new note (0…1) */
  follow: number;
  /** cost of an open string when the hand is above the 7th fret */
  openHigh: number;
}

export const LEGACY_WEIGHTS: CostWeights = { reach: 2, shift: 0.9, distance: 0.08, stringChange: 0.25, legatoSameString: 1.2, follow: 0.45, openHigh: 0.8 };
export const DEFAULT_WEIGHTS: CostWeights = { reach: 2, shift: 1.2, distance: 0, stringChange: 0, legatoSameString: 2, follow: 0.25, openHigh: 0.8 };
/**
 * Used while the player has locked a playing region (ctx.range). Inside a known region
 * the question is no longer "which position" but "which string within it", so string
 * changes and distance from the hand matter again. Fitted by grid search on the
 * generated corpus with the region locked; checked on the hand-written phrases
 * (BENCHMARKS.md, Phase 3 follow-up).
 */
export const REGION_WEIGHTS: CostWeights = { reach: 2, shift: 0.9, distance: 0.04, stringChange: 0.1, legatoSameString: 2, follow: 0.45, openHigh: 0.8 };

interface Obs {
  midi: number;
  time: number;
  legato: boolean;
  ctx: TrackerContext;
}

interface Hyp {
  pos: Position | null;
  /** estimated centre fret of the fretting hand on this path */
  hand: number | null;
  lastTime: number;
  cost: number;
  /** positions chosen on this path, aligned with the observation window */
  path: Position[];
}

export interface PushResult extends Estimate {
  /** index of this note in the tracker's sequence (stable id for refinement and correction) */
  index: number;
  /** earlier notes whose best position changed with this note */
  refined: { index: number; string: number; fret: number }[];
  /** current estimated hand centre (fret) on the best path */
  hand: number | null;
}

const key = (s: number, f: number) => `${s}:${f}`;
const TEMP = 0.6;

export class PositionTracker {
  params: TrackerParams;
  private beam: Hyp[] = [];
  private obs: Obs[] = [];
  /** sequence index of obs[0] */
  private base = 0;
  private constraints = new Map<number, { string: number; fret: number }>();
  /** last positions reported for each index still in the window */
  private reported = new Map<number, string>();

  constructor(params: Partial<TrackerParams> = {}) {
    this.params = { ...DEFAULT_TRACKER_PARAMS, ...params };
    this.reset();
  }

  reset(): void {
    this.beam = [{ pos: null, hand: null, lastTime: -Infinity, cost: 0, path: [] }];
    this.obs = [];
    this.base = 0;
    this.constraints.clear();
    this.reported.clear();
  }

  setParams(p: Partial<TrackerParams>): void {
    this.params = { ...this.params, ...p };
  }

  /** Hand centre (fret) on the current best path. */
  get hand(): number | null {
    return this.best()?.hand ?? null;
  }

  /** Index the next pushed note will get. */
  get nextIndex(): number {
    return this.base + this.obs.length;
  }

  push(midi: number, ctx: TrackerContext, time: number, legato = false): PushResult {
    const index = this.base + this.obs.length;
    this.obs.push({ midi, time, legato, ctx });
    const expanded = this.step(this.beam, this.obs[this.obs.length - 1], index);
    if (!expanded.length) {
      // pitch not on this guitar: keep the beam, drop the observation
      this.obs.pop();
      return { index, best: null, alternatives: [], confidence: 0, refined: [], hand: this.hand };
    }
    this.beam = this.prune(expanded);
    // trim the remembered window (paths keep only window-many positions)
    while (this.obs.length > this.params.window) {
      this.obs.shift();
      this.reported.delete(this.base);
      this.constraints.delete(this.base);
      this.base++;
      for (const h of this.beam) h.path.shift();
    }
    const ranked = this.rankCurrent(expanded);
    const best = ranked[0] ?? null;
    const refined = this.refinements(index);
    if (best) this.reported.set(index, key(best.string, best.fret));
    return { index, best, alternatives: ranked.slice(1), confidence: best?.probability ?? 0, refined, hand: this.hand };
  }

  /**
   * Pin note `index` to a position (exact MIDI string, or a user correction) and
   * re-decode the window. Returns refined positions of other notes that changed.
   */
  constrain(index: number, pos: { string: number; fret: number }): { index: number; string: number; fret: number }[] {
    const i = index - this.base;
    if (i < 0 || i >= this.obs.length) return [];
    this.constraints.set(index, pos);
    this.reported.set(index, key(pos.string, pos.fret));
    this.redecode();
    return this.refinements(-1);
  }

  /** Best path positions for the notes still in the window (index → position). */
  bestPath(): { index: number; string: number; fret: number }[] {
    const b = this.best();
    if (!b) return [];
    return b.path.map((p, i) => ({ index: this.base + i, string: p.string, fret: p.fret }));
  }

  // ------------------------------------------------------------------ internals

  private best(): Hyp | null {
    let b: Hyp | null = null;
    for (const h of this.beam) if (!b || h.cost < b.cost) b = h;
    return b;
  }

  private redecode(): void {
    let beam: Hyp[] = [{ pos: null, hand: null, lastTime: -Infinity, cost: 0, path: [] }];
    // start from the state before the window: approximate it with the best path's hand at the window start
    for (let i = 0; i < this.obs.length; i++) {
      const ex = this.step(beam, this.obs[i], this.base + i);
      if (!ex.length) continue;
      beam = this.prune(ex);
    }
    this.beam = beam;
  }

  private step(beam: Hyp[], o: Obs, index: number): Hyp[] {
    const { ctx } = o;
    let cands = tabPositions(o.midi, { tuning: ctx.tuning, fretCount: ctx.fretCount, capo: ctx.capo, maxFrets: ctx.maxFrets });
    if (ctx.range) {
      const inside = cands.filter((p) => inRange(p, ctx.range!, ctx.capo));
      if (inside.length) cands = inside;
    }
    const pin = this.constraints.get(index);
    if (pin) cands = cands.filter((p) => p.string === pin.string && p.fret === pin.fret);
    if (!cands.length) return [];
    const out: Hyp[] = [];
    for (const h of beam) {
      for (const p of cands) {
        const w = this.params.weights ?? (ctx.range ? REGION_WEIGHTS : DEFAULT_WEIGHTS);
        const c = transitionCost(h, p, o, w) + emissionCost(p, h, o) + (this.params.handSpan ? handSpanCost(h, p, o, this.obs, this.params.handSpan) : 0);
        out.push({ pos: p, hand: nextHand(h, p, o.time, ctx.capo, w), lastTime: o.time, cost: h.cost + c, path: [...h.path, p] });
      }
    }
    return out;
  }

  private prune(hs: Hyp[]): Hyp[] {
    // merge paths that end in the same position with (almost) the same hand: keep the cheaper one
    const byState = new Map<string, Hyp>();
    for (const h of hs) {
      const k = `${h.pos!.string}:${h.pos!.fret}:${h.hand === null ? 'n' : Math.round(h.hand)}`;
      const cur = byState.get(k);
      if (!cur || h.cost < cur.cost) byState.set(k, h);
    }
    const kept = [...byState.values()].sort((a, b) => a.cost - b.cost).slice(0, Math.max(1, this.params.width));
    // renormalise costs to avoid unbounded growth
    const m = kept[0].cost;
    for (const h of kept) h.cost -= m;
    return kept;
  }

  /** Relative weight of each position for the current note, over every expanded path. */
  private rankCurrent(expanded: Hyp[]): RankedPosition[] {
    const bestCost = new Map<string, { p: Position; cost: number }>();
    for (const h of expanded) {
      const k = key(h.pos!.string, h.pos!.fret);
      const cur = bestCost.get(k);
      if (!cur || h.cost < cur.cost) bestCost.set(k, { p: h.pos!, cost: h.cost });
    }
    const items = [...bestCost.values()];
    const min = Math.min(...items.map((x) => x.cost));
    const ws = items.map((x) => Math.exp(-(x.cost - min) / TEMP));
    const sum = ws.reduce((a, b) => a + b, 0);
    return items
      .map((x, i) => ({ ...x.p, score: -(x.cost - min), probability: ws[i] / sum }))
      .sort((a, b) => b.probability - a.probability);
  }

  /** Notes (other than `except`) whose position on the best path differs from what was last reported. */
  private refinements(except: number): { index: number; string: number; fret: number }[] {
    const out: { index: number; string: number; fret: number }[] = [];
    for (const r of this.bestPath()) {
      if (r.index === except) continue;
      const k = key(r.string, r.fret);
      const prev = this.reported.get(r.index);
      if (prev !== undefined && prev !== k) {
        out.push(r);
        this.reported.set(r.index, k);
      }
    }
    return out;
  }
}

// ------------------------------------------------------------------ cost model
//
// The same hand-continuity cost as the greedy PositionEstimator (so width 1 behaves
// like it), carried per path. The beam's gain is that a path is judged on the whole
// phrase, not note by note.

/** How much of the previous hand position is remembered after a pause. */
function memoryFor(gap: number): number {
  return gap > 4 ? 0.2 : gap > 1.5 ? 0.6 : 1;
}

function defaultCenter(ctx: TrackerContext): number {
  return ctx.range ? (ctx.range[0] + ctx.range[1]) / 2 : ctx.style === 'lead' ? 7 : 3;
}

function transitionCost(h: Hyp, p: Position, o: Obs, w: CostWeights): number {
  const { ctx } = o;
  const gap = o.time - h.lastTime;
  const hint = ctx.handHint !== undefined && Number.isFinite(ctx.handHint) ? ctx.handHint : null;
  const center = hint ?? h.hand ?? defaultCenter(ctx);
  // an observed hand position is not forgotten during a pause
  const memory = hint !== null ? 1 : memoryFor(gap);
  const open = p.fret === ctx.capo;
  let c = 0;
  if (!open) {
    // a hand covers ~4 frets without shifting; shifting costs more the further it goes
    const d = Math.abs(p.fret - center);
    c += Math.max(0, d - w.reach) * w.shift * memory + d * w.distance;
  } else {
    c += ctx.style === 'open-position' ? -0.8 : ctx.style === 'lead' ? (center > 5 ? 0.9 : 0.2) : center > 7 ? w.openHigh : 0;
  }
  if (h.pos && memory > 0.5) {
    c += Math.abs(p.string - h.pos.string) * w.stringChange;
    // hammer-ons, pull-offs and slides stay on the string
    if (o.legato && p.string === h.pos.string && Math.abs(p.fret - h.pos.fret) <= 5) c -= w.legatoSameString;
  }
  return c;
}

/** Cost of the stretch this note asks of the hand (see HandSpan); path[k] belongs to obs[k]. */
export function handSpanCost(h: { path: Position[] }, p: Position, o: { time: number; legato: boolean; ctx: TrackerContext }, obs: { time: number }[], span: HandSpan): number {
  const capo = o.ctx.capo;
  if (p.fret <= capo) return 0;
  let c = 0;
  for (let k = h.path.length - 1; k >= 0; k--) {
    const t = obs[k]?.time;
    if (t === undefined || o.time - t > span.shiftSec) break;
    const q = h.path[k];
    if (q.fret <= capo) continue;
    if (k === h.path.length - 1 && o.legato && q.string === p.string) continue; // slide
    const excess = Math.abs(p.fret - q.fret) - span.maxStretch;
    if (excess > 0) c += excess * span.penalty;
  }
  return c;
}

function emissionCost(p: Position, h: Hyp, o: Obs): number {
  const { ctx } = o;
  let c = 0;
  if (ctx.style === 'low-frets') c += p.fret * 0.15;
  if (ctx.style === 'open-position' && p.fret > 5) c += (p.fret - 5) * 0.3;
  if (p.fret > 12 && p.string <= 1) c += 0.4; // very high frets on the thick strings are rarely used
  if (ctx.range && !inRange(p, ctx.range, ctx.capo)) c += 3;
  if (ctx.pattern && ctx.pattern.size) c += ctx.pattern.has(key(p.string, p.fret)) ? -0.9 : 0.4;
  if (ctx.learned) c -= ctx.learned(o.midi, p, h.hand);
  if (ctx.stringEvidence && ctx.stringEvidence.length > p.string) {
    const ev = ctx.stringEvidence;
    const max = Math.max(...ev);
    c += Math.min(3, max - ev[p.string]); // log-likelihood gap, capped: timbre is supporting evidence only
  }
  if (ctx.positionEvidence) c += Math.min(4, -ctx.positionEvidence(p)); // capped: the camera can be wrong
  return c;
}

function nextHand(h: Hyp, p: Position, time: number, capo: number, w: CostWeights): number | null {
  if (p.fret === capo) return h.hand; // open strings do not move the hand
  if (h.hand === null || time - h.lastTime > 4) return p.fret;
  return h.hand * (1 - w.follow) + p.fret * w.follow;
}
