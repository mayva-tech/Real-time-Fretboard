/// <reference types="node" />
import { it } from 'vitest';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import type { ProcessorConfig } from '../audio/AudioProcessor';
import { SR, buildPerformance, runDetector, quantiles, scoreDetections, sumScores, type Pattern, type Score, type TruthNote } from './soloBenchmark';

/**
 * Scores an external model's notes (ML_RESULTS = JSON from an offline run over the
 * export-ml.bench signals) against the same ground truth, next to the V2 mono tracker
 * on the identical cases. Skipped unless ML_RESULTS and ML_DIR are set.
 *
 * Note: an offline model reports note *timestamps* (it sees the future), the tracker reports
 * the time a note was *produced* — so onset "latency" is not comparable; only P/R/F1 are.
 */
it.skipIf(!process.env.ML_RESULTS || !process.env.ML_DIR)('score external model vs mono tracker', () => {
  type Case = { name: string; pattern: Pattern; bpm: number; perBeat: number; truth: TruthNote[] };
  const truthIdx = JSON.parse(readFileSync(`${process.env.ML_DIR}/truth.json`, 'utf8')) as Case[];
  const ml = JSON.parse(readFileSync(process.env.ML_RESULTS!, 'utf8')) as {
    initMs: number; audioSec: number; procMs: number; backend: string;
    results: { name: string; notes: { midi: number; on: number; off: number }[] }[];
  };
  const cfg: ProcessorConfig = { sampleRate: SR, bufferSize: 2048, algorithm: 'mpm', gateDb: -52, clarityThreshold: 0.85, a4: 440, mode: 'mono' };
  const mlScores: Score[] = [], monoScores: Score[] = [];
  const rows: string[] = [];
  for (const r of ml.results) {
    const c = truthIdx.find((x) => x.name === r.name)!;
    const s1 = scoreDetections(c.truth, r.notes);
    const { signal, truth } = buildPerformance(c.pattern, c.bpm, c.perBeat, 'clean');
    const s2 = scoreDetections(truth, runDetector(cfg, signal));
    mlScores.push(s1); monoScores.push(s2);
    rows.push(`| ${r.name} | ${s1.f1.toFixed(3)} | ${s2.f1.toFixed(3)} |`);
  }
  const a = sumScores(mlScores), b = sumScores(monoScores);
  const line = (n: string, s: Score) =>
    `| ${n} | ${s.notes} | ${s.precision.toFixed(3)} | ${s.recall.toFixed(3)} | ${s.f1.toFixed(3)} | ${s.duplicates} | ${s.octaveErrors} | ${s.pitchErrors} | ${quantiles(s.onsetLatencyMs).median.toFixed(0)} |`;
  const report = [
    `# External model vs V2 mono tracker (${ml.results.length} clean cases)`,
    `model backend: ${ml.backend}, init ${ml.initMs.toFixed(0)} ms, real-time factor ${(ml.procMs / 1000 / ml.audioSec).toFixed(2)} (offline, whole-file)`,
    '| detector | notes | precision | recall | F1 | dup | octave err | pitch err | onset median ms* |',
    '|---|---|---|---|---|---|---|---|---|',
    line('external model', a),
    line('V2 mono tracker', b),
    '\n*model onsets are timestamps from a non-causal offline pass; tracker onsets are production times.',
    '\n| case | model F1 | mono F1 |', '|---|---|---|', ...rows,
  ].join('\n');
  mkdirSync('bench-results', { recursive: true });
  writeFileSync('bench-results/ml-score.md', report);
  console.log(report);
});
