import { buildPerformance, SR, type Condition, type Pattern, type TruthNote } from './soloBenchmark';
import { synthPluck } from '../audio/ToneGenerator';
import { midiToFreq } from '../utils/FrequencyUtils';

/**
 * Full-mix benchmark (synthetic): a lead guitar part in phrases with rests, over a
 * band that keeps playing — bass, electric-piano chords, a voice-like melody
 * (sawtooth through vowel formants, with vibrato) and drums — mixed in stereo with
 * the guitar panned to one side. Truth = the guitar notes only. Used to measure
 * how much of the other instruments ends up in the transcription.
 */

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

export interface MixOptions {
  /** guitar level relative to the band (1 = the guitar clearly on top, as in a solo) */
  guitarLevel?: number;
  /** guitar pan, -1 left … 1 right */
  pan?: number;
  condition?: Condition;
  /** band parts to include */
  parts?: ('bass' | 'keys' | 'voice' | 'drums')[];
  seed?: number;
}

export interface Mix {
  left: Float32Array;
  right: Float32Array;
  truth: TruthNote[];
}

const ADD = (dst: Float32Array, src: Float32Array, at: number, g = 1) => {
  for (let k = 0; k < src.length && at + k < dst.length; k++) if (at + k >= 0) dst[at + k] += src[k] * g;
};

export function buildMix(patterns: Pattern[] = ['pentatonic', 'legato', 'string-skip'], o: MixOptions = {}): Mix {
  const seed = o.seed ?? 1, r = rng(seed * 7 + 3);
  const gl = o.guitarLevel ?? 1, pan = o.pan ?? -0.6;
  const parts = new Set(o.parts ?? ['bass', 'keys', 'voice', 'drums']);
  // guitar phrases separated by 2.5 s rests (the band carries on)
  const truth: TruthNote[] = [];
  const phrases: { sig: Float32Array; at: number }[] = [];
  let t = 1;
  for (const [i, p] of patterns.entries()) {
    const { signal, truth: tr } = buildPerformance(p, 96, 2, o.condition ?? 'distorted', seed + i);
    phrases.push({ sig: signal, at: t });
    for (const n of tr) truth.push({ ...n, onset: n.onset + t, end: n.end + t });
    t += signal.length / SR + 2.5;
  }
  const total = Math.ceil((t + 0.5) * SR);
  const gtr = new Float32Array(total);
  for (const ph of phrases) ADD(gtr, ph.sig, Math.round(ph.at * SR));
  const bass = new Float32Array(total), keys = new Float32Array(total), voice = new Float32Array(total), drums = new Float32Array(total);
  const beat = 60 / 96;
  const roots = [45, 45, 48, 43]; // Am Am C G, one bar each
  for (let b = 0, tt = 0.2; tt < t; b++, tt += beat) {
    const root = roots[Math.floor(b / 4) % roots.length];
    const at = Math.round(tt * SR);
    if (parts.has('bass')) ADD(bass, synthPluck(midiToFreq(root - 12), SR, beat * 0.9, 0.5, 900 + b, 0.25), at);
    if (parts.has('drums')) {
      // kick on 1 and 3 (falling sine), snare on 2 and 4 (noise + body), hi-hat eighths
      const kick = b % 2 === 0, len = Math.round(0.15 * SR);
      for (let k = 0; k < len && at + k < total; k++) {
        const e = Math.exp(-k / (0.04 * SR));
        drums[at + k] += kick ? 0.6 * e * Math.sin(2 * Math.PI * (55 + 90 * Math.exp(-k / (0.01 * SR))) * k / SR)
          : 0.3 * e * ((r() * 2 - 1) + 0.5 * Math.sin(2 * Math.PI * 190 * k / SR));
      }
      for (const h of [0, 0.5]) {
        const hs = Math.round((tt + h * beat) * SR);
        let lp = 0;
        for (let k = 0; k < 0.04 * SR && hs + k < total; k++) { const n = r() * 2 - 1; lp = n - lp * 0.2; drums[hs + k] += 0.08 * Math.exp(-k / (0.01 * SR)) * (n - lp); }
      }
    }
    if (parts.has('keys') && b % 4 === 0) {
      // electric-piano chord stab: root triad in the guitar's register, bell-like decay
      for (const iv of [12, 16 - (root === 45 ? 1 : 0), 19]) {
        const f = midiToFreq(root + iv), len = Math.round(beat * 3.5 * SR);
        for (let k = 0; k < len && at + k < total; k++) {
          const e = Math.exp(-k / (0.9 * SR)) * Math.min(1, k / 100);
          keys[at + k] += 0.06 * e * (Math.sin(2 * Math.PI * f * k / SR) + 0.3 * Math.sin(4 * Math.PI * f * k / SR) + 0.1 * Math.sin(2 * Math.PI * 7 * f * k / SR) * Math.exp(-k / (0.05 * SR)));
        }
      }
    }
  }
  if (parts.has('voice')) {
    // a voice-like melody: sawtooth, vowel formants (two resonators), 5.5 Hz vibrato, held notes in the guitar range
    const mel = [64, 62, 60, 62, 64, 67, 64, 62];
    let ph = 0;
    const res = [[700, 0.0], [1200, 0.0]].map(([f]) => ({ f, y1: 0, y2: 0 }));
    for (let i = 0, tt = 0.3; tt < t - 1; i++, tt += beat * 2) {
      const f0 = midiToFreq(mel[i % mel.length]), at = Math.round(tt * SR), len = Math.round(beat * 1.7 * SR);
      for (let k = 0; k < len && at + k < total; k++) {
        const f = f0 * Math.pow(2, (25 * Math.sin(2 * Math.PI * 5.5 * k / SR) * Math.min(1, k / (0.3 * SR))) / 1200);
        ph = (ph + f / SR) % 1;
        const saw = 2 * ph - 1;
        let y = 0;
        for (const rz of res) {
          const w = 2 * Math.PI * rz.f / SR, rr = 0.97;
          const v = saw * (1 - rr) + 2 * rr * Math.cos(w) * rz.y1 - rr * rr * rz.y2;
          rz.y2 = rz.y1; rz.y1 = v; y += v;
        }
        voice[at + k] += 0.035 * y * Math.min(1, k / (0.05 * SR), (len - k) / (0.08 * SR));
      }
    }
  }
  // stereo: guitar panned, keys opposite side, bass/voice/drums centre
  const left = new Float32Array(total), right = new Float32Array(total);
  const gL = Math.sqrt((1 - pan) / 2), gR = Math.sqrt((1 + pan) / 2);
  for (let i = 0; i < total; i++) {
    const c = bass[i] + voice[i] + drums[i];
    left[i] = gtr[i] * gl * gL + keys[i] * 0.5 + c * 0.7;
    right[i] = gtr[i] * gl * gR + keys[i] * 0.9 + c * 0.7;
  }
  return { left, right, truth };
}
