import type { FingerFrame } from './FingerEstimator';

/**
 * Audio-visual fusion (Phase 9, §37, experimental).
 *
 * Audio decides the pitch. The camera only re-weights the candidate positions of that
 * pitch: each candidate (string, fret) gets a log-likelihood from the fingertips seen
 * near it. The position tracker adds it to its emission cost, so camera evidence is
 * combined with hand continuity, learned corrections and timbre, not used on its own.
 *
 * - A fretted candidate scores by the closest fingertip (Gaussian in fret and string
 *   units, widths from the fingertip's uncertainty), mixed with a floor `epsilon`
 *   (the camera can be wrong: hovering finger, bad landmark, stale calibration).
 * - Open-string candidates get a fixed neutral likelihood: the camera cannot reliably
 *   tell that no finger is on a string.
 * - No evidence at all (null) when the frame is old, the hand score is low or no
 *   fingertip is on the board: the tracker then runs on audio alone.
 */

export interface FusionOptions {
  /** multiplier on the camera's log-likelihood (0 = off) */
  weight: number;
  /** probability that the camera is simply wrong */
  epsilon: number;
  /** frames older than this (ms) are ignored */
  maxAgeMs: number;
  minHandScore: number;
  /** likelihood given to open-string candidates */
  openLikelihood: number;
}

export const DEFAULT_FUSION: FusionOptions = { weight: 1, epsilon: 0.05, maxAgeMs: 250, minHandScore: 0.5, openLikelihood: 0.3 };

/** Where a fingertip sits inside the fret space it frets: just behind the wire. */
const TIP_OFFSET = 0.3;

export type PositionEvidence = (p: { string: number; fret: number }) => number;

export function visionEvidence(frame: FingerFrame | null, now: number, capo: number, opts: Partial<FusionOptions> = {}): PositionEvidence | null {
  const o = { ...DEFAULT_FUSION, ...opts };
  if (!frame || o.weight <= 0) return null;
  if (now - frame.time > o.maxAgeMs || frame.handScore < o.minHandScore) return null;
  const tips = frame.tips.filter((t) => t.onBoard);
  if (!tips.length) return null;
  const logEps = Math.log(o.epsilon);
  return (p) => {
    if (p.fret <= capo) return o.weight * Math.log(o.epsilon + (1 - o.epsilon) * o.openLikelihood);
    let g = 0;
    for (const t of tips) {
      const df = (t.fretPos - (p.fret - TIP_OFFSET)) / t.sigmaFret;
      const ds = (t.stringPos - p.string) / t.sigmaString;
      g = Math.max(g, Math.exp(-0.5 * (df * df + ds * ds)));
    }
    const l = Math.log(o.epsilon + (1 - o.epsilon) * g);
    return o.weight * Math.max(logEps, l);
  };
}

/**
 * Camera context for the position tracker: per-position evidence plus the observed
 * hand location (mean fret of the on-board fingertips). With a hand hint the tracker
 * measures shifts from where the camera sees the hand, not from its own guess, so a
 * first note high on the neck is not pulled back to the default low position.
 */
export function visionContext(frame: FingerFrame | null, now: number, capo: number, opts: Partial<FusionOptions> = {}): { positionEvidence: PositionEvidence; handHint: number } | null {
  const ev = visionEvidence(frame, now, capo, opts);
  if (!ev || !frame) return null;
  const on = frame.tips.filter((t) => t.onBoard && t.fret > capo);
  if (!on.length) return { positionEvidence: ev, handHint: NaN };
  return { positionEvidence: ev, handHint: on.reduce((a, t) => a + t.fret, 0) / on.length };
}
