import { describe, expect, it } from 'vitest';
import { PitchDetector } from '../audio/PitchDetector';
import { synthPluck } from '../audio/ToneGenerator';
import { analyzeFrequency } from '../utils/FrequencyUtils';
import { guitarTone, mix, noise, sine } from './signals';

const SR = 48000;
const REF: [string, number][] = [
  ['E2', 82.41], ['A2', 110.0], ['D3', 146.83], ['G3', 196.0], ['B3', 246.94],
  ['E4', 329.63], ['A4', 440.0], ['C5', 523.25], ['E5', 659.26], ['E6', 1318.51],
];

function detect(alg: 'mpm' | 'yin', bs: number, sig: Float32Array) {
  const d = new PitchDetector({ algorithm: alg, bufferSize: bs, sampleRate: SR });
  return d.detect(sig.subarray(0, bs));
}

describe.each(['mpm', 'yin'] as const)('%s pitch detection (2048 samples)', (alg) => {
  it.each(REF)('pure sine %s', (name, f) => {
    const r = detect(alg, 2048, sine(f, SR, 2048));
    expect(analyzeFrequency(r.freq).fullName).toBe(name);
    expect(Math.abs(analyzeFrequency(r.freq).cents - analyzeFrequency(f).cents)).toBeLessThan(3);
  });

  it.each(REF)('guitar-like tone with a WEAK fundamental %s (harmonic rejection)', (name, f) => {
    const r = detect(alg, 2048, guitarTone(f, SR, 2048, { offset: 3000, inharmonicity: 0 }));
    expect(analyzeFrequency(r.freq).fullName).toBe(name);
    expect(Math.abs(analyzeFrequency(r.freq).cents - analyzeFrequency(f).cents)).toBeLessThan(5);
  });

  it.each(REF)('Karplus-Strong plucked string %s', (name, f) => {
    const sig = synthPluck(f, SR, 0.5, 0.5, 11);
    const r = detect(alg, 2048, sig.subarray(4800)); // 100 ms after the attack
    expect(analyzeFrequency(r.freq).fullName).toBe(name);
  });

  it('noisy input still yields the right note (SNR ≈ 20 dB)', () => {
    const r = detect(alg, 2048, mix(guitarTone(110, SR, 2048, { offset: 3000 }), noise(2048, 0.02)));
    expect(analyzeFrequency(r.freq).fullName).toBe('A2');
  });
});

describe('octave-error guard', () => {
  it('does not report the 2nd harmonic when the fundamental is very weak', () => {
    const sig = guitarTone(82.41, SR, 4096, { partials: [0.12, 1, 0.9, 0.6, 0.4, 0.3, 0.2], offset: 2000, inharmonicity: 0 });
    const r = detect('mpm', 4096, sig);
    expect(analyzeFrequency(r.freq).fullName).toBe('E2');
  });
});

describe('buffer-size evaluation (accuracy vs latency)', () => {
  it('MPM resolves the full guitar range at 1024, 2048 and 4096 samples; YIN needs ≥ 2048 for low E', () => {
    const rows: string[] = [];
    for (const alg of ['mpm', 'yin'] as const) {
      for (const bs of [1024, 2048, 4096]) {
        let ok = 0;
        const t0 = performance.now();
        for (const [name, f] of REF) {
          const r = detect(alg, bs, guitarTone(f, SR, bs, { offset: 3000, inharmonicity: 0 }));
          if (r.freq && analyzeFrequency(r.freq).fullName === name) ok++;
        }
        const ms = (performance.now() - t0) / REF.length;
        rows.push(`${alg.toUpperCase().padEnd(4)} ${String(bs).padStart(5)}  window ${(bs / SR * 1000).toFixed(1).padStart(5)} ms  correct ${ok}/10  ~${ms.toFixed(2)} ms/frame`);
        if (alg === 'mpm') expect(ok).toBe(10);
        if (alg === 'yin' && bs >= 2048) expect(ok).toBe(10);
      }
    }
    console.log('\n' + rows.join('\n'));
  });
});
