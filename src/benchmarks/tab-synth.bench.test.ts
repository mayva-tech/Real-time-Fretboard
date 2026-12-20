/// <reference types="node" />
import { it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { renderTab } from '../analysis/TabSynth';
import { encodeWav16 } from './dataset';
import { synthCorpus } from './tabSynthCorpus';

const SR = 48000; // what analysisStore.renderTabAudio uses

const SCENARIOS = [
  { name: '300 notes, all with 60-point contours (KI-10 budget case)', notes: 300, seconds: 120, share: 1, points: 60 },
  { name: '1000 notes / 4 min, 70 % with 40-point contours', notes: 1000, seconds: 240, share: 0.7, points: 40 },
  { name: '1000 notes / 4 min, no contours', notes: 1000, seconds: 240, share: 0, points: 0 },
];

it('tab synth timing (renderTab + WAV encode, main-thread cost of one re-render)', () => {
  const label = process.env.BENCH_LABEL ?? 'current';
  const lines = [`# Tab synth benchmark — ${label}`, `node ${process.version}, ${SR} Hz, median of 3 runs`, '', '| scenario | renderTab ms | WAV encode ms | total ms |', '|---|---|---|---|'];
  for (const sc of SCENARIOS) {
    const tab = synthCorpus(sc.notes, sc.seconds, sc.share, sc.points);
    const r: number[] = [], w: number[] = [];
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      const pcm = renderTab(tab, { sampleRate: SR, duration: sc.seconds + 2 });
      const t1 = performance.now();
      encodeWav16(pcm, SR);
      r.push(t1 - t0); w.push(performance.now() - t1);
    }
    const med = (x: number[]) => [...x].sort((a, b) => a - b)[1];
    lines.push(`| ${sc.name} | ${med(r).toFixed(0)} | ${med(w).toFixed(0)} | ${(med(r) + med(w)).toFixed(0)} |`);
  }
  const report = lines.join('\n');
  console.log(report);
  mkdirSync('bench-results', { recursive: true });
  writeFileSync(`bench-results/tab-synth-${label}.md`, report + '\n');
});
