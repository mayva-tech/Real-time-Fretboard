import { mod12 } from '../theory/NoteUtils';

/**
 * Physically playable chord-fingering solver (Phase 4, §19).
 *
 * Given the pitches sounding together, enumerates every assignment of one pitch
 * per string (no string used twice, frets inside the neck and behind no capo),
 * rejects shapes a hand cannot hold (more than 4 fingers after the best barre,
 * a fretted span above 5 frets) and ranks the rest by playing cost: span, height
 * on the neck, muted strings between played ones, crossed voices (a higher pitch
 * on a thicker string), barres, open strings and distance from the previous hand.
 *
 * When nothing is playable it says so instead of producing impossible tablature.
 * Scores are heuristic costs turned into relative weights, not probabilities.
 */

export interface FingeringOptions {
  tuning: number[];
  fretCount: number;
  capo: number;
  /** previous hand centre (fret), if known */
  hand?: number | null;
  max?: number;
  /** highest comfortable fret per string (see comfortFrets) */
  maxFrets?: number[] | null;
}

export interface Fingering {
  /** fret per string, low string first; null = not played */
  shape: (number | null)[];
  positions: { string: number; fret: number; midi: number }[];
  /** total playing cost (lower = easier) */
  cost: number;
  /** relative weight among the returned fingerings (0..1), not a probability */
  weight: number;
  span: number;
  fingers: number;
  barre: { fret: number; fromString: number; toString: number } | null;
}

export interface FingeringResult {
  fingerings: Fingering[];
  /** true when no playable fingering exists, or the best two are close */
  ambiguous: boolean;
  /** why nothing could be placed, when `fingerings` is empty */
  reason?: string;
  /** lowest sounding pitch */
  bassMidi: number | null;
}

const MAX_SPAN = 5;
const TEMP = 0.7;

export function solveFingering(midisIn: number[], o: FingeringOptions): FingeringResult {
  const midis = [...new Set(midisIn)].sort((a, b) => a - b);
  const strings = o.tuning.length;
  const bassMidi = midis[0] ?? null;
  if (!midis.length) return { fingerings: [], ambiguous: false, bassMidi };
  if (midis.length > strings) return { fingerings: [], ambiguous: true, reason: `${midis.length} pitches but only ${strings} strings`, bassMidi };

  // candidate strings per pitch
  const options = midis.map((m) => {
    const out: number[] = [];
    for (let s = 0; s < strings; s++) {
      const f = m - o.tuning[s];
      if (f >= o.capo && f <= o.fretCount) out.push(s);
    }
    // prefer comfortable frets on the thick strings; keep the rest only if nothing else fits
    const ok = o.maxFrets ? out.filter((s) => m - o.tuning[s] <= (o.maxFrets![s] ?? Infinity)) : out;
    return ok.length ? ok : out;
  });
  const missing = midis.filter((_, i) => !options[i].length);
  if (missing.length) return { fingerings: [], ambiguous: true, reason: 'a pitch is outside the neck', bassMidi };

  const found: Fingering[] = [];
  const shape: (number | null)[] = Array(strings).fill(null);
  const dfs = (i: number) => {
    if (i === midis.length) {
      const f = rateShape(shape, o);
      if (f) found.push(f);
      return;
    }
    for (const s of options[i]) {
      if (shape[s] !== null) continue;
      shape[s] = midis[i] - o.tuning[s];
      dfs(i + 1);
      shape[s] = null;
    }
  };
  dfs(0);
  if (!found.length) return { fingerings: [], ambiguous: true, reason: 'no fingering fits one hand (stretch or finger count)', bassMidi };
  found.sort((a, b) => a.cost - b.cost);
  const top = found.slice(0, o.max ?? 5);
  const ws = top.map((f) => Math.exp(-(f.cost - top[0].cost) / TEMP));
  const sum = ws.reduce((a, b) => a + b, 0);
  top.forEach((f, i) => (f.weight = ws[i] / sum));
  const ambiguous = top.length > 1 && top[1].cost - top[0].cost < 0.3;
  return { fingerings: top, ambiguous, bassMidi };
}

/** Playing cost of one shape (fret per string), or null when a hand cannot hold it. */
export function rateShape(shape: (number | null)[], o: FingeringOptions): Fingering | null {
  const played = shape.map((f, s) => ({ s, f })).filter((x): x is { s: number; f: number } => x.f !== null);
  const fretted = played.filter((x) => x.f > o.capo);
  const frets = fretted.map((x) => x.f);
  const minF = frets.length ? Math.min(...frets) : o.capo;
  const maxF = frets.length ? Math.max(...frets) : o.capo;
  const span = frets.length ? maxF - minF : 0;
  if (span > MAX_SPAN) return null;

  // best single barre: a run of adjacent strings all fretted at ≥ b (or muted), with ≥ 2 notes at b
  let barre: Fingering['barre'] = null;
  let saving = 0;
  for (const b of new Set(frets)) {
    let runStart = -1, atB = 0, first = -1, last = -1;
    const close = () => {
      if (atB >= 2 && atB - 1 > saving) { saving = atB - 1; barre = { fret: b, fromString: first, toString: last }; }
      runStart = -1; atB = 0; first = -1; last = -1;
    };
    for (let s = 0; s <= shape.length; s++) {
      const f = s < shape.length ? shape[s] : -1;
      const ok = f === null || (f !== -1 && f > o.capo && f >= b);
      if (!ok) { close(); continue; }
      if (runStart < 0) runStart = s;
      if (f === b) { atB++; if (first < 0) first = s; last = s; }
    }
    close();
  }
  const fingers = fretted.length - saving;
  if (fingers > 4) return null;

  let cost = 0;
  cost += span >= 4 ? (span - 3) * 0.6 : span * 0.1;
  cost += minF * 0.04;
  if (barre) cost += 0.3;
  // muted strings between played strings are hard to keep silent
  const lo = played[0].s, hi = played[played.length - 1].s;
  for (let s = lo; s <= hi; s++) if (shape[s] === null) cost += 0.6;
  cost += (shape.length - 1 - hi) * 0.1; // unplayed treble strings: slightly unusual
  // open strings make chords easy in low positions
  const opens = played.length - fretted.length;
  cost -= opens * (minF <= 5 ? 0.15 : -0.1);
  // crossed voices: a higher pitch on a thicker string than a lower pitch
  for (let i = 0; i < played.length; i++) for (let j = i + 1; j < played.length; j++) {
    if (o.tuning[played[i].s] + played[i].f > o.tuning[played[j].s] + played[j].f) cost += 0.8;
  }
  cost += fingers * 0.05;
  if (o.hand !== null && o.hand !== undefined && frets.length) cost += Math.abs((minF + maxF) / 2 - o.hand) * 0.15;
  return {
    shape: [...shape], positions: played.map((x) => ({ string: x.s, fret: x.f, midi: o.tuning[x.s] + x.f })),
    cost, weight: 0, span, fingers, barre,
  };
}

/** Bass pitch class and whether the voicing is an inversion of `rootPc`. */
export function voicingInfo(midis: number[], rootPc: number): { bassPc: number; inverted: boolean } {
  const bass = Math.min(...midis);
  return { bassPc: mod12(bass), inverted: mod12(bass) !== mod12(rootPc) };
}
