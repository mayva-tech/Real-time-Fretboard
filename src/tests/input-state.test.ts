import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  INITIAL_INPUT_STATE, acceptsNote, describeInputState, detectionAllowed, looksLikeUsbInterface, transition, type InputState,
} from '../store/InputStateMachine';
import { Controller, controller as appController, MIDI_BEND_FLUSH_MS, type MidiPort } from '../store/LiveController';
import { liveStore, settingsStore, DEFAULT_SETTINGS } from '../store/AppStore';
import type { AudioEngine, EngineConfig, EngineFault, FrameMessage, ChannelInfo } from '../audio/AudioEngine';
import type { AnalysisFrame } from '../audio/AudioProcessor';
import type { NoteEvent } from '../audio/NoteTracker';
import type { PolyNote } from '../audio/PolyphonicDetector';
import { MidiEngine, type MidiNoteEvent } from '../midi/MidiEngine';
import { NoteTracker } from '../audio/NoteTracker';

// ---------------------------------------------------------------------------- pure state machine

describe('InputStateMachine (pure)', () => {
  const start = (s: InputState = INITIAL_INPUT_STATE) => transition(s, { type: 'START', input: 'microphone', detection: 'mono' });

  it('idle → initializing → running → stopping → idle, bumping the generation on start and stop', () => {
    let s = start();
    expect(s.phase).toBe('initializing');
    expect(s.generation).toBe(1);
    s = transition(s, { type: 'READY', generation: 1 });
    expect(s.phase).toBe('running');
    s = transition(s, { type: 'STOP' });
    expect(s).toMatchObject({ phase: 'stopping', generation: 2 });
    s = transition(s, { type: 'STOPPED', generation: 2 });
    expect(s).toMatchObject({ phase: 'idle', input: null, generation: 2 });
  });

  it('ignores READY / FAIL / STOPPED from a superseded generation (start-stop races)', () => {
    let s = start(); // gen 1
    s = start(s); // gen 2 supersedes
    expect(transition(s, { type: 'READY', generation: 1 })).toBe(s);
    expect(transition(s, { type: 'FAIL', generation: 1, error: 'x' })).toBe(s);
    const stopping = transition(transition(s, { type: 'READY', generation: 2 }), { type: 'STOP' }); // gen 3
    const restarted = start(stopping); // gen 4
    expect(transition(restarted, { type: 'STOPPED', generation: 3 })).toBe(restarted);
  });

  it('rejects MIDI detection on an audio input and audio detection on MIDI', () => {
    expect(detectionAllowed('midi', 'mono')).toBe(false);
    expect(detectionAllowed('microphone', 'midi')).toBe(false);
    expect(transition(INITIAL_INPUT_STATE, { type: 'START', input: 'midi', detection: 'poly' }).phase).toBe('error');
    const s = transition(transition(INITIAL_INPUT_STATE, { type: 'START', input: 'midi', detection: 'midi' }), { type: 'READY', generation: 1 });
    expect(transition(s, { type: 'SET_DETECTION', detection: 'mono' })).toBe(s);
  });

  it('only the running input of the current generation may inject notes', () => {
    const mic = transition(start(), { type: 'READY', generation: 1 });
    expect(acceptsNote(mic, 'audio', 1)).toBe(true);
    expect(acceptsNote(mic, 'midi', 1)).toBe(false); // MIDI during microphone mode
    expect(acceptsNote(mic, 'simulation', 1)).toBe(false);
    expect(acceptsNote(mic, 'audio', 0)).toBe(false); // stale engine
    const midi = transition(transition(mic, { type: 'START', input: 'midi', detection: 'midi' }), { type: 'READY', generation: 2 });
    expect(acceptsNote(midi, 'midi', 2)).toBe(true);
    expect(acceptsNote(midi, 'audio', 2)).toBe(false);
    const stopped = transition(midi, { type: 'STOP' });
    expect(acceptsNote(stopped, 'midi', stopped.generation)).toBe(false); // MIDI after Stop
    expect(acceptsNote(start(), 'audio', 1)).toBe(false); // still initializing
  });

  it('input loss and restoration', () => {
    const s = transition(start(), { type: 'READY', generation: 1 });
    const lost = transition(s, { type: 'INPUT_LOST', generation: 1, error: 'gone' });
    expect(lost).toMatchObject({ phase: 'error', error: 'gone' });
    expect(acceptsNote(lost, 'audio', 1)).toBe(false);
    expect(transition(lost, { type: 'INPUT_RESTORED', generation: 1 }).phase).toBe('running');
  });

  it('describes states in user terms', () => {
    const s = transition(transition(INITIAL_INPUT_STATE, { type: 'START', input: 'usb-audio', detection: 'poly' }), { type: 'READY', generation: 1 });
    expect(describeInputState(s)).toBe('USB audio listening · Polyphonic detection');
    expect(describeInputState(INITIAL_INPUT_STATE)).toBe('Idle');
    expect(looksLikeUsbInterface('Focusrite Scarlett 2i2 USB')).toBe(true);
    expect(looksLikeUsbInterface('MacBook Pro Microphone')).toBe(false);
  });
});

