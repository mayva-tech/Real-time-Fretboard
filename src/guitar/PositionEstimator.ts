import { tabPositions, inRange, type Position } from './FretboardMapper';

export type PlayingStyle = 'balanced' | 'lead' | 'open-position' | 'low-frets';

export interface EstimatorContext {
  tuning: number[];
  fretCount: number;
  capo: number;
  range: [number, number] | null;
  style: PlayingStyle;
  /** positions belonging to the currently selected scale pattern (optional) */
  pattern?: Set<string>;
  /** highest comfortable fret per string (see comfortFrets); positions above it are not used when another exists */
  maxFrets?: number[] | null;
}

export interface RankedPosition extends Position {
  score: number;
  probability: number;
}

export interface Estimate {
  best: RankedPosition | null;
  alternatives: RankedPosition[];
  /** probability of the best candidate — never presented as "confirmed" */
  confidence: number;
}

const key = (s: number, f: number) => `${s}:${f}`;

/**
 * Smart position tracking: ranks every fretboard location of a pitch with a
 * weighted cost combining hand-position continuity, string transitions,
 * the selected region, the scale pattern, open-string preference and
 * playing style. Output is always an *estimate*.
 */
export class PositionEstimator {
  private handCenter: number | null = null;
  private lastString: number | null = null;
  private lastFret: number | null = null;
  private lastTime = -Infinity;

  reset(): void {
    this.handCenter = null;
    this.lastString = null;
    this.lastFret = null;
    this.lastTime = -Infinity;
  }

  get hand(): number | null {
    return this.handCenter;
  }

  rank(midi: number, ctx: EstimatorContext, time: number, legato = false): RankedPosition[] {
    let cands = tabPositions(midi, { tuning: ctx.tuning, fretCount: ctx.fretCount, capo: ctx.capo, maxFrets: ctx.maxFrets });
    if (ctx.range) {
      const inside = cands.filter((p) => inRange(p, ctx.range!, ctx.capo));
      if (inside.length) cands = inside;
    }
    if (!cands.length) return [];
    const gap = time - this.lastTime;
    const memory = gap > 4 ? 0.2 : gap > 1.5 ? 0.6 : 1; // forget the hand position after long pauses
    const center = this.handCenter ?? (ctx.range ? (ctx.range[0] + ctx.range[1]) / 2 : ctx.style === 'lead' ? 7 : 3);

    const costs = cands.map((p) => {
      let c = 0;
      const open = p.fret === ctx.capo;
      // hand-position continuity: a hand covers ~4 frets without shifting
      if (!open) {
        const d = Math.abs(p.fret - center);
        c += Math.max(0, d - 2) * 0.9 * memory + d * 0.08;
      } else {
        c += ctx.style === 'open-position' ? -0.8 : ctx.style === 'lead' ? (center > 5 ? 0.9 : 0.2) : center > 7 ? 0.8 : 0;
      }
      // string transitions: prefer staying on / near the previous string
      if (this.lastString !== null && memory > 0.5) {
        const ds = Math.abs(p.string - this.lastString);
        c += ds * 0.25;
        if (legato && p.string === this.lastString && this.lastFret !== null && Math.abs(p.fret - this.lastFret) <= 5) c -= 1.2;
      }
      // style
      if (ctx.style === 'low-frets') c += p.fret * 0.15;
      if (ctx.style === 'open-position' && p.fret > 5) c += (p.fret - 5) * 0.3;
      // ergonomics: very high frets on the thick strings are rarely used
      if (p.fret > 12 && p.string <= 1) c += 0.4;
      // selected region / scale pattern
      if (ctx.range && !inRange(p, ctx.range, ctx.capo)) c += 3;
      if (ctx.pattern && ctx.pattern.size) c += ctx.pattern.has(key(p.string, p.fret)) ? -0.9 : 0.4;
      return c;
    });
    const temp = 0.6;
    const ws = costs.map((c) => Math.exp(-c / temp));
    const sum = ws.reduce((a, b) => a + b, 0);
    return cands
      .map((p, i) => ({ ...p, score: -costs[i], probability: ws[i] / sum }))
      .sort((a, b) => b.probability - a.probability);
  }

  estimate(midi: number, ctx: EstimatorContext, time: number, legato = false): Estimate {
    const ranked = this.rank(midi, ctx, time, legato);
    const best = ranked[0] ?? null;
    return { best, alternatives: ranked.slice(1), confidence: best?.probability ?? 0 };
  }

  /** Commit a chosen position so later estimates follow the hand. */
  commit(p: Position, time: number, capo = 0): void {
    if (p.fret !== capo) {
      this.handCenter = this.handCenter === null || time - this.lastTime > 4 ? p.fret : this.handCenter * 0.55 + p.fret * 0.45;
    }
    this.lastString = p.string;
    this.lastFret = p.fret;
    this.lastTime = time;
  }
}
