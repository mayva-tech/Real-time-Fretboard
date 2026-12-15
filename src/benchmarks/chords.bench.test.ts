/// <reference types="node" />
import { it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { AudioProcessor, type DetectionMode } from '../audio/AudioProcessor';
import { synthPluck } from '../audio/ToneGenerator';
import { midiToFreq } from '../utils/FrequencyUtils';
import { rangeFor } from '../audio/InstrumentRange';

const RANGE = rangeFor({ tuning: [38, 45, 50, 55, 59, 64], fretCount: 22 }); // Drop D covers every case

/**
 * Chord benchmark (synthetic, Phase 2 §12): polyphonic vs hybrid Auto, with the mono
 * tracker for reference. Each case strums a chord (15 ms between strings), lets it ring
 * 1.2 s, then plays four single notes. Measured on the chord: exact-pitch precision and
 * recall of the note set 300 ms after the strum, time until the set first contains every
 * chord note, and flicker (set changes during the ring). On the melody: notes found.
 */
const SR = 48000;
const HOP = 512;
const CHORDS: [string, number[]][] = [
  ['E5 power (E2 B2 E3)', [40, 47, 52]],
  ['A5 power (A2 E3 A3)', [45, 52, 57]],
  ['C major (C3 E3 G3 C4 E4)', [48, 52, 55, 60, 64]],
  ['G major (G2 B2 D3 G3 B3 G4)', [43, 47, 50, 55, 59, 67]],
  ['Am7 (A2 E3 G3 C4 E4)', [45, 52, 55, 60, 64]],
  ['D major (D3 A3 D4 F#4)', [50, 57, 62, 66]],
  ['Double stop (G4 B4)', [67, 71]],
  ['Drop D power (D2 A2 D3)', [38, 45, 50]],
];
const MELODY = [57, 60, 62, 64];

function build(chord: number[]) {
  const len = Math.round((0.1 + 1.2 + MELODY.length * 0.3 + 0.5) * SR);
  const out = new Float32Array(len);
  const start = Math.round(0.1 * SR);
  chord.forEach((m, i) => {
    const p = synthPluck(midiToFreq(m), SR, 1.2, 0.3, 50 + m + i);
    const s0 = start + Math.round(i * 0.015 * SR);
    for (let k = 0; k < p.length && s0 + k < len; k++) out[s0 + k] += p[k];
  });
  const mStart = start + Math.round(1.2 * SR);
  MELODY.forEach((m, i) => {
    const p = synthPluck(midiToFreq(m), SR, 0.3, 0.45, 900 + i);
    const s0 = mStart + Math.round(i * 0.3 * SR);
    for (let k = 0; k < p.length && s0 + k < len; k++) out[s0 + k] += p[k];
  });
  return { sig: out, chordAt: 0.1, melodyAt: 1.3 };
}

function run(mode: DetectionMode, sig: Float32Array) {
  const p = new AudioProcessor({ sampleRate: SR, bufferSize: 2048, algorithm: 'mpm', gateDb: -52, clarityThreshold: 0.85, a4: 440, mode, range: RANGE });
  const sets: { t: number; notes: number[] }[] = [];
  let mono: number | null = null;
  for (let o = 0; o + HOP <= sig.length; o += HOP) {
    const t = (o + HOP) / SR;
    const f = p.push(sig.subarray(o, o + HOP), t);
    for (const e of f.events) mono = e.type === 'noteOn' ? e.midi : e.midi === mono ? null : mono;
    const notes = mode === 'auto' ? (f.fused ?? []).map((n) => n.midi) : mode === 'poly' ? (f.poly ?? []).map((n) => n.midi) : mono !== null ? [mono] : [];
    sets.push({ t, notes });
  }
  return sets;
}

it('chord benchmark', () => {
  const lines = ['| chord | mode | precision @300 ms | recall @300 ms | time to full set (ms) | set changes while ringing | melody notes found (of 4) |', '|---|---|---|---|---|---|---|'];
  const tot: Record<string, { p: number; r: number; flick: number; mel: number; n: number }> = {};
  for (const [name, chord] of CHORDS) {
    const { sig, chordAt, melodyAt } = build(chord);
    for (const mode of ['mono', 'poly', 'auto'] as DetectionMode[]) {
      const sets = run(mode, sig);
      const snap = sets.find((s) => s.t >= chordAt + 0.3)!.notes;
      const tp = snap.filter((m) => chord.includes(m)).length;
      const precision = snap.length ? tp / snap.length : 0;
      const recall = tp / chord.length;
      const full = sets.find((s) => s.t >= chordAt && chord.every((m) => s.notes.includes(m)));
      let changes = 0;
      const ring = sets.filter((s) => s.t >= chordAt + 0.3 && s.t < melodyAt);
      for (let i = 1; i < ring.length; i++) if (ring[i].notes.join() !== ring[i - 1].notes.join()) changes++;
      const mel = MELODY.filter((m, i) => sets.some((s) => s.t >= melodyAt + i * 0.3 && s.t < melodyAt + i * 0.3 + 0.25 && s.notes.includes(m))).length;
      lines.push(`| ${name} | ${mode} | ${precision.toFixed(2)} | ${recall.toFixed(2)} | ${full ? Math.round((full.t - chordAt) * 1000) : 'never'} | ${changes} | ${mel} |`);
      const t = (tot[mode] ??= { p: 0, r: 0, flick: 0, mel: 0, n: 0 });
      t.p += precision; t.r += recall; t.flick += changes; t.mel += mel; t.n++;
    }
  }
  lines.push('', '| mode | mean precision | mean recall | total set changes | melody notes found |', '|---|---|---|---|---|');
  for (const [m, t] of Object.entries(tot)) lines.push(`| ${m} | ${(t.p / t.n).toFixed(2)} | ${(t.r / t.n).toFixed(2)} | ${t.flick} | ${t.mel} / ${t.n * 4} |`);
  const report = `# Chord benchmark (synthetic)\n\n${lines.join('\n')}\n`;
  console.log(report);
  mkdirSync('bench-results', { recursive: true });
  writeFileSync('bench-results/chords.md', report);
});
