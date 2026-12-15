import { describe, expect, it } from 'vitest';
import { PositionEstimator, type EstimatorContext } from '../guitar/PositionEstimator';
import { STANDARD } from '../guitar/TuningManager';

const ctx: EstimatorContext = { tuning: STANDARD.strings, fretCount: 22, capo: 0, range: null, style: 'balanced' };

describe('smart position estimation', () => {
  it('follows hand-position continuity', () => {
    const e = new PositionEstimator();
    // A minor pentatonic box 1 around fret 5
    for (const [s, f, t] of [[0, 5, 0], [0, 8, 0.3], [1, 5, 0.6], [1, 7, 0.9]] as const) e.commit({ string: s, fret: f, midi: STANDARD.strings[s] + f }, t);
    const est = e.estimate(57, ctx, 1.2); // A3
    expect(est.best).toMatchObject({ string: 2, fret: 7 });
    expect(est.confidence).toBeLessThan(1);
    expect(est.alternatives.length).toBe(3);
  });

  it('moves with the hand: the same note is placed differently higher up the neck', () => {
    const e = new PositionEstimator();
    for (const [s, f, t] of [[1, 12, 0], [2, 14, 0.3], [3, 12, 0.6]] as const) e.commit({ string: s, fret: f, midi: STANDARD.strings[s] + f }, t);
    expect(e.estimate(57, ctx, 0.9).best).toMatchObject({ string: 1, fret: 12 });
  });

  it('respects the selected playing region', () => {
    const e = new PositionEstimator();
    expect(e.estimate(57, { ...ctx, range: [15, 19] }, 0).best).toMatchObject({ string: 0, fret: 17 });
  });

  it('prefers open strings in open-position style', () => {
    const e = new PositionEstimator();
    expect(e.estimate(55, { ...ctx, style: 'open-position' }, 0).best?.fret).toBe(0);
  });

  it('probabilities sum to 1', () => {
    const r = new PositionEstimator().rank(64, ctx, 0);
    expect(r.reduce((a, b) => a + b.probability, 0)).toBeCloseTo(1, 6);
  });
});
