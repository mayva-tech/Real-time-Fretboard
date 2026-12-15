import { imageToFretString, localResolution, type BoardMap, type Pt } from './FretboardCalibration';

/**
 * Fingertip → fret/string estimates (Phase 9, §36, experimental).
 *
 * Input: hand landmarks from a hand tracker (21 points per hand, MediaPipe layout,
 * normalised to the video size). Output: for each fretting fingertip, a continuous
 * fret/string position on the calibrated board with an uncertainty in fret and string
 * units.
 *
 * What this cannot know (documented, not hidden):
 * - whether a finger is pressing or hovering (the tracker's depth is relative and
 *   too noisy for that), so every fingertip on the board is a candidate;
 * - fingertips hidden behind the neck or other fingers: the tracker still guesses
 *   them, so the hand's own score is used and the noise model is wide;
 * - motion blur: fast-moving tips get a wider uncertainty (speed term);
 * - lighting, camera angle and resolution all change the landmark noise. The base
 *   noise below is an assumption, not a measured value.
 */

export interface Landmark { x: number; y: number; z?: number }
export interface DetectedHand { landmarks: Landmark[]; score: number; handedness?: string }

export const FINGERTIPS = [
  { name: 'index', i: 8 },
  { name: 'middle', i: 12 },
  { name: 'ring', i: 16 },
  { name: 'pinky', i: 20 },
] as const;

export type FingerName = (typeof FINGERTIPS)[number]['name'];

export interface FingertipEstimate {
  finger: FingerName;
  /** image position in video pixels (raw, un-mirrored) */
  px: Pt;
  /** continuous fret position (fret wire f at f.0; the space before wire f is (f−1, f]) */
  fretPos: number;
  /** fret number a finger at this spot would sound (space index) */
  fret: number;
  /** continuous string index (0 = lowest) */
  stringPos: number;
  sigmaFret: number;
  sigmaString: number;
  onBoard: boolean;
}

export interface FingerFrame {
  /** performance.now() of the video frame */
  time: number;
  /** tracker confidence for the fretting hand (0…1) */
  handScore: number;
  tips: FingertipEstimate[];
  /** fret span covered by the on-board fingertips, or null */
  span: [number, number] | null;
}

export interface EstimatorOptions {
  fretCount: number;
  /** base landmark noise as a fraction of the video width (assumed, see above) */
  noise?: number;
}

const DEFAULT_NOISE = 0.01;

/** Pick the fretting hand: the one with most fingertips on the calibrated board. */
export function pickFrettingHand(hands: DetectedHand[], map: BoardMap, w: number, h: number, fretCount: number): DetectedHand | null {
  let best: DetectedHand | null = null, bestScore = 0;
  for (const hand of hands) {
    if (hand.landmarks.length < 21) continue;
    let on = 0;
    for (const t of FINGERTIPS) {
      const lm = hand.landmarks[t.i];
      const fs = imageToFretString(map, { x: lm.x * w, y: lm.y * h });
      if (isOnBoard(fs.fret, fs.string, map.cal.strings, fretCount)) on++;
    }
    const s = on + hand.score * 0.5;
    if (on > 0 && s > bestScore) { best = hand; bestScore = s; }
  }
  return best;
}

const isOnBoard = (fret: number, string: number, strings: number, fretCount: number) =>
  Number.isFinite(fret) && fret > -0.6 && fret < fretCount + 0.5 && string > -0.7 && string < strings - 0.3;

/**
 * Estimate fingertip positions for one frame. `prev` (the previous frame) gives the
 * speed term for motion blur.
 */
export function estimateFingers(hand: DetectedHand | null, map: BoardMap, w: number, h: number, time: number, opts: EstimatorOptions, prev: FingerFrame | null = null): FingerFrame {
  if (!hand) return { time, handScore: 0, tips: [], span: null };
  const base = (opts.noise ?? DEFAULT_NOISE) * w;
  const dt = prev ? Math.max(1, time - prev.time) : 0;
  const tips: FingertipEstimate[] = [];
  for (const t of FINGERTIPS) {
    const lm = hand.landmarks[t.i];
    if (!lm) continue;
    const px = { x: lm.x * w, y: lm.y * h };
    const fs = imageToFretString(map, px);
    const onBoard = isOnBoard(fs.fret, fs.string, map.cal.strings, opts.fretCount);
    const old = prev?.tips.find((x) => x.finger === t.name);
    // pixels moved per 1/30 s: a blur proxy
    const speed = old && dt ? (Math.hypot(px.x - old.px.x, px.y - old.px.y) * (1000 / 30)) / dt : 0;
    const sigmaPx = base + 0.5 * speed;
    const res = onBoard ? localResolution(map, Math.max(0.5, fs.fret), Math.min(Math.max(fs.string, 0), map.cal.strings - 1)) : { pxPerFret: 1, pxPerString: 1 };
    // a low hand score (occlusion, partial hand) widens everything
    const trust = 0.5 + 0.5 * Math.max(0, Math.min(1, hand.score));
    tips.push({
      finger: t.name, px, fretPos: fs.fret, stringPos: fs.string,
      fret: Math.max(0, Math.ceil(fs.fret - 0.15)), // a fingertip sits just behind its fret wire
      sigmaFret: Math.max(0.25, sigmaPx / Math.max(1e-3, res.pxPerFret) / trust),
      sigmaString: Math.max(0.3, sigmaPx / Math.max(1e-3, res.pxPerString) / trust),
      onBoard,
    });
  }
  const on = tips.filter((x) => x.onBoard);
  const span: [number, number] | null = on.length ? [Math.min(...on.map((x) => x.fret)), Math.max(...on.map((x) => x.fret))] : null;
  return { time, handScore: hand.score, tips, span };
}
