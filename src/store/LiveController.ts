import { AudioEngine, EngineAbortedError, type EngineConfig, type EngineFault, type FrameMessage } from '../audio/AudioEngine';
import { currentVisionContext } from '../vision/VisionController';
import type { NoteEvent, NoteOnEvent } from '../audio/NoteTracker';
import type { PolyNote } from '../audio/PolyphonicDetector';
import type { FusedNote } from '../audio/HybridFusion';
import { rangeFor, sameRange } from '../audio/InstrumentRange';
import { trackerFor } from '../audio/DetectionProfiles';
import { NoteTracker } from '../audio/NoteTracker';
import { describeMicError, listInputDevices, queryMicPermission } from '../audio/AudioInputManager';
import { MidiEngine, type MidiNoteEvent } from '../midi/MidiEngine';
import { PositionService } from '../guitar/PositionService';
import { PositionPreferences } from '../guitar/PositionPreferences';
import { TimbreModel } from '../guitar/TimbreModel';
import { solveFingering } from '../guitar/ChordFingering';
import type { EstimatorContext } from '../guitar/PositionEstimator';
import { ContourRecorder, contourTechnique } from '../guitar/PitchContour';
import { TechniqueDetector } from '../guitar/TechniqueDetector';
import { patternPositions } from '../guitar/FretboardModel';
import { tabPositions } from '../guitar/FretboardMapper';
import { midiToNoteName, midiToFreq } from '../utils/FrequencyUtils';
import { liveStore, settingsStore, settingsHandSpan, settingsMaxFrets, EMPTY_DIAG, type ActiveNote, type DetectionInfo, type Settings, type Source, type HistoryItem } from './AppStore';
import { OverlayBridge } from './OverlayBridge';
import {
  acceptsNote, describeInputState, looksLikeUsbInterface, transition,
  type InputEvent, type InputKind, type InputState,
} from './InputStateMachine';

/** The parts of a MIDI engine the controller uses (lets tests inject a fake device). */
export type MidiPort = Pick<MidiEngine, 'init' | 'select' | 'detach' | 'dispose' | 'inputs' | 'attached'> & {
  channelMap: number[];
  bendRange: number;
  onEvent: MidiEngine['onEvent'];
  onInputsChanged: MidiEngine['onInputsChanged'];
  onDisconnected: MidiEngine['onDisconnected'];
  onReconnected: MidiEngine['onReconnected'];
};

/** Maximum automatic engine restarts per minute before giving up and showing the error. */
const MAX_RECOVERIES_PER_MIN = 2;
/** MIDI pitch-bend store flush interval (KI-26). High-rate bends go through `fast` first. */
export const MIDI_BEND_FLUSH_MS = 50;

/** High-rate values read by meters via requestAnimationFrame (no React re-render). */
export const fast = {
  rms: 0, peak: 0, clipping: false, gateOpen: false, freq: 0, cents: 0, clarity: 0, confidence: 0, midi: null as number | null,
  bendCents: 0, procMs: 0, frameTime: 0,
};

export interface PracticeNoteEvent {
  type: 'on' | 'off';
  midi: number;
  cents: number;
  freq: number;
  time: number; // performance.now() ms
  string?: number;
  fret?: number;
  /** string/fret came from the position estimator (not a per-string MIDI pickup) */
  estimated?: boolean;
  source: Source;
}

type Listener = (e: PracticeNoteEvent) => void;
type PitchListener = (t: number, freq: number, cents: number, midi: number | null) => void;

let nextId = 1;

class Controller {
  engine: AudioEngine | null = null;
  midi: MidiEngine | null = null;
  /** fretboard-position estimation (multi-hypothesis tracker or V1 greedy fallback) */
  positions = new PositionService(typeof window !== 'undefined' ? PositionPreferences.load() : new PositionPreferences());
  technique = new TechniqueDetector();
  /** pitch contour of each sounding single note (by note id), stored on its tab entry at note-off */
  private contours = new Map<number, ContourRecorder>();
  overlay = new OverlayBridge();
  private listeners = new Set<Listener>();
  private pitchListeners = new Set<PitchListener>();
  private lastDiag = 0;
  private lastTrackerPush = 0;
  private frameCount = 0;
  private fpsT0 = 0;
  private pendingTones: { midi: number; audioTime: number }[] = [];
  private polyActive = new Map<number, number>(); // midi → id
  private midiActive = new Map<string, number>(); // `${ch}:${note}` → id
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;
  private recoveryTimes: number[] = [];
  private midiBendTimer: ReturnType<typeof setTimeout> | null = null;
  private midiBendFlushAt = 0;
  private midiBendPending: { cents: number; channel: number } | null = null;
  private unsubscribeSettings: () => void;
  private lostDeviceId: string | null = null;
  private lastPolyPush = 0;
  private fusedAttack = new Map<number, number>(); // midi → attack id of the active fused note
  /** factories, replaceable in tests */
  engineFactory: (cfg: EngineConfig) => AudioEngine = (cfg) => new AudioEngine(cfg);
  midiFactory: ((channelMap: number[]) => MidiPort) | null = null;

  constructor() {
    this.unsubscribeSettings = settingsStore.subscribe(() => this.onSettings());
    const s0 = settingsStore.get();
    this.positions.configure(s0.positionEngine, s0.positionHypotheses, settingsHandSpan(s0));
    this.positions.region.confirmNotes = Math.max(1, Math.round(s0.focusNotes));
    liveStore.set({ learnedCorrections: this.positions.prefs.size, timbreSamples: this.timbre.samples.length });
    if (typeof window !== 'undefined') {
      this.cleanupTimer = setInterval(() => this.cleanupReleased(), 500);
      navigator.mediaDevices?.addEventListener?.('devicechange', () => void this.refreshDevices());
      void this.refreshPermission();
      this.overlay.onRequestState = () => this.broadcast();
      this.overlay.setBridge(s0.bridgeUrl || null);
      window.addEventListener('pagehide', this.onPageHide);
      window.addEventListener('pageshow', this.onPageShow);
    }
  }

  /** bfcache (`persisted`) must not dispose: stop listening and keep subscriptions (KI-25). */
  private onPageHide = (e: Event): void => {
    if ((e as PageTransitionEvent).persisted) void this.stop();
    else this.dispose();
  };

  private onPageShow = (e: Event): void => {
    if ((e as PageTransitionEvent).persisted) this.broadcast();
  };

  // ------------------------------------------------------------------ input state

  get inputState(): InputState {
    return liveStore.get().input;
  }

