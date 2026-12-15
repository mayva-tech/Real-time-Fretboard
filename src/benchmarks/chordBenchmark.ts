import { AudioProcessor } from '../audio/AudioProcessor';
import { rangeFor } from '../audio/InstrumentRange';
import { synthPluck } from '../audio/ToneGenerator';
import { midiToFreq } from '../utils/FrequencyUtils';
import { STANDARD } from '../guitar/TuningManager';
import { caseMidis, type ChordCase } from './chordCorpus';

export const SR = 48000;
const HOP = 512;
const RING = 1.6;

export interface ChordScore {
  /** mean exact-pitch precision / recall over the analyses in the steady window */
  precision: number;
  recall: number;
  /** pitch-class recall (octave errors forgiven) */
  pcRecall: number;
  /** false notes that sit on a harmonic of a true note (octave, 12th, 2 octaves, …) — per analysis */
  falseHarmonics: number;
  /** other false notes per analysis */
  falseOther: number;
  /** the most frequent detected set in the steady window */
  modeSet: number[];
}

export function renderChord(c: ChordCase, tuning = STANDARD.strings, seed = 1): { sig: Float32Array; start: number; lastString: number } {
  const midis = c.shape.flatMap((f, s) => (f === null ? [] : [{ m: tuning[s] + f, s }]));
  const spread = c.spread ?? 0.015;
  const start = 0.1;
  const lastString = start + spread * (midis.length - 1);
  const len = Math.round((lastString + RING + 0.2) * SR);
  const out = new Float32Array(len);
  midis.forEach(({ m, s }, i) => {
    // thicker strings are a little darker and louder in this synthetic stand-in
    const p = synthPluck(midiToFreq(m), SR, RING, 0.3, seed * 100 + s * 7 + m, 0.35 + s * 0.06);
    const s0 = Math.round((start + i * spread) * SR);
    for (let k = 0; k < p.length && s0 + k < len; k++) out[s0 + k] += p[k];
  });
  return { sig: out, start, lastString };
}

const HARMONIC_STEPS = new Set([12, 19, 24, 28, 31, 34, 36]);

export function scoreChord(c: ChordCase, tuning = STANDARD.strings): ChordScore {
  const truth = caseMidis(c, tuning);
  const { sig, lastString } = renderChord(c, tuning);
  const p = new AudioProcessor({ sampleRate: SR, bufferSize: 2048, algorithm: 'mpm', gateDb: -52, clarityThreshold: 0.85, a4: 440, mode: 'poly', range: rangeFor({ tuning, fretCount: 22 }) });
  let n = 0, prec = 0, rec = 0, pcRec = 0, fh = 0, fo = 0;
  const counts = new Map<string, number>();
  let lastKey = '';
  for (let o = 0; o + HOP <= sig.length; o += HOP) {
    const t = (o + HOP) / SR;
    const f = p.push(sig.subarray(o, o + HOP), t);
    if (!f.poly || t < lastString + 0.3 || t > lastString + 1.2) continue;
    const set = f.poly.map((x) => x.midi);
    const key = set.join(',');
    if (key === lastKey && f.polyMs === 0) continue; // count each fresh analysis once
    lastKey = key;
    n++;
    const tp = set.filter((m) => truth.includes(m)).length;
    prec += set.length ? tp / set.length : 0;
    rec += tp / truth.length;
    const truthPc = new Set(truth.map((m) => m % 12));
    const setPc = new Set(set.map((m) => m % 12));
    pcRec += [...truthPc].filter((x) => setPc.has(x)).length / truthPc.size;
    for (const m of set) {
      if (truth.includes(m)) continue;
      if (truth.some((t0) => HARMONIC_STEPS.has(m - t0))) fh++;
      else fo++;
    }
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const modeKey = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  return {
    precision: n ? prec / n : 0, recall: n ? rec / n : 0, pcRecall: n ? pcRec / n : 0,
    falseHarmonics: n ? fh / n : 0, falseOther: n ? fo / n : 0,
    modeSet: modeKey ? modeKey.split(',').map(Number) : [],
  };
}
