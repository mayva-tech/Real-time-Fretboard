import { midiToFreq } from '../utils/FrequencyUtils';

/**
 * Karplus–Strong plucked-string synthesis. Produces a realistic guitar-like
 * harmonic spectrum (including strong upper partials), which makes it a good
 * stress test for the pitch detector's harmonic rejection.
 */
export function synthPluck(freq: number, sampleRate: number, seconds: number, amp = 0.6, seed = 1, brightness = 0.5): Float32Array {
  const n = Math.floor(seconds * sampleRate);
  const out = new Float32Array(n);
  const period = sampleRate / freq;
  // keep the loop delay integer and tune with a first-order all-pass
  const N = Math.floor(period - 0.5);
  const frac = period - 0.5 - N;
  const c = (1 - frac) / (1 + frac);
  const buf = new Float32Array(N);
  let s = seed >>> 0 || 1;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  // pluck excitation: noise, low-passed for a warmer attack
  let lp = 0;
  for (let i = 0; i < N; i++) {
    lp = lp + (rnd() - lp) * (0.3 + brightness * 0.6);
    buf[i] = lp;
  }
  let mean = 0;
  for (let i = 0; i < N; i++) mean += buf[i];
  mean /= N;
  let peak = 0;
  for (let i = 0; i < N; i++) {
    buf[i] -= mean;
    peak = Math.max(peak, Math.abs(buf[i]));
  }
  for (let i = 0; i < N; i++) buf[i] = (buf[i] / (peak || 1)) * amp;
  let idx = 0;
  let prevIn = 0, prevOut = 0, last = buf[N - 1];
  const decay = Math.pow(0.001, 1 / (Math.max(0.6, 4.5 - freq / 300) * sampleRate / N)) ;
  for (let i = 0; i < n; i++) {
    const x = buf[idx];
    // averaging low-pass (string loss)
    const avg = 0.5 * (x + last);
    last = x;
    // all-pass fractional delay
    const y = c * avg + prevIn - c * prevOut;
    prevIn = avg;
    prevOut = y;
    buf[idx] = y * decay;
    out[i] = x;
    idx = (idx + 1) % N;
  }
  // gentle fade-out
  const fade = Math.min(n, Math.floor(0.02 * sampleRate));
  for (let i = 0; i < fade; i++) out[n - 1 - i] *= i / fade;
  return out;
}

export type TestPattern = 'chromatic' | 'major' | 'minor-pentatonic';

export const TEST_SEQUENCES: Record<TestPattern, number[]> = {
  chromatic: [40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52],
  major: [48, 50, 52, 53, 55, 57, 59, 60], // C major from C3
  'minor-pentatonic': [57, 60, 62, 64, 67, 69, 72, 74, 76, 79, 81], // A minor pentatonic box 1
};

export interface ScheduledTone {
  midi: number;
  freq: number;
  audioTime: number;
}

/**
 * Plays synthetic guitar tones into an AudioNode (the analysis input bus), and
 * optionally to the speakers. Used only in the clearly-labelled Simulation mode.
 */
export class ToneGenerator {
  private ctx: AudioContext;
  private dest: AudioNode;
  private monitor: GainNode;
  private active = new Set<AudioScheduledSourceNode>();
  private timers: ReturnType<typeof setTimeout>[] = [];
  onSchedule: ((t: ScheduledTone) => void) | null = null;

  constructor(ctx: AudioContext, dest: AudioNode, monitorGain = 0.5) {
    this.ctx = ctx;
    this.dest = dest;
    this.monitor = ctx.createGain();
    this.monitor.gain.value = monitorGain;
    this.monitor.connect(ctx.destination);
  }

  setMonitor(v: number): void {
    this.monitor.gain.value = v;
  }

  pluck(midi: number, opts: { a4?: number; when?: number; duration?: number; velocity?: number } = {}): ScheduledTone {
    const freq = midiToFreq(midi, opts.a4 ?? 440);
    return this.pluckFreq(freq, midi, opts);
  }

