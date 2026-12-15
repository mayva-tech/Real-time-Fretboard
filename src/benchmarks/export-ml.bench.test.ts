/// <reference types="node" />
import { it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { SR, PATTERN_NAMES, SUBDIVISIONS, buildPerformance } from './soloBenchmark';

/**
 * Exports benchmark signals (resampled to 22 050 Hz, the rate Basic Pitch expects)
 * with ground truth, for evaluating external models offline. Output: $ML_DIR/*.f32 + truth.json.
 * Not part of `npm run bench` unless ML_DIR is set.
 */
function resample(x: Float32Array, from: number, to: number): Float32Array {
  // 9-tap moving-average anti-alias + linear interpolation (adequate for a relative comparison)
  const lp = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) { let s = 0, n = 0; for (let k = -2; k <= 2; k++) { const j = i + k; if (j >= 0 && j < x.length) { s += x[j]; n++; } } lp[i] = s / n; }
  const out = new Float32Array(Math.floor((x.length * to) / from));
  for (let i = 0; i < out.length; i++) { const p = (i * from) / to; const a = Math.floor(p); const f = p - a; out[i] = lp[a] * (1 - f) + (lp[a + 1] ?? 0) * f; }
  return out;
}

it.skipIf(!process.env.ML_DIR)('export signals for external model evaluation', () => {
  const dir = process.env.ML_DIR!;
  mkdirSync(dir, { recursive: true });
  const index: unknown[] = [];
  for (const pattern of PATTERN_NAMES) for (const bpm of [90, 120, 160]) for (const sub of SUBDIVISIONS) {
    const ioiMs = Math.round(60000 / bpm / sub.perBeat);
    if (ioiMs < 50) continue;
    const { signal, truth } = buildPerformance(pattern, bpm, sub.perBeat, 'clean');
    const name = `${pattern}-${bpm}-${sub.perBeat}`;
    const r = resample(signal, SR, 22050);
    writeFileSync(`${dir}/${name}.f32`, Buffer.from(r.buffer));
    index.push({ name, pattern, bpm, perBeat: sub.perBeat, ioiMs, seconds: signal.length / SR, truth });
  }
  writeFileSync(`${dir}/truth.json`, JSON.stringify(index));
});
