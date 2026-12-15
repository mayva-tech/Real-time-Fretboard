import { AudioEngine, type EngineConfig, type FrameMessage } from '../audio/AudioEngine';
import type { NoteEvent, NoteOnEvent } from '../audio/NoteTracker';
import { NoteTracker } from '../audio/NoteTracker';
import { describeMicError, listInputDevices, queryMicPermission } from '../audio/AudioInputManager';
import { MidiEngine, type MidiNoteEvent } from '../midi/MidiEngine';
import { PositionEstimator } from '../guitar/PositionEstimator';
import { TechniqueDetector } from '../guitar/TechniqueDetector';
import { patternPositions } from '../guitar/FretboardModel';
import { positionsForMidi } from '../guitar/FretboardMapper';
import { midiToNoteName, midiToFreq } from '../utils/FrequencyUtils';
import { liveStore, settingsStore, EMPTY_DIAG, type ActiveNote, type Settings, type Source, type HistoryItem } from './AppStore';
import { OverlayBridge } from './OverlayBridge';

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
  source: Source;
}

type Listener = (e: PracticeNoteEvent) => void;
type PitchListener = (t: number, freq: number, cents: number, midi: number | null) => void;

let nextId = 1;

class Controller {
  engine: AudioEngine | null = null;
  midi: MidiEngine | null = null;
  estimator = new PositionEstimator();
  technique = new TechniqueDetector();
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
  private starting = false;

  constructor() {
    settingsStore.subscribe(() => this.onSettings());
    if (typeof window !== 'undefined') {
      this.cleanupTimer = setInterval(() => this.cleanupReleased(), 500);
      navigator.mediaDevices?.addEventListener?.('devicechange', () => void this.refreshDevices());
      void this.refreshPermission();
      this.overlay.onRequestState = () => this.broadcast();
    }
  }

  // ------------------------------------------------------------------ lifecycle

  async start(source: 'live' | 'simulation'): Promise<void> {
    if (this.starting) return;
    this.starting = true;
    const s = settingsStore.get();
    liveStore.set({ status: source === 'live' ? 'Requesting microphone…' : 'Starting simulation…', error: null });
    try {
      await this.stop(false);
      this.engine = new AudioEngine(this.engineConfig(s));
      this.engine.onFrame = (m) => this.onFrame(m);
      this.engine.onEvents = (ev) => this.onNoteEvents(ev, 0);
      this.engine.onDeviceLost = () => {
        void this.stop();
        liveStore.set({ error: 'The audio input device was disconnected. Select another input and press Start Listening.' });
      };
      await this.engine.start(source === 'live' ? 'microphone' : 'simulation');
      if (this.engine.tone) this.engine.tone.onSchedule = (t) => this.pendingTones.push({ midi: t.midi, audioTime: t.audioTime });
      this.estimator.reset();
      liveStore.set({
        listening: true, source, status: source === 'live' ? 'Listening' : 'SIMULATION — test tones only',
        diag: { ...EMPTY_DIAG, sampleRate: this.engine.sampleRate, bufferSize: s.bufferSize, hop: this.engine.hop, baseLatencyMs: this.engine.baseLatency * 1000, windowLatencyMs: (s.bufferSize / this.engine.sampleRate) * 1000 },
        sessionStart: liveStore.get().sessionStart ?? performance.now(),
      });
      if (source === 'live') {
        liveStore.set({ permission: 'granted' });
        await this.refreshDevices();
      }
    } catch (e) {
      const msg = source === 'live' ? describeMicError(e) : `Simulation failed to start: ${(e as Error).message}`;
      liveStore.set({ listening: false, status: 'Stopped', error: msg });
      if ((e as DOMException)?.name === 'NotAllowedError') liveStore.set({ permission: 'denied' });
      this.engine = null;
    } finally {
      this.starting = false;
    }
  }

  async stop(updateStatus = true): Promise<void> {
    const eng = this.engine;
    this.engine = null;
    if (eng) await eng.stop();
    this.releaseAll();
    Object.assign(fast, { rms: 0, peak: 0, clipping: false, gateOpen: false, freq: 0, clarity: 0, confidence: 0, midi: null });
    if (updateStatus) liveStore.set({ listening: false, status: 'Stopped', tracker: NoteTracker.emptyState(), technique: null, polyNotes: [] });
  }

  get micActive(): boolean {
    return !!this.engine?.micActive;
  }

  async refreshDevices(): Promise<void> {
    try {
      liveStore.set({ devices: await listInputDevices() });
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
    };
  }