  private dispatch(e: InputEvent): InputState {
    const next = transition(liveStore.get().input, e);
    liveStore.set({ input: next, listening: next.phase === 'running', status: describeInputState(next) });
    return next;
  }

  private isCurrent(generation: number): boolean {
    return liveStore.get().input.generation === generation;
  }

  private audioKind(deviceId: string): InputKind {
    const devices = liveStore.get().devices;
    const dev = devices.find((d) => d.deviceId === (deviceId || 'default')) ?? (deviceId ? undefined : devices[0]);
    return dev && looksLikeUsbInterface(dev.label) ? 'usb-audio' : 'microphone';
  }

  // ------------------------------------------------------------------ lifecycle

  /**
   * Start an input. 'live' opens the audio input selected in settings — or, when the
   * detection mode is MIDI, the MIDI guitar only (no microphone permission needed).
   * A newer start or a stop supersedes a start that is still initialising.
   */
  async start(source: 'live' | 'simulation'): Promise<void> {
    const s = settingsStore.get();
    if (source === 'live' && s.detectionMode === 'midi') return this.startMidi();
    const input: InputKind = source === 'simulation' ? 'simulation' : this.audioKind(s.deviceId);
    const detection = s.detectionMode === 'midi' ? 'mono' : s.detectionMode;
    const st = this.dispatch({ type: 'START', input, detection });
    const gen = st.generation;
    liveStore.set({ status: source === 'live' ? 'Requesting microphone…' : 'Starting simulation…', error: null, source, polyNotes: [] });
    await this.teardownInputs();
    if (!this.isCurrent(gen)) return;

    const eng = this.engineFactory(this.engineConfig(s));
    this.engine = eng;
    eng.onFrame = (m) => this.isCurrent(gen) && this.onFrame(m, gen);
    eng.onEvents = (ev) => this.isCurrent(gen) && this.onNoteEvents(ev, 0, gen);
    eng.onDeviceLost = () => this.isCurrent(gen) && this.onAudioDeviceLost(gen);
    eng.onFault = (f) => this.isCurrent(gen) && this.onEngineFault(f, gen, source);
    eng.onContextState = (state) => this.isCurrent(gen) && this.onContextState(state);
    eng.onChannelInfo = (c) => this.isCurrent(gen) && liveStore.set({ channelInfo: { ...c } });
    eng.onWindowSize = (n) => this.isCurrent(gen) && liveStore.set((l) => ({ diag: { ...l.diag, effectiveWindow: n, windowLatencyMs: eng.sampleRate ? (n / eng.sampleRate) * 1000 : 0 } }));
    try {
      await eng.start(source === 'live' ? 'microphone' : 'simulation');
    } catch (e) {
      if (this.engine === eng) this.engine = null;
      await eng.stop().catch(() => undefined);
      if (!this.isCurrent(gen) || e instanceof EngineAbortedError) return;
      const msg = source === 'live' && (e as DOMException)?.name ? describeMicError(e) : `${source === 'live' ? 'Audio' : 'Simulation'} failed to start: ${(e as Error).message}`;
      this.dispatch({ type: 'FAIL', generation: gen, error: msg });
      liveStore.set({ status: 'Stopped', error: msg });
      if ((e as DOMException)?.name === 'NotAllowedError') liveStore.set({ permission: 'denied' });
      return;
    }
    if (!this.isCurrent(gen)) {
      // superseded while starting (device switch, double click, Stop pressed)
      if (this.engine === eng) this.engine = null;
      await eng.stop();
      return;
    }
    if (eng.tone) eng.tone.onSchedule = (t) => this.pendingTones.push({ midi: t.midi, audioTime: t.audioTime });
    this.resetPositions();
    const range = rangeFor({ tuning: s.tuning, fretCount: s.fretCount, capo: s.capo, a4: s.a4 });
    const win = eng.windowSize || s.bufferSize;
    liveStore.set({
      source,
      diag: {
        ...EMPTY_DIAG, sampleRate: eng.sampleRate, bufferSize: s.bufferSize, hop: eng.hop, baseLatencyMs: eng.baseLatency * 1000,
        windowLatencyMs: eng.sampleRate ? (win / eng.sampleRate) * 1000 : 0, effectiveWindow: win, rangeMinMidi: range.minMidi, rangeMaxMidi: range.maxMidi,
        contextState: eng.contextState, recoveries: liveStore.get().diag.recoveries, capture: eng.captureKind,
      },
      sessionStart: liveStore.get().sessionStart ?? performance.now(),
    });
    if (source === 'live') {
      liveStore.set({ permission: 'granted' });
      await this.refreshDevices();
      if (!this.isCurrent(gen)) return;
      const kind = this.audioKind(s.deviceId);
      if (kind === 'usb-audio' || kind === 'microphone') this.dispatch({ type: 'SET_INPUT_KIND', input: kind });
    }
    this.lostDeviceId = null;
    this.dispatch({ type: 'READY', generation: gen });
  }

  /** MIDI-only operation: never opens the microphone. */
  async startMidi(): Promise<void> {
    const s = settingsStore.get();
    const gen = this.dispatch({ type: 'START', input: 'midi', detection: 'midi' }).generation;
    liveStore.set({ source: 'midi', error: null, polyNotes: [] });
    await this.teardownInputs();
    if (!this.isCurrent(gen)) return;
    try {
      await this.ensureMidi();
    } catch (e) {
      if (!this.isCurrent(gen)) return;
      const msg = (e as Error).message;
      this.dispatch({ type: 'FAIL', generation: gen, error: msg });
      liveStore.set({ error: msg });
      return;
    }
    if (!this.isCurrent(gen) || !this.midi) return;
    this.midi.bendRange = s.midiBendRange;
    if (!this.midi.select(s.midiInputId)) {
      const msg = 'No MIDI input found. Connect a MIDI guitar or pickup, then press Start again.';
      this.dispatch({ type: 'FAIL', generation: gen, error: msg });
      liveStore.set({ error: msg, midiStatus: 'No MIDI inputs found' });
      return;
    }
    this.resetPositions();
    liveStore.set({ midiStatus: 'Connected', sessionStart: liveStore.get().sessionStart ?? performance.now() });
    this.dispatch({ type: 'READY', generation: gen });
  }

