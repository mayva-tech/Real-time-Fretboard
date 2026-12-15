import { it } from 'vitest';
import { AudioProcessor, type ProcessorConfig } from '../audio/AudioProcessor';
import { PolyphonicDetector } from '../audio/PolyphonicDetector';
import { synthPluck } from '../audio/ToneGenerator';
import { midiToFreq } from '../utils/FrequencyUtils';

/**
 * Reproducible pipeline benchmark on SYNTHETIC plucks (Karplus-Strong-style `synthPluck`).
 * It is a regression yardstick, not a claim about real guitars: real recordings are
 * needed for that (see BENCHMARKS.md). Output is a JSON line per metric.
 */
const SR = 48000;
const HOP = 512;

function stats(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN);
  return { n: s.length, median: q(0.5), p95: q(0.95), max: s.at(-1) ?? NaN };
}

function sequence(midis: number[], noteSec: number, gapSec = 0) {
  const per = Math.round((noteSec + gapSec) * SR);
  const out = new Float32Array(per * midis.length + SR / 2);
  const onsets: number[] = [];
  midis.forEach((m, i) => {
    const p = synthPluck(midiToFreq(m), SR, noteSec, 0.45, 1000 + i);
    out.set(p, i * per);
    onsets.push((i * per) / SR);
  });
  return { sig: out, onsets };
}

function score(midis: number[], onsets: number[], ons: { midi: number; at: number }[], tolSec = 0.12) {
  const used = new Set<number>();
  let tp = 0, octave = 0, pitchErr = 0;
  const lat: number[] = [];
  midis.forEach((m, i) => {
    const j = ons.findIndex((o, k) => !used.has(k) && o.at >= onsets[i] && o.at - onsets[i] <= tolSec);
    if (j < 0) return;
    used.add(j);
    if (ons[j].midi === m) {
      tp++;
      lat.push((ons[j].at - onsets[i]) * 1000);
    } else if (Math.abs(ons[j].midi - m) % 12 === 0) octave++;
    else pitchErr++;
  });
  const fp = ons.length - tp;
  const precision = ons.length ? tp / ons.length : 0;
  const recall = tp / midis.length;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return { notes: midis.length, detected: ons.length, tp, fp, missed: midis.length - tp, octaveErrors: octave, pitchErrors: pitchErr, precision, recall, f1, onsetLatencyMs: stats(lat) };
}

function runSeq(cfg: ProcessorConfig, midis: number[], noteSec: number) {
  const { sig, onsets } = sequence(midis, noteSec);
  const p = new AudioProcessor(cfg);
  const ons: { midi: number; at: number }[] = [];
  const proc: number[] = [];
  for (let o = 0; o + HOP <= sig.length; o += HOP) {
    const t = (o + HOP) / SR;
    const f = p.push(sig.subarray(o, o + HOP), t);
    proc.push(f.procMs);
    for (const e of f.events) if (e.type === 'noteOn') ons.push({ midi: e.midi, at: t });
  }
  return { ...score(midis, onsets, ons), procMsPerHop: stats(proc) };
}

const cfg: ProcessorConfig = { sampleRate: SR, bufferSize: 2048, algorithm: 'mpm', gateDb: -52, clarityThreshold: 0.85, a4: 440, mode: 'mono' };
// every semitone of a 22-fret standard guitar, E2 … D6
const CHROMATIC = Array.from({ length: 64 + 22 - 40 + 1 }, (_, i) => 40 + i);

it('benchmark: monophonic accuracy + per-hop cost (synthetic)', () => {
  for (const noteSec of [0.35, 0.15, 0.1]) {
    const r = runSeq(cfg, CHROMATIC, noteSec);
    console.log(JSON.stringify({ bench: 'mono-chromatic', noteMs: noteSec * 1000, ...r }));
  }
});

it('benchmark: polyphonic analysis cost (synthetic, 8192-sample window)', () => {
  const d = new PolyphonicDetector({ sampleRate: SR });
  const sig = new Float32Array(SR);
  for (const m of [45, 52, 55, 60, 64]) {
    const p = synthPluck(midiToFreq(m), SR, 1, 0.3, m);
    for (let k = 0; k < p.length; k++) sig[k] += p[k];
  }
  const ms: number[] = [];
  for (let o = 0; o + 8192 <= sig.length; o += 1024) {
    const t0 = performance.now();
    d.analyze(sig.subarray(o, o + 8192));
    ms.push(performance.now() - t0);
  }
  console.log(JSON.stringify({ bench: 'poly-analyze', ...stats(ms) }));
});
