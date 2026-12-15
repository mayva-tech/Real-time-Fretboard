import type { AnalysisFrame, ProcessorConfig } from './AudioProcessor';
import type { NoteEvent } from './NoteTracker';
import { openInput } from './AudioInputManager';
import { ToneGenerator } from './ToneGenerator';
import { dbToGain } from '../utils/FrequencyUtils';

export interface EngineConfig extends Omit<ProcessorConfig, 'sampleRate'> {
  deviceId: string;
  inputGainDb: number;
  highPassHz: number;
  lowPassHz: number;
}

export type EngineSource = 'microphone' | 'simulation';

export interface FrameMessage {
  frame: AnalysisFrame;
  /** AudioContext time when the frame reached the main thread */
  arrivalAudioTime: number;
}

const HOP = 512;

/**
 * Owns the Web Audio graph:
 *
 *   source (mic OR test-tone bus) → input gain → high-pass → low-pass → AudioWorklet
 *                                                                        │ MessagePort
 *                                                               PitchWorker (MPM/YIN, tracker)
 *
 * The microphone is never connected to the speakers (no feedback).
 * Exactly one microphone stream exists at a time; the overlay window never opens one.
 */
export class AudioEngine {
  ctx: AudioContext | null = null;
  source: EngineSource | null = null;
  tone: ToneGenerator | null = null;
  private stream: MediaStream | null = null;
  private mic: MediaStreamAudioSourceNode | null = null;
  private simBus: GainNode | null = null;
  private gain: GainNode | null = null;
  private hpf: BiquadFilterNode | null = null;
  private lpf: BiquadFilterNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;
  private worker: Worker | null = null;
  private cfg: EngineConfig;
  onFrame: ((m: FrameMessage) => void) | null = null;
  onEvents: ((e: NoteEvent[]) => void) | null = null;
  onDeviceLost: (() => void) | null = null;

  constructor(cfg: EngineConfig) {
    this.cfg = cfg;
  }

  get running(): boolean {
    return !!this.ctx && this.ctx.state !== 'closed';
  }

  get sampleRate(): number {
    return this.ctx?.sampleRate ?? 0;
  }

  get hop(): number {
    return HOP;
  }

  get baseLatency(): number {
    return this.ctx?.baseLatency ?? 0;
  }

  async start(source: EngineSource): Promise<void> {
    await this.stop();
    // Ask for the stream first so that a permission error leaves nothing half-built.
    const stream = source === 'microphone' ? await openInput(this.cfg.deviceId) : null;
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    this.source = source;
    try {
      await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}worklets/capture-processor.js`);
      this.gain = ctx.createGain();
      this.gain.gain.value = dbToGain(this.cfg.inputGainDb);
      this.hpf = ctx.createBiquadFilter();
      this.hpf.type = 'highpass';
      this.hpf.Q.value = 0.707;
      this.lpf = ctx.createBiquadFilter();
      this.lpf.type = 'lowpass';
      this.lpf.Q.value = 0.707;
      this.applyFilters();
      this.worklet = new AudioWorkletNode(ctx, 'fretboard-capture', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { hop: HOP },
      });
      // Worklets only run when pulled by the graph: connect through a muted sink.
      this.sink = ctx.createGain();
      this.sink.gain.value = 0;
      this.gain.connect(this.hpf).connect(this.lpf).connect(this.worklet).connect(this.sink).connect(ctx.destination);

      if (stream) {
        this.stream = stream;
        this.mic = ctx.createMediaStreamSource(stream);
        this.mic.connect(this.gain);
        stream.getAudioTracks().forEach((t) => (t.onended = () => this.onDeviceLost?.()));
      } else {
        this.simBus = ctx.createGain();
        this.simBus.connect(this.gain);
        this.tone = new ToneGenerator(ctx, this.simBus, 0.45);
      }

      // Worker + direct worklet→worker channel
      this.worker = new Worker(new URL('../workers/PitchWorker.ts', import.meta.url), { type: 'module' });
      const ch = new MessageChannel();
      this.worklet.port.postMessage({ type: 'port', port: ch.port1 }, [ch.port1]);
      const config: ProcessorConfig = {
        sampleRate: ctx.sampleRate, bufferSize: this.cfg.bufferSize, algorithm: this.cfg.algorithm, gateDb: this.cfg.gateDb,
        clarityThreshold: this.cfg.clarityThreshold, a4: this.cfg.a4, mode: this.cfg.mode,
      };
      this.worker.postMessage({ type: 'init', config, port: ch.port2 }, [ch.port2]);
      this.worker.onmessage = (e: MessageEvent) => {
        const d = e.data;
        if (d.type === 'frame') this.onFrame?.({ frame: d.frame, arrivalAudioTime: this.ctx?.currentTime ?? 0 });
        else if (d.type === 'events') this.onEvents?.(d.events);
      };
      this.worker.onerror = (e) => console.error('PitchWorker error', e);
      if (ctx.state === 'suspended') await ctx.resume();
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      await this.stop();
      throw e;
    }
  }

  configure(cfg: Partial<EngineConfig>): void {
    this.cfg = { ...this.cfg, ...cfg };
    if (this.gain && cfg.inputGainDb !== undefined) this.gain.gain.setTargetAtTime(dbToGain(cfg.inputGainDb), this.ctx!.currentTime, 0.02);
    if (cfg.highPassHz !== undefined || cfg.lowPassHz !== undefined) this.applyFilters();
    const p: Partial<ProcessorConfig> = {};
    for (const key of ['bufferSize', 'algorithm', 'gateDb', 'clarityThreshold', 'a4', 'mode'] as const) {
      if (cfg[key] !== undefined) (p as Record<string, unknown>)[key] = cfg[key];
    }
    if (Object.keys(p).length) this.worker?.postMessage({ type: 'config', config: p });
  }

  private applyFilters(): void {
    if (!this.ctx || !this.hpf || !this.lpf) return;
    const t = this.ctx.currentTime;
    this.hpf.frequency.setValueAtTime(Math.max(10, this.cfg.highPassHz), t);
    this.lpf.frequency.setValueAtTime(Math.min(this.ctx.sampleRate / 2 - 100, this.cfg.lowPassHz), t);
  }

  /** Releases the microphone, worker and AudioContext. */
  async stop(): Promise<void> {
    this.tone?.dispose();
    this.tone = null;
    this.stream?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    this.stream = null;
    for (const n of [this.mic, this.simBus, this.gain, this.hpf, this.lpf, this.worklet, this.sink]) n?.disconnect();
    this.worklet?.port.close();
    this.mic = this.simBus = this.gain = this.hpf = this.lpf = this.worklet = this.sink = null;
    if (this.worker) {
      this.worker.postMessage({ type: 'dispose' });
      this.worker.terminate();
      this.worker = null;
    }
    if (this.ctx && this.ctx.state !== 'closed') await this.ctx.close();
    this.ctx = null;
    this.source = null;
  }

  /** True while a microphone track is live — used to verify release on stop. */
  get micActive(): boolean {
    return !!this.stream?.getAudioTracks().some((t) => t.readyState === 'live');
  }
}
