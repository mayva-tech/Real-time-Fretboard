import { describe, expect, it } from 'vitest';
import { encodeWav16, parseWav, syntheticSample, validateManifest } from '../benchmarks/dataset';

describe('Phase 11: benchmark dataset', () => {
  it('reads back a 16-bit WAV it wrote', () => {
    const sig = new Float32Array([0, 0.5, -0.5, 0.25, -1]);
    const bytes = encodeWav16(sig, 44100);
    const pcm = parseWav(bytes.buffer as ArrayBuffer);
    expect(pcm.sampleRate).toBe(44100);
    expect(pcm.channels).toBe(1);
    expect([...pcm.data].map((x) => Math.round(x * 100) / 100)).toEqual([0, 0.5, -0.5, 0.25, -1]);
  });

  it('reads float32 stereo WAV (first channel) and rejects non-WAV data', () => {
    const n = 3, b = new ArrayBuffer(44 + n * 8), v = new DataView(b);
    const w = (o: number, s: string) => { for (let i = 0; i < 4; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 8, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 3, true); v.setUint16(22, 2, true); v.setUint32(24, 48000, true); v.setUint32(28, 48000 * 8, true); v.setUint16(32, 8, true); v.setUint16(34, 32, true);
    w(36, 'data'); v.setUint32(40, n * 8, true);
    [0.1, 0.2, 0.3].forEach((x, i) => { v.setFloat32(44 + i * 8, x, true); v.setFloat32(48 + i * 8, -x, true); });
    const pcm = parseWav(b);
    expect(pcm.channels).toBe(2);
    expect([...pcm.data].map((x) => +x.toFixed(3))).toEqual([0.1, 0.2, 0.3]);
    expect(() => parseWav(new ArrayBuffer(16))).toThrow();
  });

  it('validates manifests: licence and labels are required', () => {
    expect(validateManifest(syntheticSample().manifest)).toEqual([]);
    const bad = { name: 'x', entries: [{ id: 'a', audio: 'a.mp3', license: '', source: 's', notes: [{ midi: 200, onset: 1, end: 0.5 }] }] };
    const errs = validateManifest(bad);
    expect(errs.some((e) => e.includes('.wav'))).toBe(true);
    expect(errs.some((e) => e.includes('license'))).toBe(true);
    expect(errs.some((e) => e.includes('midi'))).toBe(true);
    expect(errs.some((e) => e.includes('onset'))).toBe(true);
    expect(validateManifest({ name: 'x', entries: [] })).not.toEqual([]);
  });
});
