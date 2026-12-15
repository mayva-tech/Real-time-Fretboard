import { describe, expect, it } from 'vitest';
import { AudioProcessor } from '../audio/AudioProcessor';
import type { NoteEvent } from '../audio/NoteTracker';
import { synthPluck } from '../audio/ToneGenerator';
import { midiToFreq, midiToNoteName } from '../utils/FrequencyUtils';
import { concat, noise, silence } from './signals';

const SR = 44100;
const HOP = 512;

function run(sig: Float32Array, opts: Partial<{ gateDb: number; bufferSize: 1024 | 2048 | 4096 }> = {}) {
  const p = new AudioProcessor({ sampleRate: SR, bufferSize: opts.bufferSize ?? 2048, algorithm: 'mpm', gateDb: opts.gateDb ?? -52, clarityThreshold: 0.85, a4: 440, mode: 'mono' });
  const events: (NoteEvent & { at: number })[] = [];
  const freqs: number[] = [];
  for (let o = 0; o + HOP <= sig.length; o += HOP) {
    const t = (o + HOP) / SR;
    const f = p.push(sig.subarray(o, o + HOP), t);
    f.events.forEach((e) => events.push({ ...e, at: t }));
    if (f.tracker.activeMidi !== null) freqs.push(f.tracker.freq);
  }
  return { events, freqs };
}

const pluck = (midi: number, sec = 1.2, amp = 0.5) => synthPluck(midiToFreq(midi), SR, sec, amp, midi);

describe('acceptance: open strings and 12th fret through the full pipeline', () => {
  it.each([
    ['open low E', 40, 'E2', 82.41],
    ['open A', 45, 'A2', 110],
    ['open high E', 64, 'E4', 329.63],
    ['high E at fret 12', 76, 'E5', 659.26],
  ])('%s → %s', (_, midi, name, hz) => {
    const { events, freqs } = run(concat(silence(2205), pluck(midi), silence(SR / 2)));
    const ons = events.filter((e) => e.type === 'noteOn');
    expect(ons).toHaveLength(1);
    expect(midiToNoteName(ons[0].midi)).toBe(name);
    const median = [...freqs].sort((a, b) => a - b)[freqs.length >> 1];
    expect(Math.abs(1200 * Math.log2(median / hz))).toBeLessThan(10); // within 10 cents
  });

  it('detects the note within 100 ms of the pluck (analysis latency)', () => {
    const { events } = run(concat(silence(4410), pluck(45)));
    const on = events.find((e) => e.type === 'noteOn')!;
    const latencyMs = (on.at - 0.1) * 1000;
    console.log(`pluck → noteOn: ${latencyMs.toFixed(1)} ms (analysis only, excludes device I/O)`);
    expect(latencyMs).toBeLessThan(100);
  });
});

describe('note release and noise rejection', () => {
  it('muting the string releases the note (acceptance 8)', () => {
    const p = pluck(57, 0.6);
    const { events } = run(concat(p, silence(SR / 2)));
    const off = events.find((e) => e.type === 'noteOff');
    expect(off).toBeDefined();
    expect(off!.at).toBeLessThan(0.6 + 0.2); // released within 200 ms of the mute
  });

  it('background noise below the gate never produces notes (acceptance 9)', () => {
    const { events } = run(noise(SR * 2, 0.001)); // ≈ -65 dBFS RMS
    expect(events).toHaveLength(0);
  });

  it('broadband noise above the gate does not create persistent notes', () => {
    const { events } = run(noise(SR * 2, 0.05));
    const ons = events.filter((e) => e.type === 'noteOn');
    expect(ons.length).toBeLessThanOrEqual(1);
  });
});

describe('note segmentation', () => {
  it('separates notes picked while the previous one still rings', () => {
    const a = pluck(57, 1.4, 0.4);
    const sig = new Float32Array(SR * 3);
    sig.set(a, 4410);
    const g = pluck(67, 1.4, 0.4);
    for (let i = 0; i < g.length; i++) sig[Math.floor(0.9 * SR) + i] += g[i];
    const ons = run(sig).events.filter((e) => e.type === 'noteOn');
    expect(ons.map((e) => e.midi)).toEqual([57, 67]);
    expect(ons[1].type === 'noteOn' && ons[1].articulation).toBe('picked');
  });

  it('detects a re-picked identical note', () => {
    const sig = concat(silence(2205), pluck(52, 0.5, 0.5), pluck(52, 0.8, 0.5), silence(SR / 4));
    const ons = run(sig).events.filter((e) => e.type === 'noteOn');
    expect(ons.map((e) => e.midi)).toEqual([52, 52]);
  });

  it('follows a picked scale without spurious notes', () => {
    const seq = [45, 47, 48, 50, 52, 53, 55, 57];
    const sig = concat(silence(2205), ...seq.map((m) => pluck(m, 0.35, 0.5)), silence(SR / 3));
    const ons = run(sig).events.filter((e) => e.type === 'noteOn').map((e) => e.midi);
    expect(ons).toEqual(seq);
  });
});