  /** Stop whatever input is active. Safe to call at any time, including during a start. */
  async stop(updateStatus = true): Promise<void> {
    const st = this.dispatch({ type: 'STOP' });
    const gen = st.generation;
    await this.teardownInputs();
    if (!this.isCurrent(gen)) return;
    this.dispatch({ type: 'STOPPED', generation: gen });
    if (updateStatus) liveStore.set({ listening: false, status: 'Stopped', tracker: NoteTracker.emptyState(), technique: null, polyNotes: [], channelInfo: { count: 0, active: 0 } });
  }

  /** Stops the audio engine, detaches MIDI and releases every sounding note. */
  private async teardownInputs(): Promise<void> {
    const eng = this.engine;
    this.engine = null;
    this.midi?.detach();
    if (this.midiBendTimer) clearTimeout(this.midiBendTimer);
    this.midiBendTimer = null;
    this.midiBendPending = null;
    this.releaseAll();
    this.pendingTones = [];
    Object.assign(fast, { rms: 0, peak: 0, clipping: false, gateOpen: false, freq: 0, clarity: 0, confidence: 0, midi: null, bendCents: 0 });
    if (eng) await eng.stop();
  }

  // ------------------------------------------------------------------ failures and recovery

  private onAudioDeviceLost(gen: number): void {
    const dev = settingsStore.get().deviceId;
    this.lostDeviceId = dev;
    const eng = this.engine;
    this.engine = null;
    this.releaseAll();
    void eng?.stop();
    const msg = 'The audio input device was disconnected. Fretboard Live will resume when it is reconnected, or select another input and press Start Listening.';
    this.dispatch({ type: 'INPUT_LOST', generation: gen, error: msg });
    liveStore.set({ error: msg });
  }

  private onEngineFault(f: EngineFault, gen: number, source: 'live' | 'simulation'): void {
    // Start-up failures must surface through start()'s reject, not this recovery path (KI-24).
    if (liveStore.get().input.phase !== 'running') return;
    if (!f.fatal) {
      liveStore.set({ error: `${f.message} Detection continues.` });
      return;
    }
    const now = performance.now();
    this.recoveryTimes = this.recoveryTimes.filter((t) => now - t < 60_000);
    if (this.recoveryTimes.length < MAX_RECOVERIES_PER_MIN) {
      this.recoveryTimes.push(now);
      liveStore.set((l) => ({ error: `${f.message} Restarting the audio engine…`, diag: { ...l.diag, recoveries: l.diag.recoveries + 1 } }));
      void this.start(source).then(() => {
        if (liveStore.get().input.phase === 'running') liveStore.set({ error: null });
      });
      return;
    }
    const eng = this.engine;
    this.engine = null;
    this.releaseAll();
    void eng?.stop();
    const msg = `${f.message} Automatic recovery failed — press Start Listening to try again, or reload the page.`;
    this.dispatch({ type: 'FAIL', generation: gen, error: msg });
    liveStore.set({ error: msg });
  }

  private onContextState(state: string): void {
    liveStore.set((l) => ({ diag: { ...l.diag, contextState: state } }));
    const st = liveStore.get().input;
    if (st.phase !== 'running') return;
    if (state === 'suspended' || state === 'interrupted') {
      this.releaseAll();
      liveStore.set({ status: 'Audio paused by the browser — press Resume audio', listening: false });
    } else if (state === 'running') {
      liveStore.set({ status: describeInputState(st), listening: true });
    }
  }

  /** User gesture: resume a suspended AudioContext. */
  async resumeAudio(): Promise<void> {
    await this.engine?.resume();
  }

  get micActive(): boolean {
    return !!this.engine?.micActive;
  }

  async refreshDevices(): Promise<void> {
    try {
      const devices = await listInputDevices();
      liveStore.set({ devices });
      // automatic recovery: the lost device (or, for "system default", any input) is back
      const st = liveStore.get().input;
      if (this.lostDeviceId !== null && st.phase === 'error' && (st.input === 'microphone' || st.input === 'usb-audio')) {
        const back = this.lostDeviceId ? devices.some((d) => d.deviceId === this.lostDeviceId) : devices.length > 0;
        if (back) {
          this.lostDeviceId = null;
          void this.start('live');
        }
      }
    } catch {
      /* ignore */
    }
  }

  async refreshPermission(): Promise<void> {
    liveStore.set({ permission: await queryMicPermission() });
  }

  private engineConfig(s: Settings): EngineConfig {
    return {
      deviceId: s.deviceId, bufferSize: s.bufferSize, algorithm: s.algorithm, gateDb: s.gateDb, clarityThreshold: s.clarityThreshold,
      a4: s.a4, mode: s.detectionMode === 'midi' ? 'mono' : s.detectionMode, inputGainDb: s.inputGainDb, highPassHz: s.highPassHz, lowPassHz: s.lowPassHz,
      range: rangeFor({ tuning: s.tuning, fretCount: s.fretCount, capo: s.capo, a4: s.a4 }), channel: s.inputChannel,
      tracker: trackerFor(s.detectionProfile, s.customTracker),
    };
  }

