/// <reference types="node" />
import { it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { HAND_WRITTEN, generatedPhrases } from './positionCorpus';
import { scorePhrase, sumPosition, type Engine } from './positionBenchmark';
import { LEGACY_WEIGHTS } from '../guitar/PositionTracker';

const pct = (a: number, b: number) => `${((100 * a) / b).toFixed(1)}%`;

it('position benchmark (string/fret accuracy)', () => {
  const engines: [string, Engine][] = [['greedy (V1)', 'greedy'], ['beam 8, V1 weights', { width: 8, weights: LEGACY_WEIGHTS }], ['beam 1', { width: 1 }], ['beam 4', { width: 4 }], ['beam 8', { width: 8 }], ['beam 16', { width: 16 }]];
  const sets = [['hand-written', HAND_WRITTEN], ['generated', generatedPhrases(60)]] as const;
  const lines = ['# Position benchmark', '', '| set | hints | engine | notes | online (live display) | refined (tab) | unplayable jumps shown | tab rewrites |', '|---|---|---|---|---|---|---|---|'];
  const hints = [['none', {}], ['first note corrected', { correctFirst: true }], ['region locked', { region: true }]] as const;
  const perPhrase: string[] = ['', '| hand-written phrase | greedy online | beam 8 online | beam 8 refined |', '|---|---|---|---|'];
  for (const [setName, phrases] of sets) {
    for (const [hint, opts] of hints) for (const [name, eng] of engines) {
      const s = sumPosition(phrases.map((p) => scorePhrase(p, eng, opts)));
      lines.push(`| ${setName} | ${hint} | ${name} | ${s.notes} | ${pct(s.online, s.notes)} | ${pct(s.refined, s.notes)} | ${s.jumps} | ${s.rewrites} |`);
    }
  }
  for (const p of HAND_WRITTEN) {
    const g = scorePhrase(p, 'greedy'), b = scorePhrase(p, { width: 8 });
    perPhrase.push(`| ${p.name} | ${pct(g.online, g.notes)} | ${pct(b.online, b.notes)} | ${pct(b.refined, b.notes)} |`);
  }
  const report = [...lines, ...perPhrase].join('\n');
  mkdirSync('bench-results', { recursive: true });
  writeFileSync(`bench-results/position-${process.env.BENCH_LABEL ?? 'current'}.md`, report);
  console.log(report);
});