  private prevSettings: Settings = settingsStore.get();
  private onSettings(): void {
    const s = settingsStore.get();
    const p = this.prevSettings;
    this.prevSettings = s;
    if (this.engine) {
      const patch: Partial<EngineConfig> = {};
      const full = this.engineConfig(s);
      const prevFull = this.engineConfig(p);
      for (const key of Object.keys(full) as (keyof EngineConfig)[]) if (full[key] !== prevFull[key]) (patch as Record<string, unknown>)[key] = full[key];
      if (patch.deviceId !== undefined && liveStore.get().source === 'live') {
        void this.start('live');
        return;
      }
      if (Object.keys(patch).length) {
        this.engine.configure(patch);
        if (patch.bufferSize) liveStore.set((l) => ({ diag: { ...l.diag, bufferSize: s.bufferSize, windowLatencyMs: (s.bufferSize / this.engine!.sampleRate) * 1000 } }));
        if (patch.mode !== undefined) this.releaseAll();
      }
    }
    if (this.midi && s.midiChannelMap !== p.midiChannelMap) this.midi.channelMap = s.midiChannelMap;
    if (s.detectionMode === 'midi' && p.detectionMode !== 'midi') void this.connectMidi();
    if (s.midiInputId !== p.midiInputId && this.midi) this.midi.select(s.midiInputId);
    this.broadcast();
  }

  // ------------------------------------------------------------------ audio frames