  private prevSettings: Settings = settingsStore.get();
  private onSettings(): void {
    const s = settingsStore.get();
    const p = this.prevSettings;
    this.prevSettings = s;
    if (s.positionEngine !== p.positionEngine || s.positionHypotheses !== p.positionHypotheses || s.handSpanLimit !== p.handSpanLimit || s.handSpanFrets !== p.handSpanFrets || s.handSpanStrictness !== p.handSpanStrictness) this.positions.configure(s.positionEngine, s.positionHypotheses, settingsHandSpan(s));
    if (s.regionLock !== p.regionLock) this.updateRegion(s, false);
    if (s.focusNotes !== p.focusNotes) this.positions.region.confirmNotes = Math.max(1, Math.round(s.focusNotes));
    if (s.bridgeUrl !== p.bridgeUrl && typeof window !== 'undefined') this.overlay.setBridge(s.bridgeUrl || null);
    const st = liveStore.get().input;
    const active = st.phase === 'running' || st.phase === 'initializing' || st.phase === 'error';

    // detection-mode changes that change the input itself
    if (s.detectionMode !== p.detectionMode && active && st.input) {
      if (s.detectionMode === 'midi' && st.input !== 'midi') {
        // audio/simulation → MIDI: release the microphone, listen to MIDI only
        if (st.input === 'simulation') void this.stop();
        else void this.startMidi();
        this.broadcast();
        return;
      }
      if (s.detectionMode !== 'midi' && st.input === 'midi') {
        // MIDI → audio: stop MIDI; never open the microphone without a Start press
        void this.stop().then(() => liveStore.set({ status: 'Stopped — press Start Listening to use audio detection' }));
        this.broadcast();
        return;
      }
    }

    // idle + switched to MIDI: list the MIDI inputs (MIDI access only, never the microphone)
    if (s.detectionMode === 'midi' && p.detectionMode !== 'midi' && !active && typeof window !== 'undefined') void this.connectMidi();

    if (this.engine) {
      const patch: Partial<EngineConfig> = {};
      const full = this.engineConfig(s);
      const prevFull = this.engineConfig(p);
      for (const key of Object.keys(full) as (keyof EngineConfig)[]) {
        if (key === 'range') {
          if (!sameRange(full.range!, prevFull.range!)) patch.range = full.range;
        } else if (key === 'tracker') {
          if (JSON.stringify(full.tracker) !== JSON.stringify(prevFull.tracker)) patch.tracker = full.tracker;
        } else if (full[key] !== prevFull[key]) (patch as Record<string, unknown>)[key] = full[key];
      }
      if (patch.deviceId !== undefined && liveStore.get().source === 'live') {
        void this.start('live');
        return;
      }
      if (Object.keys(patch).length) {
        this.engine.configure(patch);
        if (patch.bufferSize) liveStore.set((l) => ({ diag: { ...l.diag, bufferSize: s.bufferSize } }));
        if (patch.range) liveStore.set((l) => ({ diag: { ...l.diag, rangeMinMidi: patch.range!.minMidi, rangeMaxMidi: patch.range!.maxMidi } }));
        // a new detector / reference / range invalidates every sounding note and stale poly state
        if (patch.mode !== undefined || patch.range !== undefined || patch.a4 !== undefined) {
          this.releaseAll();
          liveStore.set({ polyNotes: [], tracker: NoteTracker.emptyState() });
        }
        if (patch.mode !== undefined && patch.mode !== 'midi') this.dispatch({ type: 'SET_DETECTION', detection: patch.mode });
      }
    }
    if (this.midi) {
      if (s.midiChannelMap !== p.midiChannelMap) this.midi.channelMap = s.midiChannelMap;
      if (s.midiBendRange !== p.midiBendRange) this.midi.bendRange = s.midiBendRange;
      if (s.midiInputId !== p.midiInputId && st.input === 'midi' && st.phase === 'running') {
        this.releaseAll();
        this.midi.select(s.midiInputId);
      }
    }
    this.broadcast();
  }

  // ------------------------------------------------------------------ audio frames

  private onFrame({ frame, arrivalAudioTime }: FrameMessage, gen: number): void {
    const now = performance.now();
    const st = liveStore.get().input;
    const origin = st.input === 'simulation' ? 'simulation' : 'audio';
    if (!acceptsNote(st, origin, gen)) return; // stopped, paused, superseded or MIDI mode
    Object.assign(fast, {
      rms: frame.rms, peak: frame.peak, clipping: frame.clipping, gateOpen: frame.gateOpen, clarity: frame.clarity,
      freq: frame.tracker.freq, cents: frame.tracker.cents, confidence: frame.tracker.confidence, midi: frame.tracker.activeMidi,
      bendCents: frame.tracker.bendCents, procMs: frame.procMs, frameTime: frame.time,
    });
    this.frameCount++;
    const mode = st.detection;
    if (mode === 'mono') this.onNoteEvents(frame.events, arrivalAudioTime, gen);
    else if (mode === 'poly' && frame.poly) this.onPoly(frame.poly, frame);
    else if (mode === 'auto' && frame.fused) this.onFused(frame.fused, frame);

    if (frame.tracker.activeMidi !== null && mode === 'mono') {
      const tech = this.technique.update(frame.time, frame.tracker.cents);
      const held = liveStore.get().activeNotes.find((a) => a.source !== 'midi' && a.midi === frame.tracker.activeMidi);
      if (held) {
        let rec = this.contours.get(held.id);
        if (!rec) { rec = new ContourRecorder(frame.time); this.contours.set(held.id, rec); }
        rec.push(frame.time, frame.tracker.cents);
      }
      this.pitchListeners.forEach((l) => l(now, frame.tracker.freq, frame.tracker.cents, frame.tracker.activeMidi));
      if (now - this.lastTrackerPush > 50) {
        this.lastTrackerPush = now;
        const active = liveStore.get().activeNotes;
        const updated = active.map((a) => (a.source !== 'midi' && a.midi === frame.tracker.activeMidi
          ? { ...a, freq: frame.tracker.freq, cents: frame.tracker.cents, confidence: frame.tracker.confidence, detection: { ...a.detection, kind: 'mono-pitch' as const, pitchConfidence: frame.tracker.confidence } }
          : a));
        liveStore.set({ tracker: frame.tracker, technique: tech, activeNotes: updated, noteDurationMs: (frame.time - frame.tracker.onsetTime) * 1000 });
      }
    } else if (now - this.lastTrackerPush > 100 && liveStore.get().tracker.activeMidi !== null) {
      this.lastTrackerPush = now;
      liveStore.set({ tracker: frame.tracker });
    }

    if (now - this.lastDiag > 100) {
      const dt = (now - (this.fpsT0 || now)) / 1000;
      const fps = dt > 0 ? this.frameCount / dt : 0;
      this.frameCount = 0;
      this.fpsT0 = now;
      this.lastDiag = now;
      liveStore.set((l) => ({
        diag: {
          ...l.diag, rms: frame.rms, peak: frame.peak, clipping: frame.clipping, gateOpen: frame.gateOpen, rawFreq: frame.rawFreq,
          clarity: frame.clarity, octaveCorrected: frame.octaveCorrected, procMs: frame.procMs, polyMs: frame.polyMs || l.diag.polyMs,
          pipelineMs: Math.max(0, (arrivalAudioTime - frame.time) * 1000), framesPerSec: fps, effectiveWindow: frame.windowSize ?? l.diag.effectiveWindow,
        },
      }));
    }
  }

  private onNoteEvents(events: NoteEvent[], arrivalAudioTime: number, gen: number): void {
    const st = liveStore.get().input;
    // note-offs are always honoured (they can only remove notes); note-ons need the active audio input
    const canAdd = acceptsNote(st, st.input === 'simulation' ? 'simulation' : 'audio', gen) && st.detection === 'mono';
    for (const ev of events) {
      if (ev.type === 'noteOn' && !canAdd) continue;
      if (ev.type === 'noteOn') this.noteOn(ev, arrivalAudioTime);
      else this.noteOffMidi(ev.midi, 'audio');
    }
  }

