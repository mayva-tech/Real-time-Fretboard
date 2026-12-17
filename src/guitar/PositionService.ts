import type { Position } from './FretboardMapper';
import { PositionEstimator, type EstimatorContext, type RankedPosition } from './PositionEstimator';
import { PositionTracker, type HandSpan, type TrackerContext } from './PositionTracker';
import { PositionPreferences } from './PositionPreferences';
import { RegionTracker, type Region } from './PlayingRegion';

/**
 * One entry point for fretboard-position estimation used by the live controller:
 * chooses the multi-hypothesis tracker (default) or the V1 greedy estimator
 * (fallback), maps note ids to tracker indices, applies learned corrections and
 * keeps the playing-region estimate.
 */

export interface PositionResult {
  best: RankedPosition | null;
  alternatives: RankedPosition[];
  /** earlier notes (by note id) whose estimated position was revised */
  refined: { id: number; string: number; fret: number }[];
}

export class PositionService {
  readonly greedy = new PositionEstimator();
  readonly tracker = new PositionTracker();
  readonly region = new RegionTracker();
  prefs: PositionPreferences;
  engine: 'beam' | 'greedy' = 'beam';
  private idToIndex = new Map<number, number>();
  private indexToId = new Map<number, number>();

  constructor(prefs: PositionPreferences = new PositionPreferences()) {
    this.prefs = prefs;
  }

  /** `handSpan`: playable-hand limit for the beam tracker (null = off, undefined = keep). */
  configure(engine: 'beam' | 'greedy', hypotheses: number, handSpan?: HandSpan | null): void {
    if (engine !== this.engine) this.reset();
    this.engine = engine;
    this.tracker.setParams({ width: Math.max(1, Math.min(32, Math.round(hypotheses))), ...(handSpan !== undefined ? { handSpan } : {}) });
  }

  reset(): void {
    this.greedy.reset();
    this.tracker.reset();
    this.region.reset();
    this.idToIndex.clear();
    this.indexToId.clear();
  }

  /** Estimated hand centre (fret), or null. */
  get hand(): number | null {
    return this.engine === 'beam' ? this.tracker.hand : this.greedy.hand;
  }

  estimate(id: number, midi: number, ctx: Omit<TrackerContext, 'learned'>, time: number, legato: boolean): PositionResult {
    if (this.engine === 'greedy') {
      const est = this.greedy.estimate(midi, ctx, time, legato);
      if (est.best) this.greedy.commit(est.best, time, ctx.capo);
      return { best: est.best, alternatives: est.alternatives, refined: [] };
    }
    const r = this.tracker.push(midi, { ...ctx, learned: (m, p, hand) => this.prefs.bonus(m, p, hand) }, time, legato);
    if (r.best) this.link(id, r.index);
    return { best: r.best, alternatives: r.alternatives, refined: this.toIds(r.refined) };
  }

  /** A position known exactly (per-string MIDI). */
  exact(id: number, midi: number, pos: { string: number; fret: number }, ctx: EstimatorContext, time: number): void {
    if (this.engine === 'greedy') {
      this.greedy.commit({ ...pos, midi }, time, ctx.capo);
      return;
    }
    const r = this.tracker.push(midi, ctx, time, false);
    this.link(id, r.index);
    this.tracker.constrain(r.index, pos);
  }

  /**
   * The player corrected note `id` to `pos`. Re-anchors the tracker (when the note is
   * still in its window), learns the preference, and returns other revised notes.
   */
  correct(id: number, midi: number, pos: { string: number; fret: number }, time: number, capo: number, learn = true): PositionResult['refined'] {
    if (learn) {
      this.prefs.record(midi, pos.string, pos.fret > capo ? pos.fret : this.hand);
      this.prefs.save();
    }
    if (this.engine === 'greedy') {
      this.greedy.commit({ ...pos, midi } as Position, time, capo);
      return [];
    }
    const index = this.idToIndex.get(id);
    if (index === undefined) return [];
    return this.toIds(this.tracker.constrain(index, pos));
  }

  updateRegion(fretCount: number, openNote: boolean, lock: [number, number] | null): Region | null {
    return this.region.update(this.hand, fretCount, openNote, lock);
  }

  private link(id: number, index: number): void {
    this.idToIndex.set(id, index);
    this.indexToId.set(index, id);
    // forget mappings that fell out of the tracker window
    const oldest = this.tracker.nextIndex - this.tracker.params.window - 1;
    for (const [i, nid] of this.indexToId) {
      if (i < oldest) { this.indexToId.delete(i); this.idToIndex.delete(nid); }
    }
  }

  private toIds(rs: { index: number; string: number; fret: number }[]): PositionResult['refined'] {
    const out: PositionResult['refined'] = [];
    for (const r of rs) {
      const id = this.indexToId.get(r.index);
      if (id !== undefined) out.push({ id, string: r.string, fret: r.fret });
    }
    return out;
  }
}
