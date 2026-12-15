import { createStore, useStore } from '../store/createStore';
import { annotate, chordIndexAt, removeAt, timelineFromProgression, type TimelineChord } from './ChordTimeline';
import { estimateChords } from './ChordEstimator';

/**
 * Local backing-track player (Phase 6, §27).
 *
 * The track plays through its own <audio> element straight to the speakers. It is
 * never connected to the guitar analysis graph, so with a direct guitar input (USB
 * interface, DI) it cannot reach the detector. With a microphone the speakers can
 * still be heard by the mic; the UI asks for headphones in that case.
 */
export interface BackingState {
  name: string | null;
  duration: number;
  time: number;
  playing: boolean;
  rate: number;
  volume: number;
  loop: boolean;
  /** A–B loop points (s); null = whole track */
  loopRange: [number, number] | null;
  bpm: number;
  beatsPerChord: number;
  offset: number;
  timeline: TimelineChord[];
  /** index into timeline of the chord sounding now (-1 = none) */
  index: number;
  estimating: boolean;
  error: string | null;
}

const INITIAL: BackingState = {
  name: null, duration: 0, time: 0, playing: false, rate: 1, volume: 0.8, loop: false, loopRange: null,
  bpm: 90, beatsPerChord: 4, offset: 0, timeline: [], index: -1, estimating: false, error: null,
};

export const backingStore = createStore<BackingState>({ ...INITIAL });
export const useBacking = <S,>(sel: (s: BackingState) => S) => useStore(backingStore, sel);

class BackingController {
  private el: HTMLAudioElement | null = null;
  private url: string | null = null;
  private file: Blob | null = null;
  private raf = 0;
  private lastTimePush = 0;

  get element(): HTMLAudioElement | null { return this.el; }

  async load(file: File | Blob, name = (file as File).name ?? 'track'): Promise<void> {
    this.unload();
    const el = new Audio();
    el.preload = 'auto';
    (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true; // slow down without changing pitch
    this.url = URL.createObjectURL(file);
    this.file = file;
    el.src = this.url;
    el.volume = backingStore.get().volume;
    el.playbackRate = backingStore.get().rate;
    el.addEventListener('ended', () => { if (!backingStore.get().loop) this.pause(); });
    el.addEventListener('error', () => backingStore.set({ error: 'This file cannot be decoded by the browser.', playing: false }));
    this.el = el;
    backingStore.set({ name, error: null, time: 0, index: -1, timeline: [], loopRange: null });
    await new Promise<void>((resolve, reject) => {
      el.addEventListener('loadedmetadata', () => resolve(), { once: true });
      el.addEventListener('error', () => reject(new Error('decode')), { once: true });
    }).catch(() => undefined);
    backingStore.set({ duration: Number.isFinite(el.duration) ? el.duration : 0 });
  }

  unload(): void {
    this.pause();
    if (this.el) { this.el.removeAttribute('src'); this.el.load(); }
    if (this.url) URL.revokeObjectURL(this.url);
    this.el = null; this.url = null; this.file = null;
    backingStore.set({ name: null, duration: 0, time: 0, index: -1, timeline: [], loopRange: null, error: null });
  }

  async play(): Promise<void> {
    if (!this.el) return;
    try {
      await this.el.play();
      backingStore.set({ playing: true, error: null });
      this.tick();
    } catch (e) {
      backingStore.set({ playing: false, error: `Playback was blocked: ${(e as Error).message}` });
    }
  }

  pause(): void {
    this.el?.pause();
    cancelAnimationFrame(this.raf);
    backingStore.set({ playing: false });
    this.sync(true);
  }

  seek(t: number): void {
    if (!this.el) return;
    this.el.currentTime = Math.max(0, Math.min(t, backingStore.get().duration || t));
    this.sync(true);
  }

  setRate(rate: number): void {
    const r = Math.max(0.25, Math.min(2, rate));
    if (this.el) this.el.playbackRate = r;
    backingStore.set({ rate: r });
  }

  setVolume(v: number): void {
    const x = Math.max(0, Math.min(1, v));
    if (this.el) this.el.volume = x;
    backingStore.set({ volume: x });
  }

  setLoop(loop: boolean, range: [number, number] | null = backingStore.get().loopRange): void {
    if (this.el) this.el.loop = loop && !range;
    backingStore.set({ loop, loopRange: range && range[1] > range[0] + 0.2 ? range : null });
  }

  /** Builds the chord timeline from a progression at the given tempo. */
  useProgression(progression: { rootPc: number; typeId: string }[], bpm: number, beatsPerChord: number, offset: number): void {
    const s = backingStore.get();
    backingStore.set({ bpm, beatsPerChord, offset, timeline: timelineFromProgression(progression, bpm, beatsPerChord, offset, s.duration) });
    this.sync(true);
  }

  /** Manual chord annotation at the current playback position (or a given time). */
  annotate(rootPc: number, typeId: string, t = backingStore.get().time): void {
    backingStore.set((s) => ({ timeline: annotate(s.timeline, { t, rootPc, typeId }) }));
    this.sync(true);
  }

  removeChord(index: number): void {
    backingStore.set((s) => ({ timeline: removeAt(s.timeline, index) }));
    this.sync(true);
  }

  clearTimeline(): void {
    backingStore.set({ timeline: [], index: -1 });
  }

  /** EXPERIMENTAL: estimate the chords of the loaded file (major/minor triads only). */
  async estimate(): Promise<void> {
    if (!this.file) return;
    backingStore.set({ estimating: true, error: null });
    try {
      const data = await this.file.arrayBuffer();
      const ctx = new OfflineAudioContext(1, 1, 44100);
      const buf = await ctx.decodeAudioData(data);
      const mono = new Float32Array(buf.length);
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const ch = buf.getChannelData(c);
        for (let i = 0; i < ch.length; i++) mono[i] += ch[i] / buf.numberOfChannels;
      }
      const timeline = await estimateChords(mono, buf.sampleRate, { yieldEvery: () => new Promise((r) => setTimeout(r, 0)) });
      backingStore.set({ timeline, estimating: false });
      this.sync(true);
    } catch (e) {
      backingStore.set({ estimating: false, error: `Chord estimation failed: ${(e as Error).message}` });
    }
  }

  private tick = () => {
    this.sync(false);
    if (backingStore.get().playing) this.raf = requestAnimationFrame(this.tick);
  };

  private sync(force: boolean): void {
    const el = this.el;
    if (!el) return;
    const s = backingStore.get();
    let t = el.currentTime;
    if (s.loop && s.loopRange && t >= s.loopRange[1]) {
      el.currentTime = s.loopRange[0];
      t = s.loopRange[0];
    }
    const index = chordIndexAt(s.timeline, t);
    const now = performance.now();
    if (force || index !== s.index || now - this.lastTimePush > 100) {
      this.lastTimePush = now;
      backingStore.set({ time: t, index });
    }
  }
}

export const backing = new BackingController();