  private noteOn(ev: NoteOnEvent, arrivalAudioTime: number): void {
    const s = settingsStore.get();
    const source: Source = liveStore.get().source;
    // release any other audio note (monophonic)
    for (const a of liveStore.get().activeNotes) if (a.source !== 'midi') this.noteOffById(a.id);
    // measured detection latency against the simulation's scheduled pluck time
    if (source === 'simulation' && arrivalAudioTime > 0) {
      const i = this.pendingTones.findIndex((t) => t.midi === ev.midi && arrivalAudioTime - t.audioTime < 1);
      if (i >= 0) {
        const ms = (arrivalAudioTime - this.pendingTones[i].audioTime) * 1000;
        liveStore.set((l) => ({ diag: { ...l.diag, measuredDetectMs: ms } }));
      }
      this.pendingTones = this.pendingTones.filter((t) => arrivalAudioTime - t.audioTime < 2);
    }
    const legato = ev.articulation !== 'picked';
    const note = this.makeNote(ev.midi, ev.freq, source, ev.confidence, undefined, legato, ev.time, false, ev.timbre ?? null);
    note.detection = { kind: 'mono-pitch', clarity: ev.confidence, pitchConfidence: ev.confidence };
    note.velocity = ev.velocity;
    note.velocityEstimated = true;
    note.audioTime = ev.time;
    this.technique.noteOn(ev.midi, ev.time, ev.articulation, ev.estimated);
    this.addActive(note, ev.articulation);
    void s;
  }

  /**
   * Polyphonic frame → note set. Each note keeps the detector's own evidence
   * (relative salience, absolute strength, temporal support) instead of a fixed value.
   */
  private onPoly(notes: PolyNote[], frame: { time: number }): void {
    const byMidi = new Map(notes.map((n) => [n.midi, n]));
    for (const [m, id] of this.polyActive) if (!byMidi.has(m)) {
      this.noteOffById(id);
      this.polyActive.delete(m);
    }
    const src = liveStore.get().source;
    for (const pn of notes) if (!this.polyActive.has(pn.midi)) {
      const n = this.makeNote(pn.midi, midiToFreq(pn.midi, settingsStore.get().a4), src, pn.salience, undefined, false, frame.time, true);
      n.detection = polyDetection(pn);
      n.audioTime = frame.time;
      this.polyActive.set(pn.midi, n.id);
      this.addActive(n, 'picked');
    }
    // keep the evidence of sustained notes current (throttled: React need not see every hop)
    const now = performance.now();
    if (now - this.lastPolyPush > 100) {
      this.lastPolyPush = now;
      const ids = new Map([...this.polyActive].map(([m, id]) => [id, byMidi.get(m)]));
      const active = liveStore.get().activeNotes;
      if (active.some((a) => ids.get(a.id) && Math.abs(ids.get(a.id)!.salience - a.confidence) > 0.02)) {
        liveStore.set({ activeNotes: active.map((a) => { const pn = ids.get(a.id); return pn ? { ...a, confidence: pn.salience, detection: polyDetection(pn) } : a; }) });
      }
    }
    const midis = notes.map((n) => n.midi);
    const prev = liveStore.get().polyNotes;
    if (prev.length !== midis.length || prev.some((m, i) => m !== midis[i])) liveStore.set({ polyNotes: midis });
    this.updateChordShape();
  }

  /** Hybrid (auto) mode: the worker already fused mono + poly into one note set. */
  private onFused(notes: FusedNote[], frame: { time: number }): void {
    const byMidi = new Map(notes.map((n) => [n.midi, n]));
    for (const [m, id] of this.polyActive) if (!byMidi.has(m) || this.fusedAttack.get(m) !== byMidi.get(m)!.attack) {
      // gone, or re-attacked (a re-pick of the same pitch is a new note)
      this.noteOffById(id);
      this.polyActive.delete(m);
      this.fusedAttack.delete(m);
    }
    const src = liveStore.get().source;
    for (const fn of notes) if (!this.polyActive.has(fn.midi)) {
      const n = this.makeNote(fn.midi, midiToFreq(fn.midi, settingsStore.get().a4), src, fn.strength, undefined, false, frame.time, fn.origin === 'poly');
      n.detection = { kind: 'fused', origin: fn.origin, provisional: fn.provisional };
      n.audioTime = frame.time;
      this.polyActive.set(fn.midi, n.id);
      this.fusedAttack.set(fn.midi, fn.attack);
      this.addActive(n, 'picked');
    }
    // a provisional note confirmed by the polyphonic detector: update its evidence
    const active = liveStore.get().activeNotes;
    if (active.some((a) => { const f = byMidi.get(a.midi); return f && a.detection?.kind === 'fused' && a.detection.provisional !== f.provisional; })) {
      liveStore.set({ activeNotes: active.map((a) => { const f = byMidi.get(a.midi); return f && a.detection?.kind === 'fused' ? { ...a, confidence: f.strength, detection: { ...a.detection, provisional: f.provisional } } : a; }) });
    }
    const midis = notes.map((n) => n.midi);
    const prev = liveStore.get().polyNotes;
    if (prev.length !== midis.length || prev.some((m, i) => m !== midis[i])) liveStore.set({ polyNotes: midis });
    this.updateChordShape();
  }

  private lastShapeKey = '';

