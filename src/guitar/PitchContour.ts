/**
 * Pitch contour of a note: how far the sounding pitch sits from the written note
 * (cents) every PITCH_STEP seconds from the note start. Recorded from the pitch
 * tracker while the note sounds (live and in recording analysis) so tab playback
 * can reproduce bends, releases, vibrato and slides as they were played.
 */

export const PITCH_STEP = 0.02;
const MAX_POINTS = Math.round(4 / PITCH_STEP); // 4 s

export class ContourRecorder {
  private bins: number[][] = [];
  private readonly t0: number;
  constructor(t0: number) {
    this.t0 = t0;
  }

  push(t: number, cents: number): void {
    if (!Number.isFinite(cents) || Math.abs(cents) > 600) return; // tracker glitch
    const i = Math.floor((t - this.t0) / PITCH_STEP);
    if (i < 0 || i >= MAX_POINTS) return;
    (this.bins[i] ??= []).push(cents);
  }

  /** Median per step, gaps filled from the previous step, 3-point median smoothing; integer cents. */
  finish(): number[] | undefined {
    if (!this.bins.length) return undefined;
    const raw: number[] = [];
    let last = 0;
    for (let i = 0; i < this.bins.length; i++) {
      const b = this.bins[i];
      if (b?.length) { const s = [...b].sort((x, y) => x - y); last = s[s.length >> 1]; }
      raw.push(last);
    }
    // the tracker keeps the note while the next one already sounds: a jump (> 60 cents in one
    // step, far faster than a bend or a slide-in) in the last 100 ms is the next note, not this one
    for (let i = Math.max(1, raw.length - 5); i < raw.length; i++) {
      if (Math.abs(raw[i] - raw[i - 1]) > 60) { raw.length = i; break; }
    }
    const out = raw.map((v, i) => {
      const w = [raw[i - 1] ?? v, v, raw[i + 1] ?? v].sort((x, y) => x - y);
      return Math.round(w[1]);
    });
    return out.some((v) => Math.abs(v) >= 8) ? out : undefined; // a steady note needs no contour
  }
}

/** Cents at time t (s from the note start), linearly interpolated; 0 past the end of the data. */
export function contourAt(c: number[], t: number): number {
  const x = t / PITCH_STEP;
  const i = Math.floor(x);
  if (i < 0) return c[0] ?? 0;
  if (i >= c.length - 1) return c[c.length - 1] ?? 0;
  return c[i] + (c[i + 1] - c[i]) * (x - i);
}

/** Highest pitch held for at least 4 steps (80 ms), in cents: a bend, not a momentary glitch. */
export function sustainedBend(c: number[] | undefined): number {
  if (!c || c.length < 4) return 0;
  let best = 0;
  for (let i = 0; i + 4 <= c.length; i++) best = Math.max(best, Math.min(c[i], c[i + 1], c[i + 2], c[i + 3]));
  return best;
}

/** Technique a contour shows: a bend (≥ 80 cents up, held ≥ 80 ms) or vibrato (≥ 3 swings of ≥ 15 cents around the mean), else null. */
export function contourTechnique(c: number[] | undefined): 'bend' | 'vibrato' | null {
  if (!c?.length) return null;
  if (sustainedBend(c) >= 80) return 'bend';
  const mean = c.reduce((a, b) => a + b, 0) / c.length;
  let swings = 0, side = 0;
  for (const v of c) {
    const d = v - mean;
    if (Math.abs(d) < 15) continue;
    const s = Math.sign(d);
    if (side !== 0 && s !== side) swings++;
    side = s;
  }
  return swings >= 3 ? 'vibrato' : null;
}
