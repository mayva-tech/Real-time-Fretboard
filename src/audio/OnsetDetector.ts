/**
 * Sample-accurate attack detector for picked notes.
 *
 * Splits each hop into 128-sample blocks and tracks the energy of the first
 * difference (x[n] − x[n−1]), which emphasises the broadband click of a pick over
 * the sustained, mostly low-frequency string tone. The onset strength is the
 * ratio of a block's energy to the mean of the two blocks before it, so only the
 * rising edge of an attack counts (a sustained note after the attack stays ≈ 1).
 *
 * Why not hop RMS: a damped-then-re-picked string, a tremolo note or a heavily
 * compressed (distorted) signal barely changes the 10 ms RMS, but always shows a
 * short dip followed by a high-frequency burst at block resolution.
 *
 * Pure and allocation-free per call; runs in the worker and in Node tests.
 */
export class OnsetDetector {
  readonly block: number;
  private hist: Float64Array;
  private hi = 0;
  private filled = 0;
  private prev = 0;
  /** absolute floor for the per-sample HF energy (≈ −70 dBFS), so silence/noise never counts */
  floor = 1e-7;

  constructor(block = 128, historyBlocks = 4) {
    this.block = block;
    this.hist = new Float64Array(historyBlocks);
  }

  /** Returns the strongest attack ratio inside this hop (1 = no change). */
  process(samples: Float32Array): number {
    let best = 1;
    const B = this.block;
    for (let start = 0; start < samples.length; start += B) {
      const end = Math.min(samples.length, start + B);
      let e = 0;
      let prev = this.prev;
      for (let i = start; i < end; i++) {
        const d = samples[i] - prev;
        prev = samples[i];
        e += d * d;
      }
      this.prev = prev;
      e /= end - start;
      if (this.filled >= 2) {
        const n = this.hist.length;
        const ref = (this.hist[(this.hi - 1 + n) % n] + this.hist[(this.hi - 2 + n) % n]) / 2;
        if (e > this.floor) best = Math.max(best, e / Math.max(ref, this.floor));
      }
      this.hist[this.hi] = e;
      this.hi = (this.hi + 1) % this.hist.length;
      this.filled = Math.min(this.hist.length, this.filled + 1);
    }
    return best;
  }

  reset(): void {
    this.hist.fill(0);
    this.hi = 0;
    this.filled = 0;
    this.prev = 0;
  }
}