  pluckFreq(freq: number, midi: number, opts: { when?: number; duration?: number; velocity?: number } = {}): ScheduledTone {
    const sr = this.ctx.sampleRate;
    const dur = opts.duration ?? 1.4;
    const data = synthPluck(freq, sr, dur + 0.05, 0.5 * (opts.velocity ?? 0.8), Math.floor(Math.random() * 1e9));
    const buf = this.ctx.createBuffer(1, data.length, sr);
    buf.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    const when = opts.when ?? this.ctx.currentTime + 0.02;
    g.gain.setValueAtTime(1, when);
    g.gain.setValueAtTime(1, when + dur - 0.06);
    g.gain.linearRampToValueAtTime(0, when + dur);
    src.connect(g);
    g.connect(this.dest);
    g.connect(this.monitor);
    src.start(when);
    src.stop(when + dur + 0.05);
    this.track(src);
    const t = { midi, freq, audioTime: when };
    this.notify(t, when);
    return t;
  }

  /** Continuous harmonic tone at an arbitrary frequency (adjustable test tone). */
  tone(freq: number, seconds: number, bendToFreq?: number, vibrato?: { rate: number; depthCents: number }): ScheduledTone {
    const ctx = this.ctx;
    const when = ctx.currentTime + 0.02;
    const osc = ctx.createOscillator();
    const real = new Float32Array([0, 0.6, 1, 0.7, 0.45, 0.3, 0.2, 0.12, 0.08]);
    const imag = new Float32Array(real.length);
    osc.setPeriodicWave(ctx.createPeriodicWave(real, imag));
    osc.frequency.setValueAtTime(freq, when);
    if (bendToFreq) {
      osc.frequency.setValueAtTime(freq, when + seconds * 0.25);
      osc.frequency.linearRampToValueAtTime(bendToFreq, when + seconds * 0.55);
      osc.frequency.setValueAtTime(bendToFreq, when + seconds * 0.8);
      osc.frequency.linearRampToValueAtTime(freq, when + seconds * 0.95);
    }
    if (vibrato) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = vibrato.rate;
      const depth = ctx.createGain();
      depth.gain.value = vibrato.depthCents;
      lfo.connect(depth);
      depth.connect(osc.detune);
      lfo.start(when);
      lfo.stop(when + seconds);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(0.25, when + 0.01);
    g.gain.setValueAtTime(0.25, when + seconds - 0.05);
    g.gain.linearRampToValueAtTime(0, when + seconds);
    osc.connect(g);
    g.connect(this.dest);
    g.connect(this.monitor);
    osc.start(when);
    osc.stop(when + seconds + 0.02);
    this.track(osc);
    const t = { midi: Math.round(69 + 12 * Math.log2(freq / 440)), freq, audioTime: when };
    this.notify(t, when);
    return t;
  }

  sequence(midis: number[], bpm = 120, opts: { a4?: number } = {}): void {
    const step = 60 / bpm;
    const t0 = this.ctx.currentTime + 0.05;
    midis.forEach((m, i) => this.pluck(m, { a4: opts.a4, when: t0 + i * step, duration: step * 0.95 }));
  }

  chord(midis: number[], opts: { a4?: number; strum?: number; duration?: number } = {}): void {
    const t0 = this.ctx.currentTime + 0.05;
    midis.forEach((m, i) => this.pluck(m, { a4: opts.a4, when: t0 + i * (opts.strum ?? 0.015), duration: opts.duration ?? 2.5, velocity: 0.55 }));
  }

  stopAll(): void {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    this.active.forEach((s) => {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    });
    this.active.clear();
  }

  dispose(): void {
    this.stopAll();
    this.monitor.disconnect();
  }

  private track(src: AudioScheduledSourceNode): void {
    this.active.add(src);
    src.onended = () => this.active.delete(src);
  }

  private notify(t: ScheduledTone, when: number): void {
    const delay = Math.max(0, (when - this.ctx.currentTime) * 1000 - 5);
    this.timers.push(setTimeout(() => this.onSchedule?.(t), delay));
  }
}