  private onFrame({ frame, arrivalAudioTime }: FrameMessage): void {
    const now = performance.now();
    Object.assign(fast, {
      rms: frame.rms, peak: frame.peak, clipping: frame.clipping, gateOpen: frame.gateOpen, clarity: frame.clarity,
      freq: frame.tracker.freq, cents: frame.tracker.cents, confidence: frame.tracker.confidence, midi: frame.tracker.activeMidi,
      bendCents: frame.tracker.bendCents, procMs: frame.procMs, frameTime: frame.time,
    });
    this.frameCount++;
    const mode = settingsStore.get().detectionMode;
    if (mode === 'mono') this.onNoteEvents(frame.events, arrivalAudioTime);
    else if (mode === 'poly' && frame.poly) this.onPoly(frame.poly.map((p) => p.midi), frame);

    if (frame.tracker.activeMidi !== null && mode === 'mono') {
      const tech = this.technique.update(frame.time, frame.tracker.cents);
      this.pitchListeners.forEach((l) => l(now, frame.tracker.freq, frame.tracker.cents, frame.tracker.activeMidi));
      if (now - this.lastTrackerPush > 50) {
        this.lastTrackerPush = now;
        const active = liveStore.get().activeNotes;
        const updated = active.map((a) => (a.source !== 'midi' && a.midi === frame.tracker.activeMidi ? { ...a, freq: frame.tracker.freq, cents: frame.tracker.cents, confidence: frame.tracker.confidence } : a));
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
          pipelineMs: Math.max(0, (arrivalAudioTime - frame.time) * 1000), framesPerSec: fps,
        },
      }));
    }
  }

  private onNoteEvents(events: NoteEvent[], arrivalAudioTime: number): void {
    for (const ev of events) {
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
    const note = this.makeNote(ev.midi, ev.freq, source, ev.confidence, undefined, legato, ev.time);
    this.technique.noteOn(ev.midi, ev.time, ev.articulation, ev.estimated);
    this.addActive(note, ev.articulation);
    void s;
  }

  private onPoly(midis: number[], frame: { time: number }): void {
    const set = new Set(midis);
    for (const [m, id] of this.polyActive) if (!set.has(m)) {
      this.noteOffById(id);
      this.polyActive.delete(m);
    }
    for (const m of midis) if (!this.polyActive.has(m)) {
      const n = this.makeNote(m, midiToFreq(m, settingsStore.get().a4), liveStore.get().source, 0.6, undefined, false, frame.time, true);
      this.polyActive.set(m, n.id);
      this.addActive(n, 'picked');
    }
    liveStore.set({ polyNotes: midis });
  }

  // ------------------------------------------------------------------ MIDI

  async connectMidi(): Promise<void> {
    const s = settingsStore.get();
    if (!MidiEngine.supported) {
      liveStore.set({ midiAvailable: false, midiStatus: 'Web MIDI is not available in this browser (use Chrome/Edge). Audio detection still works.' });
      return;
    }
    try {
      this.midi?.dispose();
      this.midi = new MidiEngine(s.midiChannelMap);
      const inputs = await this.midi.init();
      this.midi.onInputsChanged = (i) => liveStore.set({ midiInputs: i });
      this.midi.onEvent = (e) => this.onMidi(e);
      const ok = this.midi.select(s.midiInputId);
      liveStore.set({ midiAvailable: true, midiInputs: inputs, midiStatus: ok ? 'Connected' : 'No MIDI inputs found — connect a MIDI guitar' });
    } catch (e) {
      liveStore.set({ midiAvailable: false, midiStatus: `MIDI unavailable: ${(e as Error).message}` });
    }
  }

  private onMidi(e: MidiNoteEvent): void {
    const s = settingsStore.get();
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
      if (string !== undefined) for (const a of liveStore.get().activeNotes) if (a.source === 'midi' && a.string === string) this.noteOffById(a.id);
      const n = this.makeNote(e.note, midiToFreq(e.note, s.a4), 'midi', 1, string !== undefined ? { string, fret: fret! } : undefined, false, performance.now() / 1000);
      this.midiActive.set(key, n.id);
      this.addActive(n, 'picked');
    } else if (e.type === 'noteOff') {
      const id = this.midiActive.get(key);
      if (id) this.noteOffById(id);
      this.midiActive.delete(key);
    } else if (e.type === 'bend') {
      const cents = (e.bendSemis ?? 0) * 100;
      liveStore.set((l) => ({ activeNotes: l.activeNotes.map((a) => (a.source === 'midi' && (e.string === null || a.string === e.string) ? { ...a, cents } : a)) }));
      const t = this.technique.update(performance.now() / 1000, cents);
      liveStore.set({ technique: t });
    }
  }

  // ------------------------------------------------------------------ simulation helpers

  /** Virtual fretboard click: in simulation, play a synthetic pluck *through the detector*. */
  async pluckPosition(string: number, fret: number): Promise<void> {
    const s = settingsStore.get();
    const midi = s.tuning[string] + fret;
    if (!this.engine || liveStore.get().source !== 'simulation') {
      if (liveStore.get().listening) return; // never inject notes while live detection is running
      await this.start('simulation');
    }
    this.engine?.tone?.pluck(midi, { a4: s.a4 });
  }

  get tone() {
    return liveStore.get().source === 'simulation' ? this.engine?.tone ?? null : null;
  }

  // ------------------------------------------------------------------ note bookkeeping

  private makeNote(midi: number, freq: number, source: Source, confidence: number, exact: { string: number; fret: number } | undefined, legato: boolean, audioTime: number, poly = false): ActiveNote {
    const s = settingsStore.get();
    const note: ActiveNote = { id: nextId++, midi, freq, cents: 0, confidence, start: performance.now(), source, ...(exact ?? {}) };
    if (!exact && !poly) {
      const est = this.estimator.estimate(midi, {
        tuning: s.tuning, fretCount: s.fretCount, capo: s.capo,
        // the playing region, or else the visible part of the neck when the view is narrowed
        range: s.positionMode === 'range' ? s.playRange : s.viewRange[0] > 0 || s.viewRange[1] < s.fretCount ? s.viewRange : null,
        style: s.playingStyle, pattern: s.showScale ? patternPositions(s) ?? undefined : undefined,
      }, audioTime, legato);
      if (est.best) {
        this.estimator.commit(est.best, audioTime, s.capo);
        note.estimate = {
          string: est.best.string, fret: est.best.fret, probability: est.best.probability,
          alternatives: est.alternatives.map((a) => ({ string: a.string, fret: a.fret, probability: a.probability })),
        };
      }
    } else if (exact) {
      this.estimator.commit({ ...exact, midi }, audioTime, s.capo);
    }
    return note;
  }

  private addActive(n: ActiveNote, articulation: string): void {
    const s = settingsStore.get();
    const l = liveStore.get();
    const pos = n.string !== undefined ? { string: n.string, fret: n.fret! } : n.estimate ? { string: n.estimate.string, fret: n.estimate.fret } : positionsForMidi(n.midi, s)[0];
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
      ? [...l.tab, { id: n.id, midi: n.midi, string: pos.string, fret: pos.fret, start: (n.start - tabStart) / 1000, duration: 0, confirmed: n.string !== undefined, articulation, velocity: n.confidence }]
      : l.tab;
    liveStore.set({
      activeNotes: [...l.activeNotes, n], heat, pcHistogram: hist, history: [...l.history.slice(-499), item], tab: tab.slice(-2000),
      tabStart: l.recording ? tabStart : l.tabStart, sessionStart: l.sessionStart ?? performance.now(),
    });
    this.emit({ type: 'on', midi: n.midi, cents: n.cents, freq: n.freq, time: n.start, string: pos?.string, fret: pos?.fret, source: n.source });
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
    liveStore.set({
      activeNotes: l.activeNotes.filter((x) => x.id !== id),
      released: [...l.released.filter((r) => end - r.end < 3000).slice(-8), { ...a, end }],
      history: l.history.map((h) => (h.id === id ? { ...h, duration: dur } : h)),
      tab: l.tab.map((t) => (t.id === id ? { ...t, duration: dur } : t)),
    });
    this.emit({ type: 'off', midi: a.midi, cents: a.cents, freq: a.freq, time: end, source: a.source });
    this.broadcast();
  }

  releaseAll(): void {
    for (const a of liveStore.get().activeNotes) this.noteOffById(a.id);
    this.polyActive.clear();
    this.midiActive.clear();
  }

  private cleanupReleased(): void {
    const now = performance.now();
    const l = liveStore.get();
    if (l.released.length && l.released.some((r) => now - r.end > 3000)) {
      liveStore.set({ released: l.released.filter((r) => now - r.end <= 3000) });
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
    this.overlay.send(settingsStore.get(), l.activeNotes, l.released);
  }

  resetSession(): void {
    this.estimator.reset();
    liveStore.set({ history: [], tab: [], tabStart: null, heat: {}, pcHistogram: Array(12).fill(0), sessionStart: null, released: [] });
  }

  dispose(): void {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    void this.stop();
    this.midi?.dispose();
    this.overlay.close();
  }
}

export const controller = new Controller();
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => controller.dispose());
