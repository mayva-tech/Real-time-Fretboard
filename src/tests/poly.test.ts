import { describe, expect, it } from 'vitest';
import { PolyphonicDetector } from '../audio/PolyphonicDetector';
import { AudioProcessor, polyAnalysisWindow, polyHopEvery } from '../audio/AudioProcessor';
import { synthPluck } from '../audio/ToneGenerator';
import { midiToFreq, midiToNoteName } from '../utils/FrequencyUtils';
import { detectChords } from '../theory/ChordEngine';

const SR = 48000;
function chord(midis: number[]): Float32Array {
  const out = new Float32Array(SR);
  midis.forEach((m, i) => {
    const p = synthPluck(midiToFreq(m), SR, 1, 0.35, 100 + m + i);
    for (let k = 0; k < p.length; k++) out[k] += p[k];
  });
  return out;
}
function analyse(midis: number[]) {
  const d = new PolyphonicDetector({ sampleRate: SR });
  const sig = chord(midis);
  let res: number[] = [];
  for (let o = 4800; o <= 4800 + 2048 * 3; o += 2048) res = d.detect(sig.subarray(o, o + 8192)).map((n) => n.midi);
  return res;
}

describe('EXPERIMENTAL polyphonic detection on synthetic chords', () => {
  const cases: [string, number[], number][] = [
    ['E5 power chord (E2 B2)', [40, 47], 2],
    ['A5 power chord (A2 E3 A3)', [45, 52, 57], 2],
    ['C major triad (C3 E3 G3)', [48, 52, 55], 3],
    ['G major (G2 B2 D3 G3 B3 G4)', [43, 47, 50, 55, 59, 67], 3],
    ['Am7 (A2 E3 G3 C4 E4)', [45, 52, 55, 60, 64], 3],
  ];
  it.each(cases)('%s', (_, notes, minPcsFound) => {
    const found = analyse(notes);
    const pcsTrue = new Set(notes.map((m) => m % 12));
    const pcsFound = new Set(found.map((m) => m % 12));
    const hits = [...pcsFound].filter((p) => pcsTrue.has(p)).length;
    const falsePcs = [...pcsFound].filter((p) => !pcsTrue.has(p)).length;
    console.log(`${_}: found ${found.map((m) => midiToNoteName(m)).join(' ')}`);
    expect(hits).toBeGreaterThanOrEqual(minPcsFound);
    expect(falsePcs).toBeLessThanOrEqual(1);
  });

  it('single note → one note', () => {
    const found = analyse([57]);
    expect(found).toContain(57);
    expect(found.length).toBeLessThanOrEqual(2);
  });

  it('feeds chord recognition: C3 E3 G3 → C', () => {
    const found = analyse([48, 52, 55]);
    expect(detectChords(found)[0]?.symbol).toBe('C');
  });
});

describe('KI-23 poly window follows sample rate', () => {
  it('keeps ~170 ms at 44.1/48/96 kHz, finds E2+G#2, and holds analyses/s within 10%', () => {
    const hop = 512;
    const rates = [44100, 48000, 96000];
    const perSec: number[] = [];
    for (const sr of rates) {
      const win = polyAnalysisWindow(sr);
      expect(win / sr).toBeGreaterThanOrEqual(0.17);
      expect(win / sr).toBeLessThan(0.35);
      const every = polyHopEvery(sr, hop);
      perSec.push(sr / (every * hop));
      const e2 = synthPluck(midiToFreq(40), sr, 1.0, 0.45, 40);
      const gs2 = synthPluck(midiToFreq(44), sr, 1.0, 0.45, 44);
      const sig = new Float32Array(Math.min(e2.length, gs2.length));
      for (let i = 0; i < sig.length; i++) sig[i] = e2[i] + gs2[i];
      const p = new AudioProcessor({
        sampleRate: sr, bufferSize: 2048, algorithm: 'mpm', gateDb: -52, clarityThreshold: 0.85, a4: 440, mode: 'poly',
      });
      const pcs = new Set<number>();
      for (let o = 0; o + hop <= sig.length; o += hop) {
        const f = p.push(sig.subarray(o, o + hop), (o + hop) / sr);
        for (const n of f.poly ?? []) pcs.add(n.midi % 12);
      }
      expect(pcs.has(40 % 12), `E2 missing at ${sr}`).toBe(true);
      expect(pcs.has(44 % 12), `G#2 missing at ${sr}`).toBe(true);
    }
    const mean = perSec.reduce((a, b) => a + b, 0) / perSec.length;
    for (const a of perSec) expect(Math.abs(a - mean) / mean).toBeLessThanOrEqual(0.10);
  });
});