// ---------------------------------------------------------------------------- controller integration (fake devices)

const emptyFrame = (over: Partial<AnalysisFrame> = {}): AnalysisFrame => ({
  time: 0, rms: 0.1, peak: 0.2, clipping: false, gateOpen: true, rawFreq: 0, clarity: 0, octaveCorrected: false,
  tracker: NoteTracker.emptyState(), events: [], procMs: 0, poly: null, polyMs: 0, windowSize: 2048, onset: 1, fused: null, chordMode: false, ...over,
});

class FakeEngine {
  static all: FakeEngine[] = [];
  cfg: EngineConfig;
  started = false;
  stopped = false;
  configured: Partial<EngineConfig>[] = [];
  release: (() => void) | null = null;
  fail: Error | null = null;
  sampleRate = 48000;
  hop = 512;
  baseLatency = 0.01;
  windowSize = 2048;
  contextState = 'running';
  micActive = false;
  tone = null;
  onFrame: ((m: FrameMessage) => void) | null = null;
  onEvents: ((e: NoteEvent[]) => void) | null = null;
  onDeviceLost: (() => void) | null = null;
  onFault: ((f: EngineFault) => void) | null = null;
  onContextState: ((s: string) => void) | null = null;
  onChannelInfo: ((c: ChannelInfo) => void) | null = null;
  onWindowSize: ((n: number) => void) | null = null;
  private slow: boolean;
  constructor(cfg: EngineConfig, slow = false) {
    this.cfg = cfg;
    this.slow = slow;
    FakeEngine.all.push(this);
  }
  async start(): Promise<void> {
    if (this.slow) await new Promise<void>((r) => (this.release = r));
    if (this.fail) throw this.fail;
    this.started = true;
    this.micActive = true;
  }
  async stop(): Promise<void> {
    this.stopped = true;
    this.micActive = false;
  }
  configure(p: Partial<EngineConfig>): void {
    this.configured.push(p);
  }
  async resume(): Promise<boolean> {
    return true;
  }
  frame(f: Partial<AnalysisFrame>): void {
    this.onFrame?.({ frame: emptyFrame(f), arrivalAudioTime: 0 });
  }
}

class FakeMidi implements MidiPort {
  channelMap: number[];
  bendRange = 2;
  attached = false;
  engine: MidiEngine;
  onEvent: ((e: MidiNoteEvent) => void) | null = null;
  onInputsChanged: MidiEngine['onInputsChanged'] = null;
  onDisconnected: MidiEngine['onDisconnected'] = null;
  onReconnected: MidiEngine['onReconnected'] = null;
  private hasInput: boolean;
  constructor(map: number[], hasInput = true) {
    this.channelMap = map;
    this.hasInput = hasInput;
    // reuse the real parser so the byte-level handling is exercised too
    this.engine = new MidiEngine(map);
    this.engine.onEvent = (e) => this.onEvent?.(e);
  }
  async init() {
    return this.inputs();
  }
  inputs() {
    return this.hasInput ? [{ id: 'g', name: 'Fake MIDI guitar' }] : [];
  }
  select() {
    this.attached = this.hasInput;
    return this.hasInput;
  }
  detach() {
    this.attached = false;
  }
  dispose() {
    this.attached = false;
  }
  /** raw bytes, delivered only while attached — like a real MIDIInput */
  send(...bytes: number[]) {
    if (!this.attached) return;
    this.engine.bendRange = this.bendRange;
    this.engine.handle({ data: new Uint8Array(bytes), timeStamp: 0 });
  }
}

