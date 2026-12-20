import type { AnalysisFrame, ProcessorConfig } from './AudioProcessor';
import type { NoteEvent } from './NoteTracker';
import { openInput } from './AudioInputManager';
import { ToneGenerator } from './ToneGenerator';
import { dbToGain } from '../utils/FrequencyUtils';

/** 'auto' = follow the guitar channel with hysteresis, 'mix' = average, number = fixed 0-based channel */
export type InputChannel = 'auto' | 'mix' | number;

export interface EngineConfig extends Omit<ProcessorConfig, 'sampleRate'> {
  deviceId: string;
  inputGainDb: number;
  highPassHz: number;
  lowPassHz: number;
  channel?: InputChannel;
}

export type EngineFaultKind = 'worker-error' | 'worker-timeout' | 'stalled' | 'worklet-error' | 'context-closed';

export interface EngineFault {
  kind: EngineFaultKind;
  message: string;
  /** true when the engine cannot continue without a restart */
  fatal: boolean;
}

export interface ChannelInfo {
  count: number;
  /** 0-based channel in use, or -1 for the mix */
  active: number;
}

/** How long to wait for the worker's init acknowledgement. */
export const WORKER_READY_TIMEOUT_MS = 4000;
/** No analysis frame for this long while the AudioContext runs = the pipeline has stalled. */
export const STALL_TIMEOUT_MS = 2000;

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
  /** fallback capture when AudioWorklet is unavailable (main-thread, higher latency) */
  private scriptNode: ScriptProcessorNode | null = null;
  /** which capture path is running */
  captureKind: 'worklet' | 'script-processor' | null = null;
  private sink: GainNode | null = null;
  private worker: Worker | null = null;
  private cfg: EngineConfig;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private lastFrameAt = 0;
  private stopped = false;
  private startToken = 0;
  /** true while start() is waiting for the worker's `ready` ack — faults must not auto-restart (KI-24) */
  private ackPending = false;
  /** rejects the pending start() immediately when stop() is called */
  private abortStart: (() => void) | null = null;
  /** effective analysis window reported by the worker */
  windowSize = 0;
  channelInfo: ChannelInfo = { count: 0, active: 0 };
  onFrame: ((m: FrameMessage) => void) | null = null;
  onEvents: ((e: NoteEvent[]) => void) | null = null;
  onDeviceLost: (() => void) | null = null;
  onFault: ((f: EngineFault) => void) | null = null;
  onContextState: ((state: string) => void) | null = null;
  onChannelInfo: ((c: ChannelInfo) => void) | null = null;
  onWindowSize: ((n: number) => void) | null = null;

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
    this.stopped = false;
    // A stop() or a newer start() bumps the token; every await below re-checks it, so a
    // superseded start releases what it opened and never touches the newer start's graph.
    const token = ++this.startToken;
    const abort = new Promise<never>((_, rej) => { this.abortStart = () => rej(new EngineAbortedError()); });
    abort.catch(() => undefined);
    const alive = () => token === this.startToken;
    // Ask for the stream first so that a permission error leaves nothing half-built.
    const stream = source === 'microphone' ? await openInput(this.cfg.deviceId) : null;
    if (!alive()) {
      stream?.getTracks().forEach((t) => t.stop());
      throw new EngineAbortedError();
    }
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    this.source = source;
    if (stream) this.stream = stream; // owned from here on, so a concurrent stop() releases it
    let worker: Worker | null = null;
    try {
      let useWorklet = typeof AudioWorkletNode !== 'undefined' && !!ctx.audioWorklet;
      if (useWorklet) useWorklet = await Promise.race([loadCaptureWorklet(ctx), abort]);
      if (!alive()) throw new EngineAbortedError();
      this.gain = ctx.createGain();
      this.gain.gain.value = dbToGain(this.cfg.inputGainDb);
      this.hpf = ctx.createBiquadFilter();
      this.hpf.type = 'highpass';
      this.hpf.Q.value = 0.707;
      this.lpf = ctx.createBiquadFilter();
      this.lpf.type = 'lowpass';
      this.lpf.Q.value = 0.707;
      this.applyFilters();
      // Capture runs in an AudioWorklet; browsers without one fall back to a
      // ScriptProcessorNode (deprecated, main thread, +~21 ms buffering, first channel only).
      const ch = new MessageChannel();
      let capture: AudioNode;
      if (useWorklet) {
        this.worklet = new AudioWorkletNode(ctx, 'fretboard-capture', {
          numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { hop: HOP, channel: this.cfg.channel ?? 'auto' },
        });
        this.worklet.onprocessorerror = () => this.fault({ kind: 'worklet-error', message: 'The audio capture processor crashed.', fatal: true });
        this.worklet.port.onmessage = (e: MessageEvent) => {
          if (e.data?.type === 'channel-info') {
            this.channelInfo = { count: e.data.count, active: e.data.active };
            this.onChannelInfo?.(this.channelInfo);
          }
        };
        this.worklet.port.postMessage({ type: 'port', port: ch.port1 }, [ch.port1]);
        capture = this.worklet;
        this.captureKind = 'worklet';
      } else {
        const out = ch.port1;
        const node = ctx.createScriptProcessor(1024, 1, 1);
        let buf = new Float32Array(HOP), idx = 0;
        node.onaudioprocess = (e) => {
          const src = e.inputBuffer.getChannelData(0);
          const t0 = e.playbackTime - src.length / ctx.sampleRate;
          for (let i = 0; i < src.length; i++) {
            buf[idx++] = src[i];
            if (idx === HOP) {
              out.postMessage({ samples: buf, time: t0 + i / ctx.sampleRate }, [buf.buffer]);
              buf = new Float32Array(HOP);
              idx = 0;
            }
          }
        };
        this.scriptNode = node;
        this.channelInfo = { count: 1, active: 0 };
        this.onChannelInfo?.(this.channelInfo);
        capture = node;
        this.captureKind = 'script-processor';
      }
      // Capture nodes only run when pulled by the graph: connect through a muted sink.
      this.sink = ctx.createGain();
      this.sink.gain.value = 0;
      this.gain.connect(this.hpf).connect(this.lpf).connect(capture).connect(this.sink).connect(ctx.destination);

      if (stream) {
        this.mic = ctx.createMediaStreamSource(stream);
        this.mic.connect(this.gain);
        stream.getAudioTracks().forEach((t) => (t.onended = () => this.onDeviceLost?.()));
      } else {
        this.simBus = ctx.createGain();
        this.simBus.connect(this.gain);
        this.tone = new ToneGenerator(ctx, this.simBus, 0.45);
      }

      // Worker + direct worklet→worker channel
      worker = new Worker(new URL('../workers/PitchWorker.ts', import.meta.url), { type: 'module' });
      this.worker = worker;
      const config: ProcessorConfig = {
        sampleRate: ctx.sampleRate, bufferSize: this.cfg.bufferSize, algorithm: this.cfg.algorithm, gateDb: this.cfg.gateDb,
        clarityThreshold: this.cfg.clarityThreshold, a4: this.cfg.a4, mode: this.cfg.mode, range: this.cfg.range, tracker: this.cfg.tracker,
      };
      let ackResolve: (() => void) | null = null;
      let ackReject: ((e: Error) => void) | null = null;
      const ready = new Promise<void>((res, rej) => {
        ackResolve = res;
        ackReject = rej;
      });
      this.worker.onmessage = (e: MessageEvent) => {
        const d = e.data;
        if (d.type === 'frame') {
          this.lastFrameAt = performance.now();
          this.onFrame?.({ frame: d.frame, arrivalAudioTime: this.ctx?.currentTime ?? 0 });
        } else if (d.type === 'events') this.onEvents?.(d.events);
        else if (d.type === 'ready' || d.type === 'configured') {
          this.windowSize = d.windowSize;
          this.onWindowSize?.(d.windowSize);
          if (d.type === 'ready') ackResolve?.();
        } else if (d.type === 'error') {
          // During start the reject is the only path; fault() would auto-restart and swallow the error (KI-24).
          if (ackReject) ackReject(new Error(`Audio analysis failed to start: ${d.message}`));
          else this.fault({ kind: 'worker-error', message: `Audio analysis error: ${d.message}`, fatal: !!d.fatal });
        }
      };
      this.worker.onerror = (e) => {
        e.preventDefault?.();
        const err = new Error(`Audio analysis worker crashed${e.message ? `: ${e.message}` : ''}`);
        if (ackReject) ackReject(err);
        else this.fault({ kind: 'worker-error', message: err.message, fatal: true });
      };
      this.worker.postMessage({ type: 'init', config, port: ch.port2 }, [ch.port2]);
      let timer: ReturnType<typeof setTimeout> | null = null;
      this.ackPending = true;
      try {
        await Promise.race([
          ready,
          abort,
          new Promise<never>((_, rej) => {
            timer = setTimeout(() => rej(new WorkerTimeoutError()), WORKER_READY_TIMEOUT_MS);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
        this.ackPending = false;
        ackResolve = null;
        ackReject = null;
      }
      if (!alive()) throw new EngineAbortedError();
      ctx.onstatechange = () => {
        if (this.ctx !== ctx) return;
        this.onContextState?.(ctx.state);
        if (ctx.state === 'closed' && !this.stopped) this.fault({ kind: 'context-closed', message: 'The browser closed the audio engine.', fatal: true });
      };
      if (ctx.state === 'suspended') await Promise.race([ctx.resume(), abort]);
      if (!alive()) throw new EngineAbortedError();
      this.abortStart = null;
      this.lastFrameAt = performance.now();
      this.watchdog = setInterval(() => this.checkHealth(), 500);
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      if (alive()) await this.stop();
      else {
        // superseded: release only what this call created; the engine's fields belong to the newer call
        worker?.terminate();
        if (ctx.state !== 'closed') await ctx.close().catch(() => undefined);
      }
      throw e;
    }
  }

  /**
   * Pipeline health: while the AudioContext is running, analysis frames must keep
   * arriving. If they stop, the UI must not keep claiming "Listening".
   */
  private checkHealth(): void {
    const ctx = this.ctx;
    if (!ctx || this.stopped) return;
    if (ctx.state !== 'running') {
      this.lastFrameAt = performance.now(); // suspended contexts produce no frames by design
      return;
    }
    if (performance.now() - this.lastFrameAt > STALL_TIMEOUT_MS) {
      this.lastFrameAt = performance.now();
      this.fault({ kind: 'stalled', message: 'Audio analysis stopped responding.', fatal: true });
    }
  }

  private fault(f: EngineFault): void {
    if (this.stopped || this.ackPending) return;
    this.onFault?.(f);
  }

  /** Try to resume a suspended/interrupted context (needs a user gesture in some browsers). */
  async resume(): Promise<boolean> {
    if (!this.ctx) return false;
    try {
      await this.ctx.resume();
    } catch {
      /* ignore */
    }
    return this.ctx?.state === 'running';
  }

  get contextState(): string {
    return this.ctx?.state ?? 'closed';
  }

  configure(cfg: Partial<EngineConfig>): void {
    this.cfg = { ...this.cfg, ...cfg };
    if (cfg.channel !== undefined) this.worklet?.port.postMessage({ type: 'channel', channel: cfg.channel });
    if (this.gain && cfg.inputGainDb !== undefined) this.gain.gain.setTargetAtTime(dbToGain(cfg.inputGainDb), this.ctx!.currentTime, 0.02);
    if (cfg.highPassHz !== undefined || cfg.lowPassHz !== undefined || cfg.range !== undefined) this.applyFilters();
    const p: Partial<ProcessorConfig> = {};
    for (const key of ['bufferSize', 'algorithm', 'gateDb', 'clarityThreshold', 'a4', 'mode', 'range', 'tracker'] as const) {
      if (cfg[key] !== undefined) (p as Record<string, unknown>)[key] = cfg[key];
    }
    if (Object.keys(p).length) this.worker?.postMessage({ type: 'config', config: p });
  }

  private applyFilters(): void {
    if (!this.ctx || !this.hpf || !this.lpf) return;
    const t = this.ctx.currentTime;
    this.hpf.frequency.setValueAtTime(effectiveHighPass(this.cfg.highPassHz, this.cfg.range?.minFreq), t);
    this.lpf.frequency.setValueAtTime(Math.min(this.ctx.sampleRate / 2 - 100, this.cfg.lowPassHz), t);
  }

  /** Releases the microphone, worker and AudioContext. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.startToken++;
    const abortStart = this.abortStart;
    this.abortStart = null;
    abortStart?.();
    if (this.watchdog) clearInterval(this.watchdog);
    this.watchdog = null;
    if (this.ctx) this.ctx.onstatechange = null;
    if (this.worklet) {
      this.worklet.onprocessorerror = null;
      this.worklet.port.onmessage = null;
    }
    this.tone?.dispose();
    this.tone = null;
    this.stream?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    this.stream = null;
    if (this.scriptNode) this.scriptNode.onaudioprocess = null;
    for (const n of [this.mic, this.simBus, this.gain, this.hpf, this.lpf, this.worklet, this.scriptNode, this.sink]) n?.disconnect();
    this.worklet?.port.close();
    this.mic = this.simBus = this.gain = this.hpf = this.lpf = this.worklet = this.sink = this.scriptNode = null;
    this.captureKind = null;
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.postMessage({ type: 'dispose' });
      this.worker.terminate();
      this.worker = null;
    }
    if (this.ctx && this.ctx.state !== 'closed') {
      try {
        await this.ctx.close();
      } catch {
        /* already closing */
      }
    }
    this.ctx = null;
    this.source = null;
  }

  /** True while a microphone track is live — used to verify release on stop. */
  get micActive(): boolean {
    return !!this.stream?.getAudioTracks().some((t) => t.readyState === 'live');
  }
}

