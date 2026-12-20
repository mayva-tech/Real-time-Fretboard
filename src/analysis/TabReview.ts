import { FFT } from '../utils/FFT';
import { tabPositions } from '../guitar/FretboardMapper';
import type { TabEvent } from '../guitar/TablatureGenerator';
import type { HandSpan } from '../guitar/PositionTracker';

/**
 * Tab review: compares the generated tab with the recording and corrects the
 * notes the recording does not support, pass after pass until nothing changes.
 *
 * Per note it looks at a harmonic pitch map of the recording over the note's
 * first ~0.2 s and asks:
 *  - octave: is the note really an octave higher/lower? (odd-harmonic test: a
 *    note at m has energy at f, 3f, 5f; the octave above has none there)
 *  - semitone: does the pitch a semitone away start with this note and sound
 *    clearly stronger?
 *  - presence: is the pitch heard at all, and does it start here? Notes that are
 *    neither (bleed, ghost detections) are removed.
 *  - length: how long the pitch actually rings (so the played-back tab matches).
 * Changed pitches get a new string/fret inside the playable hand span.
 * MIDI-confirmed and user-edited notes are never changed.
 *
 * Heuristic: it works on pitch evidence in a mixed recording, so a note masked
 * by other instruments can be judged wrongly. Every change is one undo step.
 */

export interface PitchMap {
  /** first frame centre (s) and hop (s) */
  t0: number;
  hop: number;
  lo: number;
  hi: number;
  /** per frame, per midi (lo..hi): harmonic salience (h1..h6) */
  harm: Float32Array[];
  /** per frame, per midi: odd harmonics only (h1, h3, h5) */
  odd: Float32Array[];
}

export interface PitchMapOptions {
  lo?: number;
  hi?: number;
  hop?: number;
  a4?: number;
  yieldEvery?: () => Promise<void>;
  onProgress?: (p: number) => void;
}

const TARGET_SR = 16000;
const FFT_SIZE = 2048;

function decimate(x: Float32Array, factor: number): Float32Array {
  if (factor <= 1) return x;
  // windowed-sinc low-pass at 0.45 / factor of the input rate, then keep every factor-th sample
  const taps = 8 * factor + 1, mid = (taps - 1) / 2, fc = 0.45 / factor;
  const h = new Float32Array(taps);
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const k = i - mid;
    const sinc = k === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * k) / (Math.PI * k);
    h[i] = sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (taps - 1)));
    sum += h[i];
  }
  for (let i = 0; i < taps; i++) h[i] /= sum;
  const out = new Float32Array(Math.floor(x.length / factor));
  for (let j = 0; j < out.length; j++) {
    const c = j * factor;
    let acc = 0;
    for (let i = 0; i < taps; i++) {
      const s = c + i - mid;
      if (s >= 0 && s < x.length) acc += x[s] * h[i];
    }
    out[j] = acc;
  }
  return out;
}

export async function buildPitchMap(signal: Float32Array, sampleRate: number, o: PitchMapOptions = {}): Promise<PitchMap> {
  const lo = o.lo ?? 36, hi = o.hi ?? 96, a4 = o.a4 ?? 440;
  const factor = Math.max(1, Math.round(sampleRate / TARGET_SR));
  const x = decimate(signal, factor);
  const sr = sampleRate / factor;
  const hopS = Math.max(1, Math.round((o.hop ?? 0.02) * sr));
  const fft = new FFT(FFT_SIZE);
  const re = new Float64Array(FFT_SIZE), im = new Float64Array(FFT_SIZE);
  const win = new Float64Array(FFT_SIZE).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
  const mag = new Float32Array(FFT_SIZE / 2);
  const binHz = sr / FFT_SIZE;
  const nyq = FFT_SIZE / 2 - 2;
  // bin of harmonic h of each midi
  const bins: number[][] = [];
  for (let m = lo; m <= hi; m++) {
    const f = a4 * Math.pow(2, (m - 69) / 12);
    bins.push([1, 2, 3, 4, 5, 6].map((hh) => Math.round((f * hh) / binHz)));
  }
  const W = [1, 0.8, 0.64, 0.51, 0.41, 0.33];
  const peak = (b: number) => (b < 1 || b > nyq ? 0 : Math.max(mag[b - 1], mag[b], mag[b + 1]));
  const harm: Float32Array[] = [], odd: Float32Array[] = [];
  const frames = Math.max(0, Math.floor((x.length - FFT_SIZE) / hopS) + 1);
  for (let fI = 0; fI < frames; fI++) {
    const s0 = fI * hopS;
    for (let i = 0; i < FFT_SIZE; i++) { re[i] = x[s0 + i] * win[i]; im[i] = 0; }
    fft.transform(re, im);
    for (let b = 0; b < FFT_SIZE / 2; b++) mag[b] = Math.sqrt(Math.sqrt(re[b] * re[b] + im[b] * im[b]));
    const hRow = new Float32Array(hi - lo + 1), oRow = new Float32Array(hi - lo + 1);
    for (let k = 0; k <= hi - lo; k++) {
      const bs = bins[k];
      let hs = 0;
      for (let j = 0; j < 6; j++) hs += W[j] * peak(bs[j]);
      hRow[k] = hs;
      oRow[k] = peak(bs[0]) + 0.8 * peak(bs[2]) + 0.6 * peak(bs[4]);
    }
    harm.push(hRow); odd.push(oRow);
    if (o.yieldEvery && fI % 400 === 399) { o.onProgress?.(fI / frames); await o.yieldEvery(); }
  }
  return { t0: FFT_SIZE / 2 / sr, hop: hopS / sr, lo, hi, harm, odd };
}