  /**
   * Place the current simultaneous audio notes as one playable chord shape (Phase 4 solver)
   * instead of note by note. The shape is an estimate; MIDI string data and user
   * corrections always win. Reports ambiguity instead of inventing an impossible shape.
   */
  private updateChordShape(): void {
    const ids = new Set(this.polyActive.values());
    const l = liveStore.get();
    const notes = l.activeNotes.filter((a) => ids.has(a.id) && a.string === undefined);
    const key = notes.map((n) => n.midi).sort((a, b) => a - b).join(',');
    if (key === this.lastShapeKey) return;
    this.lastShapeKey = key;
    if (notes.length < 2) {
      if (l.chordShape) liveStore.set({ chordShape: null });
      return;
    }
    const s = settingsStore.get();
    const res = solveFingering(notes.map((n) => n.midi), { tuning: s.tuning, fretCount: s.fretCount, capo: s.capo, hand: this.positions.hand, maxFrets: settingsMaxFrets(s) });
    const best = res.fingerings[0];
    if (!best) {
      liveStore.set({ chordShape: { shape: null, fingers: 0, barre: null, weight: 0, ambiguous: true, reason: res.reason ?? 'no playable fingering', alternatives: 0 } });
      return;
    }
    const posOf = new Map(best.positions.map((p) => [p.midi, p]));
    const altsOf = (midi: number) => res.fingerings.slice(1).map((f) => ({ p: f.positions.find((q) => q.midi === midi)!, w: f.weight }))
      .filter((a, i, arr) => a.p && !(a.p.string === posOf.get(midi)?.string) && arr.findIndex((b) => b.p?.string === a.p.string) === i)
      .map((a) => ({ string: a.p.string, fret: a.p.fret, probability: a.w }));
    const byId = new Map(notes.map((n) => [n.id, posOf.get(n.midi)]));
    liveStore.set((st) => ({
      activeNotes: st.activeNotes.map((a) => {
        const p = byId.get(a.id);
        return p ? { ...a, estimate: { string: p.string, fret: p.fret, probability: best.weight, alternatives: altsOf(a.midi) } } : a;
      }),
      tab: st.tab.map((t) => {
        const p = byId.get(t.id);
        return p && !t.confirmed && !t.edited ? { ...t, string: p.string, fret: p.fret, positionScore: best.weight } : t;
      }),
      history: st.history.map((h) => {
        const p = byId.get(h.id);
        return p && h.estimated ? { ...h, string: p.string, fret: p.fret } : h;
      }),
      chordShape: { shape: best.shape, fingers: best.fingers, barre: best.barre, weight: best.weight, ambiguous: res.ambiguous, alternatives: res.fingerings.length - 1 },
    }));
  }

  // ------------------------------------------------------------------ MIDI

  /** Create and initialise MIDI access once (no input is attached until MIDI input is started). */
  private async ensureMidi(): Promise<MidiPort> {
    if (this.midi) return this.midi;
    const s = settingsStore.get();
    if (!this.midiFactory && !MidiEngine.supported) throw new Error('Web MIDI is not available in this browser (use Chrome or Edge). Audio detection still works.');
    const m = this.midiFactory ? this.midiFactory(s.midiChannelMap) : new MidiEngine(s.midiChannelMap);
    const inputs = await m.init();
    m.bendRange = s.midiBendRange;
    m.onInputsChanged = (i) => liveStore.set({ midiInputs: i });
    m.onEvent = (e) => this.onMidi(e);
    m.onDisconnected = (name) => this.onMidiDisconnected(name);
    m.onReconnected = (name) => this.onMidiReconnected(name);
    this.midi = m as MidiEngine;
    liveStore.set({ midiAvailable: true, midiInputs: inputs });
    return m;
  }

  /** Settings → "Connect MIDI": request access and list inputs. Notes only flow once MIDI input is started. */
  async connectMidi(): Promise<void> {
    try {
      const m = await this.ensureMidi();
      const n = m.inputs().length;
      liveStore.set({ midiStatus: n ? `${n} input${n > 1 ? 's' : ''} available` : 'No MIDI inputs found — connect a MIDI guitar' });
    } catch (e) {
      liveStore.set({ midiAvailable: false, midiStatus: (e as Error).message });
    }
  }

  private onMidiDisconnected(name: string): void {
    const st = liveStore.get().input;
    liveStore.set({ midiStatus: `Disconnected: ${name}` });
    if (st.input !== 'midi' || st.phase !== 'running') return;
    this.releaseAll();
    const msg = `MIDI device "${name}" was disconnected. Fretboard Live will resume when it is reconnected.`;
    this.dispatch({ type: 'INPUT_LOST', generation: st.generation, error: msg });
    liveStore.set({ error: msg });
  }

  private onMidiReconnected(name: string): void {
    const st = liveStore.get().input;
    liveStore.set({ midiStatus: 'Connected' });
    if (st.input !== 'midi' || st.phase !== 'error') return;
    this.dispatch({ type: 'INPUT_RESTORED', generation: st.generation });
    liveStore.set({ error: null, status: `MIDI detection · reconnected to ${name}` });
  }

  /** Coalesce MIDI pitch-bend into one store update + overlay broadcast (KI-26). */
  private flushMidiBend(): void {
    const pending = this.midiBendPending;
    if (!pending) return;
    this.midiBendPending = null;
    this.midiBendFlushAt = performance.now();
    const { cents, channel } = pending;
    const ids = new Set([...this.midiActive].filter(([k]) => k.startsWith(`${channel}:`)).map(([, id]) => id));
    const t = this.technique.update(performance.now() / 1000, cents);
    liveStore.set((l) => ({
      activeNotes: l.activeNotes.map((a) => (a.source === 'midi' && ids.has(a.id) ? { ...a, cents } : a)),
      technique: t,
    }));
    this.broadcast();
  }

  /** Public for tests: route one MIDI message through the same gate as live input. */
  onMidi(e: MidiNoteEvent): void {
    const st = liveStore.get().input;
    const s = settingsStore.get();
    if (e.type === 'noteOff' || e.type === 'allNotesOff') {
      // removals are always safe
      if (e.type === 'noteOff') {
        const key = `${e.channel}:${e.note}`;
        const id = this.midiActive.get(key);
        if (id) this.noteOffById(id);
        this.midiActive.delete(key);
      } else {
        for (const [key, id] of [...this.midiActive]) if (key.startsWith(`${e.channel}:`)) {
          this.noteOffById(id);
          this.midiActive.delete(key);
        }
      }
      return;
    }
    if (!acceptsNote(st, 'midi', st.generation)) return; // MIDI is not the active input
    const key = `${e.channel}:${e.note}`;
    if (e.type === 'noteOn') {
      let string: number | undefined, fret: number | undefined;
      if (e.string !== null && e.string < s.tuning.length) {
        const f = e.note - s.tuning[e.string];
        if (f >= 0 && f <= s.fretCount) {
          string = e.string;
          fret = f;
        }
      }
      const prev = this.midiActive.get(key);
      if (prev) this.noteOffById(prev);
      // a string can only sound one note at a time
      if (string !== undefined) for (const a of liveStore.get().activeNotes) if (a.source === 'midi' && a.string === string) {
        this.noteOffById(a.id);
        for (const [k, id] of this.midiActive) if (id === a.id) this.midiActive.delete(k);
      }
      const n = this.makeNote(e.note, midiToFreq(e.note, s.a4), 'midi', 1, string !== undefined ? { string, fret: fret! } : undefined, false, performance.now() / 1000);
      n.detection = { kind: 'midi' };
      n.velocity = e.velocity;
      n.velocityEstimated = false;
      this.midiActive.set(key, n.id);
      this.addActive(n, 'picked');
    } else if (e.type === 'bend') {
      const cents = (e.bendSemis ?? 0) * 100;
      fast.bendCents = cents;
      fast.cents = cents;
      this.midiBendPending = { cents, channel: e.channel };
      const now = performance.now();
      if (now - this.midiBendFlushAt >= MIDI_BEND_FLUSH_MS) this.flushMidiBend();
      else if (!this.midiBendTimer) {
        this.midiBendTimer = setTimeout(() => {
          this.midiBendTimer = null;
          this.flushMidiBend();
        }, MIDI_BEND_FLUSH_MS - (now - this.midiBendFlushAt));
      }
    }
  }

