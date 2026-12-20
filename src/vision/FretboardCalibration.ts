/**
 * Camera → fretboard geometry (Phase 9, §34–35, experimental).
 *
 * The player marks four points on the camera image: where the lowest and the highest
 * string cross the nut, and where they cross a reference fret (12 by default, or any
 * fret that is visible). A planar homography maps image pixels to "board" coordinates:
 *
 *   x = distance from the nut as a fraction of the scale length (fret f sits at 1 − 2^(−f/12))
 *   y = 0 on the lowest string, 1 on the highest string
 *
 * The fretboard is close to a plane, so a homography absorbs both camera perspective
 * and the neck taper (the four points define the board's quadrilateral). It does not
 * model neck relief, lens distortion or strings that are not straight.
 */

export interface Pt { x: number; y: number }

export interface CalibrationPoints {
  nutLow: Pt;
  nutHigh: Pt;
  refLow: Pt;
  refHigh: Pt;
}

export interface FretboardCalibration {
  /** points in raw (un-mirrored) video pixels */
  points: CalibrationPoints;
  refFret: number;
  /** video size the points were marked on */
  width: number;
  height: number;
  strings: number;
  /** time the calibration was made (ms since epoch) */
  at: number;
}

export const CALIBRATION_STEPS: { key: keyof CalibrationPoints; prompt: (ref: number) => string }[] = [
  { key: 'nutLow', prompt: () => 'Click where the lowest (thickest) string crosses the nut' },
  { key: 'nutHigh', prompt: () => 'Click where the highest (thinnest) string crosses the nut' },
  { key: 'refLow', prompt: (r) => `Click where the lowest string crosses fret ${r}` },
  { key: 'refHigh', prompt: (r) => `Click where the highest string crosses fret ${r}` },
];

/** Board x of fret wire `f` (fraction of the scale length from the nut). */
export const fretX = (f: number): number => 1 - Math.pow(2, -f / 12);
/** Continuous fret position of board x (inverse of fretX). */
export const xToFret = (x: number): number => (x >= 1 ? 99 : -12 * Math.log2(1 - x));

export type Homography = number[]; // 3×3, row-major, h[8] = 1

/** Solve the homography mapping src[i] → dst[i] (4 correspondences). Null if degenerate. */
export function solveHomography(src: Pt[], dst: Pt[]): Homography | null {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solveLinear(A, b);
  return h ? [...h, 1] : null;
}

export function applyH(h: Homography, p: Pt): Pt {
  const w = h[6] * p.x + h[7] * p.y + h[8];
  return { x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w };
}

export function invertH(h: Homography): Homography | null {
  const [a, b, c, d, e, f, g, i, k] = h;
  const A = e * k - f * i, B = -(d * k - f * g), C = d * i - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  const inv = [A, -(b * k - c * i), b * f - c * e, B, a * k - c * g, -(a * f - c * d), C, -(a * i - b * g), a * e - b * d].map((x) => x / det);
  return inv.map((x) => x / inv[8]);
}

function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-10) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

export interface BoardMap {
  cal: FretboardCalibration;
  /** image pixels → board */
  toBoard: Homography;
  /** board → image pixels */
  toImage: Homography;
}

/** Build the mapping, or return the reason the calibration is unusable. */
export function buildBoardMap(cal: FretboardCalibration): BoardMap | string {
  const { nutLow, nutHigh, refLow, refHigh } = cal.points;
  if (!(cal.refFret >= 1 && cal.refFret <= 24)) return 'The reference fret must be between 1 and 24.';
  const minSide = Math.min(dist(nutLow, nutHigh), dist(refLow, refHigh), dist(nutLow, refLow), dist(nutHigh, refHigh));
  if (minSide < 8) return 'Two calibration points are too close together. Mark them again further apart.';
  // the quadrilateral nutLow → refLow → refHigh → nutHigh must be convex (no crossed sides)
  const quad = [nutLow, refLow, refHigh, nutHigh];
  const signs = quad.map((p, i) => {
    const q = quad[(i + 1) % 4], r = quad[(i + 2) % 4];
    return Math.sign((q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x));
  });
  if (!signs.every((s) => s === signs[0]) || signs[0] === 0) return 'The four points do not form a fretboard shape. Check the order: nut low, nut high, fret low, fret high.';
  const X = fretX(cal.refFret);
  const boardPts = [{ x: 0, y: 0 }, { x: X, y: 0 }, { x: X, y: 1 }, { x: 0, y: 1 }];
  const toBoard = solveHomography(quad, boardPts);
  const toImage = toBoard && invertH(toBoard);
  if (!toBoard || !toImage) return 'The calibration points are degenerate. Mark them again.';
  let err = 0;
  for (let i = 0; i < 4; i++) err = Math.max(err, dist(applyH(toImage, boardPts[i]), quad[i]));
  if (err > 3) return 'The calibration did not reconstruct the marked points. Mark them again more carefully.';
  return { cal, toBoard, toImage };
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Continuous fret and string position of an image point (string 0 = lowest). */
export function imageToFretString(m: BoardMap, p: Pt): { fret: number; string: number } {
  const b = applyH(m.toBoard, p);
  return { fret: xToFret(b.x), string: b.y * (m.cal.strings - 1) };
}

/** Image point of a continuous (fret, string) position. */
export function fretStringToImage(m: BoardMap, fret: number, string: number): Pt {
  return applyH(m.toImage, { x: fretX(fret), y: string / Math.max(1, m.cal.strings - 1) });
}

/**
 * Pixels per fret space and per string gap around a position: how finely the camera
 * resolves the board there. Used to turn landmark noise (pixels) into fret/string units.
 */
export function localResolution(m: BoardMap, fret: number, string: number): { pxPerFret: number; pxPerString: number } {
  const p = fretStringToImage(m, fret, string);
  const pf = fretStringToImage(m, fret + 0.5, string);
  const ps = fretStringToImage(m, fret, string + 0.5);
  return { pxPerFret: 2 * dist(p, pf), pxPerString: 2 * dist(p, ps) };
}

/** Rescale a calibration to a different video size (same camera, new resolution). */
export function rescaleCalibration(cal: FretboardCalibration, width: number, height: number): FretboardCalibration {
  if (!cal.width || !cal.height || (cal.width === width && cal.height === height)) return cal;
  const sx = width / cal.width, sy = height / cal.height;
  const s = (p: Pt): Pt => ({ x: p.x * sx, y: p.y * sy });
  const { nutLow, nutHigh, refLow, refHigh } = cal.points;
  return { ...cal, width, height, points: { nutLow: s(nutLow), nutHigh: s(nutHigh), refLow: s(refLow), refHigh: s(refHigh) } };
}
