import { describe, expect, it } from 'vitest';
import { AudioProcessor, type ProcessorConfig } from '../audio/AudioProcessor';
import { synthPluck } from '../audio/ToneGenerator';
import { rangeFor } from '../audio/InstrumentRange';
import { trackerFor } from '../audio/DetectionProfiles';
import { PositionTracker } from '../guitar/PositionTracker';
import { STANDARD } from '../guitar/TuningManager';
import { midiToFreq } from '../utils/FrequencyUtils';

/**
 * Performance budgets (Phase 11, §40). The audio thread delivers one 512-sample hop
 * every 10.7 ms at 48 kHz; analysis must finish well inside that. Thresholds here are
 * deliberately looser than the targets in BENCHMARKS.md so slow CI machines do not
 * flake; the measured numbers are printed.
 */
const SR = 48000, HOP = 512, HOP_MS = (HOP / SR) * 1000;

function signal(seconds: number, poly: boolean): Float32Array {
  const out = new Float32Array(Math.floor(seconds * SR));
  const notes = poly ? [[45, 52, 57, 60, 64], [43, 47, 50, 55, 59]] : [[57], [60], [62], [64], [67], [69]];
  const step = poly ? 1 : 0.25;
  for (let t = 0, k = 0; t < seconds - 0.5; t += step, k++) {
    for (const m of notes[k % notes.length]) {
      const p = synthPluck(midiToFreq(m), SR, step + 0.2, poly ? 0.15 : 0.5, k * 7 + m, 0.4);
      const at = Math.floor(t * SR);
      for (let i = 0; i < p.length && at + i < out.length; i++) out[at + i] += p[i];
    }
  }
  return out;
}

function timeHops(mode: 'mono' | 'poly'): { mean: number; p95: number } {
  const cfg: ProcessorConfig = {
    sampleRate: SR, bufferSize: 2048, algorithm: 'mpm', gateDb: -52, clarityThreshold: 0.85, a4: 440, mode,
    range: rangeFor({ tuning: STANDARD.strings, fretCount: 22, capo: 0, a4: 440 }), tracker: trackerFor('clean', {}),
  };
  const p = new AudioProcessor(cfg);
  const sig = signal(6, mode === 'poly');
  const ts: number[] = [];
  for (let o = 0; o + HOP <= sig.length; o += HOP) {
    const t0 = performance.now();
    p.push(sig.subarray(o, o + HOP), (o + HOP) / SR);
    ts.push(performance.now() - t0);
  }
  const warm = ts.slice(20).sort((a, b) => a - b);
  return { mean: warm.reduce((a, b) => a + b, 0) / warm.length, p95: warm[Math.floor(warm.length * 0.95)] };
}

describe('Phase 11: performance budgets', () => {
  it('monophonic analysis per hop fits the real-time budget', () => {
    const r = timeHops('mono');
    console.log(`[perf] mono hop: mean ${r.mean.toFixed(3)} ms, p95 ${r.p95.toFixed(3)} ms (budget ${HOP_MS.toFixed(1)} ms)`);
    expect(r.mean).toBeLessThan(HOP_MS * 0.5);
    expect(r.p95).toBeLessThan(HOP_MS);
  });

  it('polyphonic analysis per hop fits the real-time budget', () => {
    const r = timeHops('poly');
    console.log(`[perf] poly hop: mean ${r.mean.toFixed(3)} ms, p95 ${r.p95.toFixed(3)} ms (budget ${HOP_MS.toFixed(1)} ms)`);
    expect(r.mean).toBeLessThan(HOP_MS);
  });

  it('position tracking (beam 8) costs well under a millisecond per note', () => {
    const t = new PositionTracker({ width: 8 });
    const ctx = { tuning: STANDARD.strings, fretCount: 22, capo: 0, range: null, style: 'balanced' as const };
    const ms: number[] = [];
    for (let i = 0; i < 2000; i++) {
      const t0 = performance.now();
      t.push(45 + ((i * 7) % 24), ctx, i * 0.15, i % 3 === 0);
      ms.push(performance.now() - t0);
    }
    const s = ms.slice(100).sort((a, b) => a - b);
    const p95 = s[Math.floor(s.length * 0.95)];
    console.log(`[perf] position tracker: median ${s[s.length >> 1].toFixed(3)} ms, p95 ${p95.toFixed(3)} ms per note`);
    expect(p95).toBeLessThan(2);
  });
});