  // ------------------------------------------------------------------ simulation helpers

  /** Virtual fretboard click: in simulation, play a synthetic pluck *through the detector*. */
  async pluckPosition(string: number, fret: number): Promise<void> {
    const s = settingsStore.get();
    const midi = s.tuning[string] + fret;
    if (!this.engine || liveStore.get().input.input !== 'simulation') {
      const st = liveStore.get().input;
      if (st.phase === 'running' || st.phase === 'initializing') return; // never inject notes while live detection is running (audio or MIDI)
      await this.start('simulation');
    }
    this.engine?.tone?.pluck(midi, { a4: s.a4 });
  }

  get tone() {
    return liveStore.get().input.input === 'simulation' ? this.engine?.tone ?? null : null;
  }

  // ------------------------------------------------------------------ note bookkeeping

  private positionContext(s: Settings): EstimatorContext {
    return {
      tuning: s.tuning, fretCount: s.fretCount, capo: s.capo,
      // a locked region, the chosen playing range, or else the visible part of the neck when the view is narrowed
      range: s.regionLock ?? (s.positionMode === 'range' ? s.playRange : s.viewRange[0] > 0 || s.viewRange[1] < s.fretCount ? s.viewRange : null),
      style: s.playingStyle, pattern: s.showScale ? patternPositions(s) ?? undefined : undefined,
      maxFrets: settingsMaxFrets(s),
    };
  }

  private updateRegion(s: Settings, openNote: boolean): void {
    const region = this.positions.updateRegion(s.fretCount, openNote, s.regionLock);
    const cur = liveStore.get().region;
    if (region && (!cur || cur.lo !== region.lo || cur.hi !== region.hi || cur.locked !== region.locked)) liveStore.set({ region });
  }

  /** Later notes revised earlier estimated positions: update the tablature and history (never user-corrected or MIDI-confirmed entries). */
  private applyRefinements(refined: { id: number; string: number; fret: number }[]): void {
    if (!refined.length) return;
    const byId = new Map(refined.map((r) => [r.id, r]));
    liveStore.set((l) => ({
      tab: l.tab.map((t) => {
        const r = byId.get(t.id);
        return r && !t.confirmed && !t.edited && (t.string !== r.string || t.fret !== r.fret) ? { ...t, string: r.string, fret: r.fret, refined: true } : t;
      }),
      history: l.history.map((h) => {
        const r = byId.get(h.id);
        return r && h.estimated ? { ...h, string: r.string, fret: r.fret } : h;
      }),
    }));
  }

  private resetPositions(): void {
    const s = settingsStore.get();
    this.positions.configure(s.positionEngine, s.positionHypotheses, settingsHandSpan(s));
    this.positions.reset();
    liveStore.set({ region: null, learnedCorrections: this.positions.prefs.size });
  }

  /** Hand centre estimate (fret) used by the improvisation panel. */
  get hand(): number | null {
    return this.positions.hand;
  }

  /**
   * The player corrected the position of a tablature note. Updates the tab entry,
   * re-anchors the position tracker, learns the preference (stored locally) and
   * applies any revisions of neighbouring estimated notes.
   */
  correctPosition(id: number, string: number, fret: number, learn = true): void {
    const s = settingsStore.get();
    const t = liveStore.get().tab.find((x) => x.id === id);
    if (!t || s.tuning[string] + fret !== t.midi) return;
    liveStore.set((l) => ({
      tab: l.tab.map((x) => (x.id === id ? { ...x, string, fret, edited: true } : x)),
      history: l.history.map((h) => (h.id === id ? { ...h, string, fret } : h)),
    }));
    const refined = this.positions.correct(id, t.midi, { string, fret }, t.audioTime ?? 0, s.capo, learn);
    this.applyRefinements(refined);
    liveStore.set({ learnedCorrections: this.positions.prefs.size });
  }

  /** EXPERIMENTAL string-timbre calibration (local only). */
  timbre = typeof window !== 'undefined' ? TimbreModel.load() : new TimbreModel();
  private timbreCapture: { midi: number; string: number } | null = null;

  /** The next detected note of `midi` is recorded as played on `string`. */
  captureTimbre(midi: number, string: number): void {
    this.timbreCapture = { midi, string };
    liveStore.set({ timbreCapture: { midi, string } });
  }

  clearTimbre(): void {
    this.timbre.clear();
    this.timbre.save();
    this.timbreCapture = null;
    liveStore.set({ timbreSamples: 0, timbreCapture: null });
  }

  /** Remove learned fingering preferences (local storage included). */
  clearLearnedPositions(): void {
    this.positions.prefs.clear();
    this.positions.prefs.save();
    liveStore.set({ learnedCorrections: 0 });
  }

  private makeNote(midi: number, freq: number, source: Source, confidence: number, exact: { string: number; fret: number } | undefined, legato: boolean, audioTime: number, poly = false, timbre: number[] | null = null): ActiveNote {
    const s = settingsStore.get();
    const note: ActiveNote = { id: nextId++, midi, freq, cents: 0, confidence, start: performance.now(), source, ...(exact ?? {}) };
    if (!exact && !poly) {
      if (timbre && this.timbreCapture && this.timbreCapture.midi === midi) {
        // calibration: this note was played on the prompted string
        this.timbre.add({ midi, string: this.timbreCapture.string, features: timbre });
        this.timbre.save();
        this.timbreCapture = null;
        liveStore.set({ timbreSamples: this.timbre.samples.length, timbreCapture: null });
      }
      const evidence = s.timbreEvidence && timbre ? this.timbre.evidence(midi, timbre, s.tuning.length) : null;
      const camera = currentVisionContext(s.capo);
      const est = this.positions.estimate(note.id, midi, { ...this.positionContext(s), ...(evidence ? { stringEvidence: evidence } : {}), ...(camera ?? {}) }, audioTime, legato);
      if (est.best) {
        note.estimate = {
          string: est.best.string, fret: est.best.fret, probability: est.best.probability,
          alternatives: est.alternatives.map((a) => ({ string: a.string, fret: a.fret, probability: a.probability })),
        };
      }
      this.applyRefinements(est.refined);
      this.updateRegion(s, est.best?.fret === s.capo);
    } else if (exact) {
      this.positions.exact(note.id, midi, exact, this.positionContext(s), audioTime);
      this.updateRegion(s, exact.fret === s.capo);
    }
    return note;
  }

