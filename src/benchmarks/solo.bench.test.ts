/// <reference types="node" />
import { it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import type { ProcessorConfig } from '../audio/AudioProcessor';
import { PROFILES, type ProfileId } from '../audio/DetectionProfiles';
import {
  SR, PATTERN_NAMES, SUBDIVISIONS, buildPerformance, runDetector, quantiles, scoreDetections, sumScores, type Condition, type Score,
} from './soloBenchmark';

const TEMPOS = [60, 90, 120, 160, 200];
const CONDITIONS: Condition[] = ['clean', 'noisy', 'distorted'];

const fmt = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '—');

it('fast-solo benchmark', () => {
  const label = process.env.BENCH_LABEL ?? 'current';
  // BENCH_PROFILE=<id> benchmarks a detection profile (the Web Audio high/low-pass filters are not part of this offline run)
  const prof = process.env.BENCH_PROFILE ? PROFILES[process.env.BENCH_PROFILE as Exclude<ProfileId, 'custom'>] : null;
  const fromProfile = prof ? { bufferSize: prof.bufferSize, algorithm: prof.algorithm, gateDb: prof.gateDb, clarityThreshold: prof.clarityThreshold, tracker: prof.tracker } : {};
  const cfg: ProcessorConfig = { sampleRate: SR, bufferSize: 2048, algorithm: 'mpm', gateDb: -52, clarityThreshold: 0.85, a4: 440, mode: (process.env.BENCH_MODE as ProcessorConfig['mode']) ?? 'mono', ...fromProfile, ...(process.env.BENCH_CFG ? JSON.parse(process.env.BENCH_CFG) : {}) };
  const rows: Record<string, unknown>[] = [];
  const byIoi = new Map<string, Score[]>();
  const byPattern = new Map<string, Score[]>();
  const byCond = new Map<string, Score[]>();
  const all: Score[] = [];
  for (const cond of CONDITIONS) for (const pattern of PATTERN_NAMES) for (const bpm of TEMPOS) for (const sub of SUBDIVISIONS) {
    const ioiMs = Math.round(60000 / bpm / sub.perBeat);
    if (ioiMs < 50) continue; // faster than 20 notes/s is outside guitar practice
    const { signal, truth } = buildPerformance(pattern, bpm, sub.perBeat, cond);
    const s = scoreDetections(truth, runDetector(cfg, signal));
    all.push(s);
    const bucket = ioiMs >= 250 ? '≥250 ms' : ioiMs >= 150 ? '150–249 ms' : ioiMs >= 100 ? '100–149 ms' : '50–99 ms';
    for (const [m, k] of [[byIoi, bucket], [byPattern, pattern], [byCond, cond]] as const) m.set(k, [...(m.get(k) ?? []), s]);
    rows.push({ cond, pattern, bpm, sub: sub.name, ioiMs, f1: s.f1, precision: s.precision, recall: s.recall, dup: s.duplicates, oct: s.octaveErrors, pitch: s.pitchErrors });
  }
  const table = (title: string, m: Map<string, Score[]>) => {
    const lines = [`\n${title}`, '| group | notes | precision | recall | F1 | missed | false | dup | octave err | pitch err | onset median / p95 / max ms | jitter sd ms | release median ms |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|'];
    for (const [k, v] of m) {
      const s = sumScores(v);
      const on = quantiles(s.onsetLatencyMs);
      const rel = quantiles(s.releaseLatencyMs);
      lines.push(`| ${k} | ${s.notes} | ${fmt(s.precision, 3)} | ${fmt(s.recall, 3)} | ${fmt(s.f1, 3)} | ${s.missed} | ${s.falsePositives} | ${s.duplicates} | ${s.octaveErrors} | ${s.pitchErrors} | ${fmt(on.median, 0)} / ${fmt(on.p95, 0)} / ${fmt(on.max, 0)} | ${fmt(on.jitterSd, 1)} | ${fmt(rel.median, 0)} |`);
    }
    return lines.join('\n');
  };
  const total = sumScores(all);
  const report = [
    `# Fast-solo benchmark — ${label}`,
    `config: ${JSON.stringify(cfg)}`,
    `overall: notes ${total.notes}, precision ${fmt(total.precision, 3)}, recall ${fmt(total.recall, 3)}, F1 ${fmt(total.f1, 3)}`,
    table('By inter-onset interval', byIoi),
    table('By pattern', byPattern),
    table('By condition', byCond),
  ].join('\n');
  console.log(report);
  mkdirSync('bench-results', { recursive: true });
  writeFileSync(`bench-results/solo-${label}.md`, report + '\n');
  writeFileSync(`bench-results/solo-${label}.json`, JSON.stringify(rows));
});