function frameRange(map: PitchMap, a: number, b: number): [number, number] {
  const i0 = Math.max(0, Math.round((a - map.t0) / map.hop));
  const i1 = Math.min(map.harm.length - 1, Math.round((b - map.t0) / map.hop));
  return [i0, i1];
}

function mean(rows: Float32Array[], m: number, lo: number, i0: number, i1: number): number {
  const k = m - lo;
  if (k < 0 || i1 < i0 || k >= rows[0]?.length) return 0;
  let s = 0;
  for (let i = i0; i <= i1; i++) s += rows[i][k];
  return s / (i1 - i0 + 1);
}

export interface NoteEvidence {
  /** salience of the note's pitch while it sounds */
  during: number;
  /** salience just before the onset */
  before: number;
  /** strongest salience of any pitch in the same frames */
  max: number;
}

export function evidence(map: PitchMap, midi: number, start: number, end: number): NoteEvidence {
  const [i0, i1] = frameRange(map, start + 0.03, Math.max(start + 0.09, Math.min(end, start + 0.22)));
  const [b0, b1] = frameRange(map, start - 0.16, start - 0.04);
  let max = 0;
  for (let m = map.lo; m <= map.hi; m++) max = Math.max(max, mean(map.harm, m, map.lo, i0, i1));
  return { during: mean(map.harm, midi, map.lo, i0, i1), before: b1 >= b0 ? mean(map.harm, midi, map.lo, b0, b1) : 0, max };
}

/** Is the pitch heard in the recording at this note? (shared by the review and its score) */
export function heard(e: NoteEvidence): boolean {
  return e.during >= 0.3 * e.max || (e.during >= 0.15 * e.max && e.during >= 1.5 * (e.before + 1e-9));
}

export interface ReviewOptions {
  tuning: number[];
  fretCount: number;
  capo: number;
  span: HandSpan | null;
  maxPasses?: number;
  /** highest comfortable fret per string (see comfortFrets) */
  maxFrets?: number[] | null;
}

export type ReviewChange = 'octave' | 'semitone' | 'removed' | 'length';

export interface ReviewPass {
  pitch: number;
  octave: number;
  removed: number;
  length: number;
  agreement: number;
}

export interface ReviewResult {
  tab: TabEvent[];
  /** share of tab notes the recording agrees with, before and after (see agreement) */
  before: number;
  after: number;
  passes: ReviewPass[];
}

function pitchLimits(map: PitchMap, o: ReviewOptions): [number, number] {
  // keep an octave of room above for the octave test
  return [Math.max(map.lo, Math.min(...o.tuning) + o.capo), Math.min(map.hi - 12, Math.max(...o.tuning) + o.fretCount)];
}

/**
 * Share of the tab's notes the recording agrees with: the review would leave them
 * as they are (pitch heard, no octave or semitone neighbour explains it better).
 */
export function agreement(map: PitchMap, tab: TabEvent[], o: ReviewOptions): number {
  if (!tab.length) return 1;
  const [lo, hi] = pitchLimits(map, o);
  let ok = 0;
  for (const n of tab) if (n.confirmed || n.edited || propose(map, n, new Set(), lo, hi) === null) ok++;
  return ok / tab.length;
}

