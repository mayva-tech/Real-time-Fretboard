/// <reference types="node" />
import { it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { CHORD_CASES, caseMidis } from './chordCorpus';
import { scoreChord } from './chordBenchmark';
import { detectChords } from '../theory/ChordEngine';
import { midiToNoteName } from '../utils/FrequencyUtils';
import { STANDARD } from '../guitar/TuningManager';
import { solveFingering } from '../guitar/ChordFingering';

/**
 * Phase 4 chord benchmark (synthetic): 29 voicings incl. barre, sevenths, sus,
 * extended, inversions, double stops, semitones, octaves and ringing arpeggios.
 * Detector: exact pitch+octave precision/recall in the steady part of the chord.
 * Naming: top chord name from the most frequent detected set.
 * Fingering: the solver's best shape for the TRUE pitch set vs the real shape.
 */
it('chord intelligence benchmark', () => {
  const label = process.env.BENCH_LABEL ?? 'current';
  const rows = ['| case | kind | precision | recall | pc recall | false harmonics / analysis | other false / analysis | detected (most frequent) | name | fingering |', '|---|---|---|---|---|---|---|---|---|---|'];
  let P = 0, R = 0, PC = 0, FH = 0, FO = 0, names = 0, namedCases = 0, fingers = 0, fingerTop3 = 0;
  const byKind = new Map<string, { p: number; r: number; n: number }>();
  for (const c of CHORD_CASES) {
    const s = scoreChord(c);
    const truth = caseMidis(c);
    const name = detectChords(s.modeSet, false, 1)[0]?.symbol ?? '—';
    const nameOk = c.symbol === null ? null : name === c.symbol;
    if (nameOk !== null) { namedCases++; if (nameOk) names++; }
    const sol = solveFingering(truth, { tuning: STANDARD.strings, fretCount: 22, capo: 0 });
    const shapeKey = (sh: (number | null)[]) => sh.map((f) => (f === null ? 'x' : f)).join(' ');
    const truthKey = shapeKey(c.shape);
    const best = sol.fingerings[0] ? shapeKey(sol.fingerings[0].shape) : 'none';
    if (best === truthKey) fingers++;
    if (sol.fingerings.slice(0, 3).some((f) => shapeKey(f.shape) === truthKey)) fingerTop3++;
    P += s.precision; R += s.recall; PC += s.pcRecall; FH += s.falseHarmonics; FO += s.falseOther;
    const k = byKind.get(c.kind) ?? { p: 0, r: 0, n: 0 };
    k.p += s.precision; k.r += s.recall; k.n++;
    byKind.set(c.kind, k);
    rows.push(`| ${c.name} | ${c.kind} | ${s.precision.toFixed(2)} | ${s.recall.toFixed(2)} | ${s.pcRecall.toFixed(2)} | ${s.falseHarmonics.toFixed(2)} | ${s.falseOther.toFixed(2)} | ${s.modeSet.map((m) => midiToNoteName(m)).join(' ')} | ${nameOk === null ? '(n/a) ' + name : (nameOk ? '✓ ' : '✗ ') + name} | ${best === truthKey ? '✓' : '✗ ' + best} |`);
  }
  const N = CHORD_CASES.length;
  const kinds = ['', '| kind | precision | recall |', '|---|---|---|', ...[...byKind].map(([k, v]) => `| ${k} | ${(v.p / v.n).toFixed(2)} | ${(v.r / v.n).toFixed(2)} |`)];
  const summary = [
    `# Chord intelligence benchmark — ${label}`, '',
    `cases ${N}: mean precision ${(P / N).toFixed(3)}, recall ${(R / N).toFixed(3)}, pitch-class recall ${(PC / N).toFixed(3)}, false harmonics ${(FH / N).toFixed(2)} / analysis, other false ${(FO / N).toFixed(2)} / analysis`,
    `chord name correct ${names} / ${namedCases}; fingering exact ${fingers} / ${N}, in top 3 ${fingerTop3} / ${N}`, '',
  ];
  const report = [...summary, ...rows, ...kinds].join('\n');
  mkdirSync('bench-results', { recursive: true });
  writeFileSync(`bench-results/chord-intel-${label}.md`, report);
  console.log(summary.join('\n'));
});
