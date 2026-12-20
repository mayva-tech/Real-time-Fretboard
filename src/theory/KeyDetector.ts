import { KEY_NAMES, mod12 } from './NoteUtils';

// Krumhansl–Kessler key profiles
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export interface KeyEstimate {
  rootPc: number;
  mode: 'major' | 'minor';
  name: string;
  correlation: number;
  confidence: number; // 0..1 margin-based
}

/** Build a 12-bin pitch-class histogram. `weight` defaults to 1 (note count); use duration for duration-weighted. */
export function histogramFromNotes(notes: { midi: number; weight?: number }[]): number[] {
  const h = Array(12).fill(0);
  for (const n of notes) {
    const pc = ((n.midi % 12) + 12) % 12;
    h[pc] += n.weight ?? 1;
  }
  return h;
}

/**
 * Krumhansl–Schmuckler key finding over a duration-weighted pitch-class histogram.
 * Returns [] when there is not enough evidence (a single note can never define a key).
 */
export function estimateKey(histogram: number[], minDistinct = 4, minTotal = 6): KeyEstimate[] {
  const total = histogram.reduce((a, b) => a + b, 0);
  const distinct = histogram.filter((v) => v > 0).length;
  if (distinct < minDistinct || total < minTotal * 0.25) return [];
  const res: KeyEstimate[] = [];
  for (let r = 0; r < 12; r++) {
    for (const [mode, prof] of [['major', MAJOR], ['minor', MINOR]] as const) {
      const rotated = histogram.map((_, i) => histogram[mod12(i + r)]);
      res.push({ rootPc: r, mode, name: `${KEY_NAMES[r]} ${mode}`, correlation: pearson(rotated, prof), confidence: 0 });
    }
  }
  res.sort((a, b) => b.correlation - a.correlation);
  const margin = res[0].correlation - res[1].correlation;
  for (const k of res) k.confidence = Math.max(0, Math.min(1, (k.correlation - res[1].correlation + margin) * 3));
  res[0].confidence = Math.max(0, Math.min(1, margin * 4 + Math.max(0, res[0].correlation - 0.5)));
  return res.slice(0, 3);
}

function pearson(a: number[], b: number[]): number {
  const n = a.length;
  const ma = a.reduce((x, y) => x + y, 0) / n;
  const mb = b.reduce((x, y) => x + y, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}
