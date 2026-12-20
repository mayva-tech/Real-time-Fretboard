import { describe, expect, it } from 'vitest';
import { NoiseGate } from '../audio/NoiseGate';

function rmsAtDb(db: number): number {
  return 10 ** (db / 20);
}

describe('NoiseGate (KI-48)', () => {
  it('closes after 4× hold when the signal lingers in the hysteresis band', () => {
    const g = new NoiseGate(-50, 6, 0.05);
    expect(g.process(rmsAtDb(-47), 0)).toBe(true);
    // 3 dB under threshold stays in the 6 dB hysteresis band
    const hop = 0.01;
    let t = hop;
    let closedAt: number | null = null;
    for (; t <= 1; t += hop) {
      if (!g.process(rmsAtDb(-53), t) && closedAt === null) closedAt = t;
    }
    expect(closedAt).not.toBeNull();
    expect(closedAt!).toBeGreaterThanOrEqual(0.05);
    expect(closedAt!).toBeLessThanOrEqual(0.25); // 4 × 50 ms hold, plus one hop
  });

  it('stays open through a brief dip below threshold within the hold time', () => {
    const g = new NoiseGate(-50, 6, 0.05);
    expect(g.process(rmsAtDb(-40), 0)).toBe(true);
    expect(g.process(rmsAtDb(-80), 0.02)).toBe(true);
    expect(g.process(rmsAtDb(-40), 0.03)).toBe(true);
  });

  it('closes after the hold once the signal drops below the hysteresis floor', () => {
    const g = new NoiseGate(-50, 6, 0.05);
    expect(g.process(rmsAtDb(-40), 0)).toBe(true);
    expect(g.process(rmsAtDb(-80), 0.02)).toBe(true);
    expect(g.process(rmsAtDb(-80), 0.05)).toBe(false);
  });
});
