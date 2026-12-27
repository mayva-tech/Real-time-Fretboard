import { synthPluck } from '../audio/ToneGenerator';
import { midiToFreq } from '../utils/FrequencyUtils';
import { applyCondition, SR, type Condition } from './soloBenchmark';

/**
 * Synthetic riffs mixing palm-muted and open (ringing) picked notes, for the palm-mute
 * detector. A palm mute is modelled as what the palm does to the string: a dark pluck
 * (highs damped at once) that dies within ~0.1 s; open notes ring until the next note on
 * their string. Picking strength varies. Synthetic only: real palm mutes vary in pressure.
 */
export interface PmTruth { midi: number; onset: number; muted: boolean; accent: boolean }

const STD = [40, 45, 50, 55, 59, 64];

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

/** [string, fret, muted] riffs: chugs with open accents, and a lead line with a few mutes. */
const RIFFS: [number, number, boolean][][] = [
  [[0, 0, true], [0, 0, true], [0, 0, true], [0, 3, false], [0, 0, true], [0, 0, true], [0, 5, false], [0, 0, true], [0, 0, true], [0, 0, true], [1, 2, false], [0, 0, true], [0, 0, true], [0, 3, false], [0, 2, false], [0, 0, true]],
  [[1, 0, true], [1, 0, true], [1, 3, true], [1, 0, true], [1, 5, false], [1, 0, true], [1, 0, true], [1, 7, false], [1, 0, true], [1, 3, true], [1, 0, true], [2, 2, false], [1, 0, true], [1, 0, true], [1, 5, true], [1, 3, false]],
  [[3, 7, false], [3, 9, false], [4, 7, true], [4, 8, true], [4, 10, false], [3, 9, false], [3, 7, true], [2, 9, true], [2, 7, false], [3, 7, false], [3, 9, true], [4, 8, true], [4, 10, false], [5, 8, false], [4, 10, true], [4, 8, false]],
];

export function buildPalmMuteRiff(riff: number, condition: Condition, seed = 1, bpm = 110): { signal: Float32Array; truth: PmTruth[] } {
  const steps = RIFFS[riff % RIFFS.length];
  const r = rng(seed * 104729 + riff);
  const ioi = 60 / bpm / 2;
  const lead = 0.1;
  const out = new Float32Array(Math.ceil((lead + ioi * steps.length + 0.8) * SR));
  const truth: PmTruth[] = [];
  const voices: { start: number; buf: Float32Array }[] = [];
  const log: { start: number; buf: Float32Array }[] = [];
  steps.forEach(([string, fret, muted], i) => {
    const midi = STD[string] + fret;
    const start = Math.round((lead + i * ioi) * SR);
    const prev = voices[string];
    if (prev) {
      const cut = start - prev.start, d = Math.round(0.008 * SR);
      if (cut >= 0 && cut < prev.buf.length) {
        for (let k = 0; k < d && cut + k < prev.buf.length; k++) prev.buf[cut + k] *= 1 - k / d;
        prev.buf.fill(0, Math.min(prev.buf.length, cut + d));
      }
    }
    const accent = r() < 0.25;
    const amp = (0.22 + r() * 0.15) * (accent ? 1.7 : 1);
    const dur = muted ? 0.4 : Math.max(ioi * 3, 0.6);
    const buf = synthPluck(midiToFreq(midi), SR, dur, amp, 300 + i + seed * 17, muted ? 0.12 : 0.5);
    if (muted) {
      // palm on the strings: highs gone (one-pole low-pass ~900 Hz) and fast decay (τ 60–90 ms)
      const a = Math.exp((-2 * Math.PI * 900) / SR), tau = (0.06 + r() * 0.03) * SR;
      let lp = 0;
      for (let k = 0; k < buf.length; k++) { lp = (1 - a) * buf[k] + a * lp; buf[k] = lp * 1.6 * Math.exp(-k / tau); }
    }
    voices[string] = { start, buf };
    log.push(voices[string]);
    truth.push({ midi, onset: start / SR, muted, accent });
  });
  for (const v of log) for (let k = 0; k < v.buf.length && v.start + k < out.length; k++) out[v.start + k] += v.buf[k];
  applyCondition(out, condition, r);
  return { signal: out, truth };
}

export const PM_RIFFS = RIFFS.length;