describe('LiveController with the unified input state', () => {
  let c: Controller;
  let midi: FakeMidi;
  let slow = false;

  // the app's singleton shares the stores; detach it so only the controller under test reacts
  beforeAll(() => appController.dispose());

  beforeEach(() => {
    settingsStore.set({ ...DEFAULT_SETTINGS, detectionMode: 'mono' });
    liveStore.set({ input: INITIAL_INPUT_STATE, activeNotes: [], released: [], history: [], tab: [], error: null, listening: false });
    FakeEngine.all = [];
    slow = false;
    c = new Controller();
    c.engineFactory = (cfg) => new FakeEngine(cfg, slow) as unknown as AudioEngine;
    c.midiFactory = (map) => (midi = new FakeMidi(map));
  });
  afterEach(async () => {
    c.dispose();
    await new Promise((r) => setTimeout(r, 0));
  });

  const notes = () => liveStore.get().activeNotes;

  it('MIDI-only operation never creates an audio engine (no microphone permission)', async () => {
    settingsStore.set({ detectionMode: 'midi' });
    await c.start('live');
    expect(FakeEngine.all).toHaveLength(0);
    expect(liveStore.get().input).toMatchObject({ phase: 'running', input: 'midi' });
    midi.send(0x90, 64, 100);
    expect(notes().map((n) => n.midi)).toEqual([64]);
    expect(notes()[0].velocity).toBeCloseTo(100 / 127, 3);
    expect(notes()[0].velocityEstimated).toBe(false);
  });

  it('MIDI notes do not appear while the microphone is the active input', async () => {
    await c.connectMidi(); // MIDI access open (Settings page), but audio is the input
    await c.start('live');
    expect(liveStore.get().input.input).toBe('microphone');
    c.onMidi({ type: 'noteOn', channel: 1, note: 64, velocity: 1, string: 5, time: 0 });
    expect(notes()).toHaveLength(0);
  });

  it('MIDI notes stop after Stop, and Stop releases held notes', async () => {
    settingsStore.set({ detectionMode: 'midi' });
    await c.start('live');
    midi.send(0x90, 64, 100);
    expect(notes()).toHaveLength(1);
    await c.stop();
    expect(notes()).toHaveLength(0);
    expect(midi.attached).toBe(false);
    c.onMidi({ type: 'noteOn', channel: 1, note: 60, velocity: 1, string: 5, time: 0 });
    expect(notes()).toHaveLength(0);
    expect(liveStore.get().input.phase).toBe('idle');
  });

  it('velocity-0 Note On, All Notes Off (CC 123) and All Sound Off (CC 120) release notes', async () => {
    settingsStore.set({ detectionMode: 'midi' });
    await c.start('live');
    midi.send(0x90, 64, 100);
    midi.send(0x90, 64, 0);
    expect(notes()).toHaveLength(0);
    midi.send(0x90, 64, 100);
    midi.send(0x91, 59, 100);
    midi.send(0xb0, 123, 0); // ch 1 only
    expect(notes().map((n) => n.midi)).toEqual([59]);
    midi.send(0xb1, 120, 0);
    expect(notes()).toHaveLength(0);
  });

  it('applies the configured pitch-bend range', async () => {
    settingsStore.set({ detectionMode: 'midi', midiBendRange: 12 });
    await c.start('live');
    midi.send(0x90, 64, 100);
    midi.send(0xe0, 0x00, 0x60); // +4096 of 8192 → half of the range
    expect(notes()[0].cents).toBeCloseTo(600, 0);
  });

  it('MIDI pitch-bend coalesces store updates (KI-26)', async () => {
    settingsStore.set({ detectionMode: 'midi', midiBendRange: 12 });
    await c.start('live');
    midi.send(0x90, 64, 100);
    let n = 0;
    const unsub = liveStore.subscribe(() => { n++; });
    for (let i = 0; i < 1000; i++) midi.send(0xe0, 0x00, 0x50);
    midi.send(0xe0, 0x00, 0x60);
    expect(n).toBeLessThanOrEqual(2);
    await new Promise((r) => setTimeout(r, MIDI_BEND_FLUSH_MS + 30));
    expect(n).toBeLessThanOrEqual(3);
    unsub();
    expect(notes()[0].cents).toBeCloseTo(600, 0);
  });

  it('MIDI disconnection releases notes and reports; reconnection resumes', async () => {
    settingsStore.set({ detectionMode: 'midi' });
    await c.start('live');
    midi.send(0x90, 64, 100);
    midi.onDisconnected?.('Fake MIDI guitar');
    expect(notes()).toHaveLength(0);
    expect(liveStore.get().input.phase).toBe('error');
    expect(liveStore.get().error).toMatch(/disconnected/);
    midi.onReconnected?.('Fake MIDI guitar');
    expect(liveStore.get().input.phase).toBe('running');
  });

  it('switching from microphone to MIDI releases the microphone and stuck notes', async () => {
    await c.start('live');
    const eng = FakeEngine.all[0];
    eng.onEvents?.([{ type: 'noteOn', midi: 57, freq: 220, time: 1, velocity: 0.5, confidence: 0.9, articulation: 'picked', estimated: false }]);
    expect(notes()).toHaveLength(1);
    settingsStore.set({ detectionMode: 'midi' });
    await new Promise((r) => setTimeout(r, 0));
    expect(eng.stopped).toBe(true);
    expect(notes()).toHaveLength(0);
    expect(liveStore.get().input.input).toBe('midi');
  });

  it('Stop during a slow start: the late engine is shut down and never goes live', async () => {
    slow = true;
    const p = c.start('live');
    await new Promise((r) => setTimeout(r, 0));
    const eng = FakeEngine.all[0];
    await c.stop();
    eng.release!();
    await p;
    expect(eng.stopped).toBe(true);
    expect(liveStore.get().input.phase).toBe('idle');
    expect(liveStore.get().listening).toBe(false);
  });

  it('device switch during a start: only the newest engine survives', async () => {
    slow = true;
    const p1 = c.start('live');
    await new Promise((r) => setTimeout(r, 0));
    slow = false;
    const p2 = c.start('live');
    FakeEngine.all[0].release!();
    await Promise.all([p1, p2]);
    expect(FakeEngine.all).toHaveLength(2);
    expect(FakeEngine.all[0].stopped).toBe(true);
    expect(FakeEngine.all[1].stopped).toBe(false);
    expect(liveStore.get().input.phase).toBe('running');
    // a late frame from the superseded engine is ignored
    FakeEngine.all[0].onEvents?.([{ type: 'noteOn', midi: 50, freq: 146.8, time: 1, velocity: 0.5, confidence: 0.9, articulation: 'picked', estimated: false }]);
    expect(notes()).toHaveLength(0);
  });

  it('polyphonic notes keep the detector salience instead of a fixed 0.6', async () => {
    settingsStore.set({ detectionMode: 'poly' });
    await c.start('live');
    const poly: PolyNote[] = [
      { midi: 45, salience: 1, strength: 3.2, support: 3 },
      { midi: 52, salience: 0.41, strength: 1.3, support: 2 },
    ];
    FakeEngine.all[0].frame({ poly });
    const byMidi = Object.fromEntries(notes().map((n) => [n.midi, n]));
    expect(byMidi[45].confidence).toBe(1);
    expect(byMidi[52].confidence).toBeCloseTo(0.41);
    expect(byMidi[52].detection).toEqual({ kind: 'poly-salience', salience: 0.41, strength: 1.3, support: 2 });
    expect(notes().some((n) => n.confidence === 0.6)).toBe(false);
  });

  it('switching mono → poly while running releases stale notes and reconfigures', async () => {
    await c.start('live');
    const eng = FakeEngine.all[0];
    eng.onEvents?.([{ type: 'noteOn', midi: 57, freq: 220, time: 1, velocity: 0.5, confidence: 0.9, articulation: 'picked', estimated: false }]);
    settingsStore.set({ detectionMode: 'poly' });
    expect(notes()).toHaveLength(0);
    expect(eng.configured.some((p) => p.mode === 'poly')).toBe(true);
    expect(liveStore.get().input.detection).toBe('poly');
  });

  it('a tuning change pushes the new instrument range to the running engine', async () => {
    await c.start('live');
    const eng = FakeEngine.all[0];
    expect(eng.cfg.range?.minMidi).toBe(40);
    settingsStore.set({ tuning: [36, 43, 48, 53, 57, 62] }); // Drop C
    const patch = eng.configured.find((p) => p.range);
    expect(patch?.range?.minMidi).toBe(36);
  });

  it('changing the noise gate does not release a sustained note', async () => {
    await c.start('live');
    const eng = FakeEngine.all[0];
    eng.onEvents?.([{ type: 'noteOn', midi: 57, freq: 220, time: 1, velocity: 0.5, confidence: 0.9, articulation: 'picked', estimated: false }]);
    settingsStore.set({ gateDb: -45 });
    expect(eng.configured.at(-1)).toEqual({ gateDb: -45 });
    expect(notes()).toHaveLength(1);
  });

  it('audio velocity is an RMS estimate, kept separate from detection confidence (tab too)', async () => {
    await c.start('live');
    FakeEngine.all[0].onEvents?.([{ type: 'noteOn', midi: 57, freq: 220, time: 1, velocity: 0.33, confidence: 0.92, articulation: 'picked', estimated: false }]);
    const n = notes()[0];
    expect(n.velocity).toBe(0.33);
    expect(n.velocityEstimated).toBe(true);
    expect(n.confidence).toBe(0.92);
    const t = liveStore.get().tab.at(-1)!;
    expect(t.velocity).toBe(0.33);
    expect(t.detectionConfidence).toBe(0.92);
    expect(t.source).toBe('live');
    expect(t.audioTime).toBe(1);
  });

  it('a technique heard in the audio goes into the tab marked as an estimate (KI-11)', async () => {
    await c.start('live');
    FakeEngine.all[0].onEvents?.([
      { type: 'noteOn', midi: 57, freq: 220, time: 1, velocity: 0.5, confidence: 0.9, articulation: 'picked', estimated: false },
      { type: 'noteOn', midi: 59, freq: 247, time: 1.2, velocity: 0.5, confidence: 0.9, articulation: 'hammer-on', estimated: true },
    ]);
    const [picked, hammer] = liveStore.get().tab.slice(-2);
    expect(picked.articulationEstimated).toBeUndefined();
    expect(hammer).toMatchObject({ articulation: 'hammer-on', articulationEstimated: true });
  });

  it('a fatal engine fault restarts the engine, then gives up with an error instead of claiming "Listening"', async () => {
    await c.start('live');
    for (let i = 0; i < 3; i++) {
      const eng = FakeEngine.all.at(-1)!;
      eng.onFault?.({ kind: 'stalled', message: 'Audio analysis stopped responding.', fatal: true });
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(FakeEngine.all).toHaveLength(3); // initial + 2 recoveries
    expect(liveStore.get().input.phase).toBe('error');
    expect(liveStore.get().listening).toBe(false);
    expect(liveStore.get().error).toMatch(/Automatic recovery failed/);
  });

  it('a fatal fault during start does not auto-restart (KI-24)', async () => {
    slow = true;
    liveStore.set((l) => ({ diag: { ...l.diag, recoveries: 0 } }));
    const starting = c.start('live');
    await new Promise((r) => setTimeout(r, 0));
    expect(FakeEngine.all).toHaveLength(1);
    expect(liveStore.get().input.phase).toBe('initializing');
    const eng = FakeEngine.all[0];
    eng.onFault?.({ kind: 'worker-error', message: 'Audio analysis failed to start: init', fatal: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(FakeEngine.all).toHaveLength(1);
    expect(liveStore.get().diag.recoveries).toBe(0);
    eng.fail = new Error('Audio analysis failed to start: init');
    eng.release!();
    await starting;
    expect(FakeEngine.all).toHaveLength(1);
    expect(liveStore.get().input.phase).toBe('error');
    expect(liveStore.get().listening).toBe(false);
    expect(liveStore.get().diag.recoveries).toBe(0);
    expect(liveStore.get().error).toMatch(/failed to start/);
  });

  it('audio device loss stops the engine, clears notes and reports', async () => {
    await c.start('live');
    const eng = FakeEngine.all[0];
    eng.onEvents?.([{ type: 'noteOn', midi: 57, freq: 220, time: 1, velocity: 0.5, confidence: 0.9, articulation: 'picked', estimated: false }]);
    eng.onDeviceLost?.();
    expect(eng.stopped).toBe(true);
    expect(notes()).toHaveLength(0);
    expect(liveStore.get().input.phase).toBe('error');
    expect(liveStore.get().listening).toBe(false);
  });

  it('never keeps two active copies of the same audio note', async () => {
    await c.start('live');
    const on = { type: 'noteOn' as const, midi: 57, freq: 220, time: 1, velocity: 0.5, confidence: 0.9, articulation: 'picked' as const, estimated: false };
    FakeEngine.all[0].onEvents?.([on, { ...on, time: 1.2 }]);
    expect(notes()).toHaveLength(1);
  });

  it('simulation clicks are refused while live input runs', async () => {
    settingsStore.set({ detectionMode: 'midi' });
    await c.start('live');
    await c.pluckPosition(0, 5);
    expect(FakeEngine.all).toHaveLength(0);
    expect(c.tone).toBeNull();
  });
});
