import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine, EngineAbortedError, WorkerTimeoutError, WORKER_READY_TIMEOUT_MS, type EngineConfig, type EngineFault } from '../audio/AudioEngine';

// Minimal Web Audio / media / worker fakes: enough for AudioEngine.start() to build its graph.
class FakeTrack {
  readyState: 'live' | 'ended' = 'live';
  onended: (() => void) | null = null;
  stop() { this.readyState = 'ended'; }
}
const tracks: FakeTrack[] = [];
const contexts: FakeCtx[] = [];
const workers: FakeWorker[] = [];
let gumQueue: ((v: unknown) => void)[] = [];
let workerAutoReady = true;

const node = () => ({ connect: (n: unknown) => n, disconnect() {}, gain: { value: 1, setTargetAtTime() {} }, Q: { value: 0 }, frequency: { setValueAtTime() {} }, type: '' });
class FakeCtx {
  state = 'running';
  sampleRate = 48000;
  currentTime = 0;
  baseLatency = 0.01;
  destination = node();
  onstatechange: (() => void) | null = null;
  constructor() { contexts.push(this); }
  createGain = node;
  createBiquadFilter = node;
  createScriptProcessor = () => ({ ...node(), onaudioprocess: null });
  createMediaStreamSource = node;
  async resume() { this.state = 'running'; }
  async close() { this.state = 'closed'; }
}
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  terminated = false;
  constructor() { workers.push(this); }
  postMessage(m: { type: string }) {
    if (m.type === 'init' && workerAutoReady) queueMicrotask(() => this.onmessage?.({ data: { type: 'ready', windowSize: 2048 } }));
  }
  terminate() { this.terminated = true; }
}

const cfg = { deviceId: '', bufferSize: 2048, algorithm: 'mpm', gateDb: -60, clarityThreshold: 0.8, a4: 440, mode: 'mono', inputGainDb: 0, highPassHz: 60, lowPassHz: 5000 } as unknown as EngineConfig;
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const liveTracks = () => tracks.filter((t) => t.readyState === 'live').length;
const openContexts = () => contexts.filter((c) => c.state !== 'closed').length;
const grantMic = () => {
  const t = new FakeTrack();
  tracks.push(t);
  gumQueue.shift()!({ getTracks: () => [t], getAudioTracks: () => [t] });
};

describe('AudioEngine start/stop never leaves the microphone open (KI-07)', () => {
  beforeEach(() => {
    tracks.length = 0; contexts.length = 0; workers.length = 0; gumQueue = []; workerAutoReady = true;
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => new Promise((r) => gumQueue.push(r)) } });
    vi.stubGlobal('AudioContext', FakeCtx);
    vi.stubGlobal('Worker', FakeWorker);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('Stop while the permission prompt is open: the late stream is released, nothing is built', async () => {
    const eng = new AudioEngine(cfg);
    const starting = eng.start('microphone');
    await flush();
    await eng.stop();
    grantMic(); // the user allows the microphone after pressing Stop
    await expect(starting).rejects.toBeInstanceOf(EngineAbortedError);
    expect(liveTracks()).toBe(0);
    expect(openContexts()).toBe(0);
    expect(eng.micActive).toBe(false);
  });

  it('Stop while the analysis worker starts: aborts at once (no 4 s wait), releases mic, context and worker', async () => {
    workerAutoReady = false;
    vi.useFakeTimers();
    const eng = new AudioEngine(cfg);
    const starting = eng.start('microphone');
    await flush();
    grantMic();
    await flush();
    expect(workers).toHaveLength(1);
    expect(liveTracks()).toBe(1);
    await eng.stop();
    await expect(starting).rejects.toBeInstanceOf(EngineAbortedError);
    expect(vi.getTimerCount()).toBe(0); // the 4 s ready timeout was cleared, not waited for
    expect(liveTracks()).toBe(0);
    expect(openContexts()).toBe(0);
    expect(workers[0].terminated).toBe(true);
    void WORKER_READY_TIMEOUT_MS;
  });

  it('a second start (device switch) while the first is still asking: one live stream at the end', async () => {
    const eng = new AudioEngine(cfg);
    const first = eng.start('microphone');
    await flush();
    const second = eng.start('microphone');
    await flush();
    grantMic(); // first request resolves late
    await expect(first).rejects.toBeInstanceOf(EngineAbortedError);
    expect(liveTracks()).toBe(0);
    grantMic();
    await second;
    expect(liveTracks()).toBe(1);
    expect(eng.micActive).toBe(true);
    expect(openContexts()).toBe(1);
    await eng.stop();
    expect(liveTracks()).toBe(0);
    expect(openContexts()).toBe(0);
  });

  it('a normal start then stop releases everything', async () => {
    const eng = new AudioEngine(cfg);
    const starting = eng.start('microphone');
    await flush();
    grantMic();
    await starting;
    expect(eng.micActive).toBe(true);
    await eng.stop();
    expect(liveTracks()).toBe(0);
    expect(openContexts()).toBe(0);
    expect(workers.every((w) => w.terminated)).toBe(true);
  });

  it('a worker init error rejects start and does not fire onFault (KI-24)', async () => {
    workerAutoReady = false;
    const faults: EngineFault[] = [];
    const eng = new AudioEngine(cfg);
    eng.onFault = (f) => faults.push(f);
    const starting = eng.start('microphone');
    await flush();
    grantMic();
    await flush();
    expect(workers).toHaveLength(1);
    workers[0].onmessage?.({ data: { type: 'error', message: 'init failed', fatal: true } });
    await expect(starting).rejects.toThrow(/failed to start: init failed/);
    expect(faults).toEqual([]);
    expect(liveTracks()).toBe(0);
    expect(openContexts()).toBe(0);
  });

  it('a worker ready timeout rejects as worker-timeout without onFault (KI-24)', async () => {
    workerAutoReady = false;
    vi.useFakeTimers();
    const faults: EngineFault[] = [];
    const eng = new AudioEngine(cfg);
    eng.onFault = (f) => faults.push(f);
    const starting = eng.start('microphone');
    await flush();
    grantMic();
    await flush();
    const pending = expect(starting).rejects.toBeInstanceOf(WorkerTimeoutError);
    await vi.advanceTimersByTimeAsync(WORKER_READY_TIMEOUT_MS);
    await pending;
    expect(faults).toEqual([]);
    expect(liveTracks()).toBe(0);
    expect(openContexts()).toBe(0);
  });
});