  private addActive(n: ActiveNote, articulation: string): void {
    const s = settingsStore.get();
    // never two active copies of the same note from the same source (and string, for MIDI)
    for (const a of liveStore.get().activeNotes) {
      if (a.source === n.source && a.midi === n.midi && (n.source !== 'midi' || a.string === n.string)) this.noteOffById(a.id);
    }
    const l = liveStore.get();
    const pos = n.string !== undefined ? { string: n.string, fret: n.fret! } : n.estimate ? { string: n.estimate.string, fret: n.estimate.fret } : tabPositions(n.midi, { ...s, maxFrets: settingsMaxFrets(s) })[0];
    const heat = { ...l.heat };
    if (pos) heat[`${pos.string}:${pos.fret}`] = (heat[`${pos.string}:${pos.fret}`] ?? 0) + 1;
    const hist = [...l.pcHistogram];
    hist[((n.midi % 12) + 12) % 12] += 1;
    const item: HistoryItem = {
      id: n.id, midi: n.midi, name: midiToNoteName(n.midi), start: n.start, duration: 0, source: n.source,
      string: pos?.string, fret: pos?.fret, estimated: n.string === undefined, articulation,
    };
    const tabStart = l.tabStart ?? n.start;
    const tab = l.recording && pos
      ? [...l.tab, {
        id: n.id, midi: n.midi, string: pos.string, fret: pos.fret, start: (n.start - tabStart) / 1000, duration: 0, confirmed: n.string !== undefined, articulation,
        ...(articulation !== 'picked' && n.source !== 'midi' ? { articulationEstimated: true } : {}),
        velocity: n.velocity, velocityEstimated: n.velocityEstimated, detectionConfidence: n.confidence,
        positionScore: n.string === undefined ? n.estimate?.probability : undefined, audioTime: n.audioTime, source: n.source,
      }]
      : l.tab;
    liveStore.set({
      activeNotes: [...l.activeNotes, n], heat, pcHistogram: hist, history: [...l.history.slice(-499), item], tab: tab.slice(-2000),
      tabStart: l.recording ? tabStart : l.tabStart, sessionStart: l.sessionStart ?? performance.now(),
    });
    this.emit({ type: 'on', midi: n.midi, cents: n.cents, freq: n.freq, time: n.start, string: pos?.string, fret: pos?.fret, estimated: n.string === undefined, source: n.source });
    this.broadcast();
  }

  private noteOffMidi(midi: number, _from: string): void {
    const a = liveStore.get().activeNotes.find((x) => x.midi === midi && x.source !== 'midi');
    if (a) this.noteOffById(a.id);
    this.technique.noteOff();
    liveStore.set({ technique: this.technique.state, tracker: NoteTracker.emptyState() });
  }

  private noteOffById(id: number): void {
    const l = liveStore.get();
    const a = l.activeNotes.find((x) => x.id === id);
    if (!a) return;
    const end = performance.now();
    const dur = (end - a.start) / 1000;
    const pitchCents = this.contours.get(id)?.finish();
    this.contours.delete(id);
    const bendCents = pitchCents ? Math.max(...pitchCents) : 0;
    liveStore.set({
      activeNotes: l.activeNotes.filter((x) => x.id !== id),
      released: [...l.released.filter((r) => end - r.end < 3000).slice(-8), { ...a, end }],
      history: l.history.map((h) => (h.id === id ? { ...h, duration: dur } : h)),
      tab: l.tab.map((t) => (t.id === id ? { ...t, duration: dur, ...(pitchCents ? { pitchCents } : {}), ...(bendCents >= 30 ? { bendCents } : {}), ...(t.articulation === 'picked' && contourTechnique(pitchCents) ? { articulation: contourTechnique(pitchCents)!, articulationEstimated: true } : {}) } : t)),
    });
    this.emit({ type: 'off', midi: a.midi, cents: a.cents, freq: a.freq, time: end, source: a.source });
    this.broadcast();
  }

  releaseAll(): void {
    for (const a of liveStore.get().activeNotes) this.noteOffById(a.id);
    this.polyActive.clear();
    this.fusedAttack.clear();
    this.midiActive.clear();
    this.lastShapeKey = '';
    if (liveStore.get().activeNotes.length || liveStore.get().chordShape) liveStore.set({ activeNotes: [], chordShape: null });
    this.technique.noteOff();
  }

  private cleanupReleased(): void {
    const now = performance.now();
    const l = liveStore.get();
    const keepMs = Math.max(500, settingsStore.get().fadeSec * 1000);
    if (l.released.length && l.released.some((r) => now - r.end > keepMs)) {
      liveStore.set({ released: l.released.filter((r) => now - r.end <= keepMs) });
      this.broadcast();
    }
  }

  // ------------------------------------------------------------------ events for practice / overlay

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  subscribePitch(fn: PitchListener): () => void {
    this.pitchListeners.add(fn);
    return () => this.pitchListeners.delete(fn);
  }

  private emit(e: PracticeNoteEvent): void {
    this.listeners.forEach((l) => l(e));
  }

  broadcast(): void {
    const l = liveStore.get();
    this.overlay.listening = l.listening;
    this.overlay.send(settingsStore.get(), l.activeNotes, l.released);
  }

  resetSession(): void {
    this.resetPositions();
    liveStore.set({ history: [], tab: [], tabStart: null, heat: {}, pcHistogram: Array(12).fill(0), sessionStart: null, released: [] });
  }

  dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.onPageHide);
      window.removeEventListener('pageshow', this.onPageShow);
    }
    this.unsubscribeSettings();
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    this.cleanupTimer = null;
    void this.stop();
    this.midi?.dispose();
    this.overlay.close();
  }
}

function polyDetection(pn: PolyNote): DetectionInfo {
  return { kind: 'poly-salience', salience: pn.salience, strength: pn.strength, support: pn.support };
}

export { Controller };
export const controller = new Controller();