/** start() was cancelled by stop() or a newer start(); not a failure to report. */
export class EngineAbortedError extends Error {
  constructor() {
    super('Audio start was cancelled.');
    this.name = 'EngineAbortedError';
  }
}

/** The analysis worker did not send `ready` in time. Rejects start(); not an onFault (KI-24). */
export class WorkerTimeoutError extends Error {
  readonly kind = 'worker-timeout' as const;
  constructor() {
    super('The audio analysis worker did not respond. Reload the page and try again.');
    this.name = 'WorkerTimeoutError';
  }
}

/**
 * The high-pass filter must never cut the fundamental of the lowest string
 * (e.g. 60 Hz default vs. a Drop-B low string at 61.7 Hz). It is capped at
 * 85 % of the lowest searched frequency.
 */
export function effectiveHighPass(userHz: number, minFreq?: number): number {
  const cap = minFreq ? minFreq * 0.85 : Infinity;
  return Math.max(10, Math.min(userHz, cap));
}

/**
 * Load the capture worklet. Worklet module requests bypass the service worker, so the
 * source is fetched (which the service worker serves offline) and added from a blob
 * URL. Returns false when it cannot be loaded; the caller then uses the
 * ScriptProcessor fallback instead of failing.
 */
async function loadCaptureWorklet(ctx: AudioContext): Promise<boolean> {
  const url = `${import.meta.env.BASE_URL}worklets/capture-processor.js`;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = URL.createObjectURL(new Blob([await res.text()], { type: 'text/javascript' }));
    try { await ctx.audioWorklet.addModule(blob); } finally { URL.revokeObjectURL(blob); }
    return true;
  } catch {
    try { await ctx.audioWorklet.addModule(url); return true; } catch { return false; }
  }
}