function reposition(n: TabEvent, midi: number, tab: TabEvent[], o: ReviewOptions): { string: number; fret: number } | null {
  const cands = tabPositions(midi, { tuning: o.tuning, fretCount: o.fretCount, capo: o.capo, maxFrets: o.maxFrets });
  if (!cands.length) return null;
  const win = o.span?.shiftSec ?? 0.6, reach = o.span?.maxStretch ?? 4;
  const near = tab.filter((t) => t.id !== n.id && Math.abs(t.start - n.start) <= win && t.fret > o.capo);
  const centre = near.length ? near.reduce((a, t) => a + t.fret, 0) / near.length : n.fret;
  let best = cands[0], bestC = Infinity;
  for (const p of cands) {
    let c = p.fret <= o.capo ? 0.5 : 0.3 * Math.abs(p.fret - centre);
    if (p.fret > o.capo) for (const t of near) c += Math.max(0, Math.abs(p.fret - t.fret) - reach) * 20;
    if (p.string !== n.string) c += 0.5;
    if (c < bestC) { bestC = c; best = p; }
  }
  return { string: best.string, fret: best.fret };
}

const ODD_RATIO = 0.35; // odd harmonics of the lower octave / harmonics of the upper: below this, the upper is the note

/** Salience that starts with the note: mean during the note minus mean just before (≥ 0). Removes sustained band parts. */
function rise(map: PitchMap, rows: Float32Array[], m: number, start: number, end: number): number {
  const [i0, i1] = frameRange(map, start + 0.03, Math.max(start + 0.09, Math.min(end, start + 0.22)));
  const [b0, b1] = frameRange(map, start - 0.16, start - 0.04);
  const during = mean(rows, m, map.lo, i0, i1);
  return Math.max(0, during - (b1 >= b0 ? mean(rows, m, map.lo, b0, b1) : 0));
}

type Proposal = { midi: number; kind: 'octave' | 'semitone' } | 'remove' | null;

/** Bends/vibrato/slides move pitch; reviewing the written midi/length would truncate or double-bend (KI-28). */
export function hasExpressivePitch(n: TabEvent): boolean {
  const art = n.articulation ?? 'picked';
  if (art === 'bend' || art === 'vibrato' || art === 'slide') return true;
  if ((n.bendCents ?? 0) >= 30) return true;
  const c = n.pitchCents;
  if (!c || c.length < 4) return false;
  let max = -Infinity, min = Infinity;
  for (const v of c) { if (v > max) max = v; if (v < min) min = v; }
  return max - min >= 40;
}

function propose(map: PitchMap, n: TabEvent, done: Set<string>, lo: number, hi: number): Proposal {
  const end = n.start + Math.max(n.duration, 0.1);
  const e = evidence(map, n.midi, n.start, end);
  const m = n.midi;
  // Bends still get deleted if they never sound; they must not be retuned (that double-bends playback).
  if (hasExpressivePitch(n)) {
    if (!heard(e) && e.during < 1.3 * (e.before + 1e-9)) return 'remove';
    return null;
  }
  const inRange = (x: number) => x >= lo && x <= hi;
  if (!done.has('octave')) {
    const [i0, i1] = frameRange(map, n.start + 0.03, Math.max(n.start + 0.09, Math.min(end, n.start + 0.22)));
    // octave up: the octave above sounds (and starts here, so it is not a held band note) while the note's own
    // odd harmonics (f, 3f, 5f) are missing
    if (inRange(m + 12)) {
      const up = mean(map.harm, m + 12, map.lo, i0, i1);
      if (up > 0.2 * e.max && mean(map.odd, m, map.lo, i0, i1) < ODD_RATIO * up && rise(map, map.harm, m + 12, n.start, end) > 0.3 * up) return { midi: m + 12, kind: 'octave' };
    }
    const ownOdd = rise(map, map.odd, m, n.start, end);
    // octave down: the lower octave's odd harmonics (its fundamental, its 3rd) sound as strongly as the note's own,
    // and start here (a bass note held or re-struck under the solo does not count)
    if (inRange(m - 12)) {
      const downOdd = mean(map.odd, m - 12, map.lo, i0, i1);
      const downHarm = mean(map.harm, m - 12, map.lo, i0, i1);
      if (downOdd > 0.6 * mean(map.odd, m, map.lo, i0, i1) && downHarm > 1.0 * e.during && downHarm > 0.2 * e.max
        && rise(map, map.odd, m - 12, n.start, end) > Math.max(0.6 * ownOdd, 0.1 * e.max)) return { midi: m - 12, kind: 'octave' };
    }
  }
  // semitone: a neighbour that starts here and is clearly stronger
  if (!done.has('semitone')) {
    const own = rise(map, map.harm, m, n.start, end);
    for (const d of [1, -1]) {
      if (!inRange(m + d)) continue;
      const x = rise(map, map.harm, m + d, n.start, end);
      if (x > 1.6 * own && x > 0.25 * e.max && evidence(map, m + d, n.start, end).during > e.during) return { midi: m + d, kind: 'semitone' };
    }
  }
  if (!heard(e) && e.during < 1.3 * (e.before + 1e-9)) return 'remove';
  return null;
}

