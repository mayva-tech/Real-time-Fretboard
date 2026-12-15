/// <reference types="node" />
import { it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { HAND_WRITTEN, generatedPhrases } from './positionCorpus';
import { scorePhrase, sumPosition } from './positionBenchmark';
import { SCENARIOS, simulatedEvidence } from './visionSim';

const pct = (a: number, b: number) => `${((100 * a) / b).toFixed(1)}%`;

/**
 * Phase 9 fusion benchmark on SIMULATED camera observations (see visionSim.ts).
 * Measures the fusion logic, not real camera accuracy.
 */
it('vision fusion benchmark (simulated camera)', () => {
  const sets = [['hand-written', HAND_WRITTEN], ['generated', generatedPhrases(60)]] as const;
  const weights = [0.5, 1];
  const lines = ['# Vision fusion benchmark (SIMULATED camera observations)', '', '| set | camera | weight | hand hint | notes | online (live) | refined (tab) |', '|---|---|---|---|---|---|---|'];
  for (const [setName, phrases] of sets) {
    const base = sumPosition(phrases.map((p) => scorePhrase(p, { width: 8 })));
    lines.push(`| ${setName} | none (audio only) | – | – | ${base.notes} | ${pct(base.online, base.notes)} | ${pct(base.refined, base.notes)} |`);
    for (const sc of SCENARIOS) for (const w of weights) for (const hand of [false, true]) {
      const s = sumPosition(phrases.map((p, k) => scorePhrase(p, { width: 8 }, { evidence: simulatedEvidence(p, sc, { weight: w }, 17 + k, hand) })));
      lines.push(`| ${setName} | ${sc.name} | ${w} | ${hand ? 'yes' : 'no'} | ${s.notes} | ${pct(s.online, s.notes)} | ${pct(s.refined, s.notes)} |`);
    }
  }
  const report = lines.join('\n');
  mkdirSync('bench-results', { recursive: true });
  writeFileSync(`bench-results/vision-${process.env.BENCH_LABEL ?? 'current'}.md`, report);
  console.log(report);
});
