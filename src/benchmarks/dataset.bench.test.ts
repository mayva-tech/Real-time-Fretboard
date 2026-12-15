/// <reference types="node" />
import { it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { encodeWav16, evaluateEntry, parseWav, syntheticSample, validateManifest, type DatasetManifest } from './dataset';
import { sumScores } from './soloBenchmark';

/**
 * Dataset runner (Phase 11, §39).
 *   DATASET=path/to/folder npm run bench -- dataset
 * Without DATASET it writes and evaluates the generated sample in bench-results/sample-dataset/.
 */
it('dataset benchmark', async () => {
  let dir = process.env.DATASET ? resolve(process.env.DATASET) : '';
  if (!dir) {
    dir = resolve('bench-results/sample-dataset');
    mkdirSync(dir, { recursive: true });
    const { manifest, audio } = syntheticSample();
    for (const [name, sig] of audio) writeFileSync(join(dir, name), encodeWav16(sig, 48000));
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1));
  }
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as DatasetManifest;
  const errs = validateManifest(manifest);
  if (errs.length) throw new Error(`Invalid manifest:\n${errs.join('\n')}`);
  const lines = [`# Dataset benchmark: ${manifest.name}`, '', manifest.description ?? '', '',
    '| recording | capture | licence | notes | F1 | precision | recall | octave errors | median onset latency | string correct | speed |', '|---|---|---|---|---|---|---|---|---|---|---|'];
  const all = [];
  let sl = 0, sc = 0;
  for (const e of manifest.entries) {
    const path = join(dir, e.audio);
    if (!existsSync(path)) { lines.push(`| ${e.id} | missing audio file | | | | | | | | | |`); continue; }
    const buf = readFileSync(path);
    const pcm = parseWav(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    const r = await evaluateEntry(e, pcm);
    all.push(r.score);
    sl += r.stringLabelled; sc += r.stringCorrect;
    const lat = [...r.score.onsetLatencyMs].sort((a, b) => a - b);
    lines.push(`| ${e.id} | ${r.capture} | ${e.license} | ${r.score.notes} | ${r.score.f1.toFixed(3)} | ${r.score.precision.toFixed(3)} | ${r.score.recall.toFixed(3)} | ${r.score.octaveErrors} | ${lat.length ? lat[Math.floor(lat.length / 2)].toFixed(0) + ' ms' : '—'} | ${r.stringLabelled ? `${r.stringCorrect}/${r.stringLabelled}` : '—'} | ${r.speed.toFixed(0)}× real time |`);
  }
  const t = sumScores(all);
  lines.push('', `**Total:** ${t.notes} notes, F1 ${t.f1.toFixed(3)} (precision ${t.precision.toFixed(3)}, recall ${t.recall.toFixed(3)}), string correct ${sl ? `${sc}/${sl} (${((100 * sc) / sl).toFixed(1)}%)` : 'not labelled'}.`);
  const report = lines.join('\n');
  mkdirSync('bench-results', { recursive: true });
  writeFileSync(`bench-results/dataset-${manifest.name}.md`, report);
  console.log(report);
}, 600_000);