/** How long the note's pitch keeps sounding (s), or null when unclear. */
function ringLength(map: PitchMap, n: TabEvent, limit: number): number | null {
  const k = n.midi - map.lo;
  if (k < 0 || k > map.hi - map.lo) return null;
  const [i0, i1] = frameRange(map, n.start, n.start + Math.min(limit, 4));
  let peak = 0;
  for (let i = i0; i <= Math.min(i1, i0 + 10); i++) peak = Math.max(peak, map.harm[i][k]);
  if (peak <= 0) return null;
  let i = i0;
  while (i <= i1 && map.harm[i][k] >= 0.35 * peak) i++;
  return Math.max(0.06, map.t0 + i * map.hop - n.start);
}

export function reviewTab(map: PitchMap, input: TabEvent[], o: ReviewOptions): ReviewResult {
  const [lo, hi] = pitchLimits(map, o);
  let tab = [...input].sort((a, b) => a.start - b.start);
  const before = agreement(map, tab, o);
  const done = new Map<number, Set<string>>(); // kinds of pitch change already made to a note: at most one of each (no oscillation)
  const passes: ReviewPass[] = [];
  for (let pass = 0; pass < (o.maxPasses ?? 4); pass++) {
    const p: ReviewPass = { pitch: 0, octave: 0, removed: 0, length: 0, agreement: 0 };
    const next: TabEvent[] = [];
    const props = tab.map((n) => {
      if (n.confirmed || n.edited) return null;
      const seen = done.get(n.id) ?? new Set<string>();
      done.set(n.id, seen);
      const r = propose(map, n, seen, lo, hi);
      // a note whose technique the user set is one they consider real: correct it, never delete it
      return r === 'remove' && n.articulationEdited ? null : r;
    });
    // a run of the same pitch (repeated picking, tremolo) is changed together or not at all:
    // a single note of the run "moving" is usually another instrument, not the guitar
    const sameRun = (i: number, j: number) => j >= 0 && j < tab.length && tab[j].midi === tab[i].midi && Math.abs(tab[j].start - tab[i].start) < 0.35;
    tab.forEach((n, i) => {
      let r = props[i];
      if (r && r !== 'remove') {
        const change = r.midi;
        for (const j of [i - 1, i + 1]) if (sameRun(i, j)) { const q = props[j]; if (!q || q === 'remove' || q.midi !== change) r = null; }
      }
      if (r === 'remove') { p.removed++; return; }
      if (r) {
        const pos = reposition(n, r.midi, tab, o);
        if (pos) {
          done.get(n.id)!.add(r.kind);
          next.push({ ...n, midi: r.midi, string: pos.string, fret: pos.fret, reviewed: r.kind, refined: true });
          if (r.kind === 'octave') p.octave++; else p.pitch++;
          return;
        }
      }
      next.push(n);
    });
    // lengths: how long each pitch rings in the recording, cut by the next note on the same string
    for (let i = 0; i < next.length; i++) {
      const n = next[i];
      if (n.confirmed || n.edited || hasExpressivePitch(n)) continue;
      let stop = Infinity;
      for (let j = i + 1; j < next.length; j++) if (next[j].string === n.string) { stop = next[j].start - n.start; break; }
      const len = ringLength(map, n, stop);
      if (len !== null) {
        const d = Math.min(len, stop);
        if (Math.abs(d - n.duration) > 0.08) { next[i] = { ...n, duration: d, reviewed: n.reviewed ?? 'length' }; p.length++; }
      }
    }
    tab = next;
    p.agreement = agreement(map, tab, o);
    passes.push(p);
    if (p.pitch + p.octave + p.removed === 0) break; // in harmony: nothing left to change
  }
  return { tab, before, after: passes.length ? passes[passes.length - 1].agreement : before, passes };
}
