import type { TrackName, TrackState } from './StemMixer';
import { trackGains } from './StemMixer';

/**
 * Shared transport for the original song and its stems (Web Audio).
 *
 * Every track is an AudioBufferSourceNode started at the SAME AudioContext time with
 * the same offset, so all tracks run on one sample clock and cannot drift apart (unlike
 * several <audio> elements). Mute / solo / volume / pan change gain and panner nodes
 * only; seeking or looping restarts all sources together. Buffers are decoded lazily,
 * the first time a track becomes audible, to keep memory down on long songs.
 */
export type BufferLoader = (name: TrackName) => Promise<ArrayBuffer>;

interface Chain { gain: GainNode; pan: StereoPannerNode; src: AudioBufferSourceNode | null }

export class StemPlayer {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buffers = new Map<TrackName, AudioBuffer>();
  private loading = new Map<TrackName, Promise<AudioBuffer>>();
  private chains = new Map<TrackName, Chain>();
  private tracks: TrackState[] = [];
  private startCtxTime = 0;
  private startOffset = 0;
  private pausedAt = 0;
  private loopRange: [number, number] | null = null;
  private volume = 1;
  /** dropped in-flight loads after dispose / a new song (KI-21) */
  private gen = 0;
  private endTimer: ReturnType<typeof setTimeout> | null = null;
  private aux: { buffer: AudioBuffer; gain: GainNode; src: AudioBufferSourceNode | null } | null = null;
  private auxGain = 0;
  private readonly loader: BufferLoader;
  playing = false;
  duration = 0;
  onLoadingChange?: (names: TrackName[]) => void;
  onEnded?: () => void;

  constructor(loader: BufferLoader) { this.loader = loader; }

  private ensureCtx(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'playback' });
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  get loadedTracks(): TrackName[] { return [...this.buffers.keys()]; }

  /** Already-decoded buffer, or null if this track has not been heard yet. */
  getBuffer(name: TrackName): AudioBuffer | undefined { return this.buffers.get(name); }

  async ensureLoaded(name: TrackName): Promise<AudioBuffer> { return this.load(name); }

  async decodeBytes(bytes: ArrayBuffer): Promise<AudioBuffer> {
    return this.ensureCtx().decodeAudioData(bytes);
  }

  /**
   * Extra buffer (generated TAB audio) on the same clock as the stems. Gain 0 = silent
   * but ready; null removes it. Seeking / looping restarts it with the stems.
   */
  setAux(buffer: AudioBuffer | null, gain = 0): void {
    if (this.aux?.src) { try { this.aux.src.stop(); } catch { /* already stopped */ } this.aux.src.disconnect(); this.aux.src = null; }
    if (!buffer) { this.aux = null; this.auxGain = 0; return; }
    const ctx = this.ensureCtx();
    if (!this.aux) {
      const g = ctx.createGain();
      g.connect(this.master!);
      this.aux = { buffer, gain: g, src: null };
    } else {
      this.aux.buffer = buffer;
    }
    this.auxGain = gain;
    this.aux.gain.gain.value = gain;
    if (this.playing) this.restart(this.position());
  }

  setAuxGain(gain: number): void {
    this.auxGain = gain;
    if (this.aux && this.ctx) this.aux.gain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.01);
  }

  private async load(name: TrackName): Promise<AudioBuffer> {
    const have = this.buffers.get(name);
    if (have) return have;
    const g = this.gen;
    let p = this.loading.get(name);
    if (!p) {
      const ctx = this.ensureCtx();
      p = this.loader(name).then(async (ab) => {
        if (g !== this.gen) throw new DOMException('aborted', 'AbortError');
        const b = await ctx.decodeAudioData(ab);
        if (g !== this.gen) throw new DOMException('aborted', 'AbortError');
        this.buffers.set(name, b);
        this.duration = Math.max(this.duration, b.duration);
        return b;
      }).finally(() => { this.loading.delete(name); this.onLoadingChange?.([...this.loading.keys()]); });
      this.loading.set(name, p);
      this.onLoadingChange?.([...this.loading.keys()]);
    }
    return p;
  }

  private audible(): TrackName[] { return [...trackGains(this.tracks)].filter(([, g]) => g > 0).map(([n]) => n); }

  /** Update mixer state. Newly audible tracks are loaded and joined in sync. */
  async setTracks(tracks: TrackState[]): Promise<void> {
    this.tracks = tracks;
    this.applyGains();
    if (!this.playing) return;
    const missing = this.audible().filter((n) => !this.chains.get(n)?.src);
    if (missing.length) {
      await Promise.all(missing.map((n) => this.load(n)));
      if (this.playing) this.restart(this.position());
    }
  }

  private applyGains(): void {
    const g = trackGains(this.tracks);
    const ctx = this.ctx;
    for (const t of this.tracks) {
      const c = this.chains.get(t.name);
      if (!c || !ctx) continue;
      c.gain.gain.setTargetAtTime(g.get(t.name) ?? 0, ctx.currentTime, 0.01);
      c.pan.pan.setTargetAtTime(t.pan, ctx.currentTime, 0.01);
    }
  }

  setVolume(v: number): void { this.volume = v; if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.01); }

  setLoop(range: [number, number] | null): void {
    this.loopRange = range && range[1] - range[0] > 0.05 ? range : null;
    if (this.playing) this.restart(this.position());
  }

  position(): number {
    if (!this.playing || !this.ctx) return this.pausedAt;
    const raw = this.startOffset + (this.ctx.currentTime - this.startCtxTime);
    const l = this.loopRange;
    if (l && raw >= l[1]) return l[0] + ((raw - l[0]) % (l[1] - l[0]));
    return Math.min(raw, this.duration);
  }

  async play(from?: number): Promise<void> {
    const ctx = this.ensureCtx();
    if (ctx.state === 'suspended') await ctx.resume();
    await Promise.all(this.audible().map((n) => this.load(n)));
    this.restart(from ?? this.pausedAt);
  }

  private stopSources(): void {
    if (this.endTimer) { clearTimeout(this.endTimer); this.endTimer = null; }
    for (const c of this.chains.values()) {
      if (c.src) { c.src.onended = null; try { c.src.stop(); } catch { /* already stopped */ } c.src.disconnect(); c.src = null; }
    }
    if (this.aux?.src) { try { this.aux.src.stop(); } catch { /* already stopped */ } this.aux.src.disconnect(); this.aux.src = null; }
  }

  private restart(offset: number): void {
    const ctx = this.ensureCtx();
    this.stopSources();
    let at = Math.max(0, Math.min(offset, this.duration));
    const l = this.loopRange;
    if (l && (at < l[0] || at >= l[1])) at = l[0];
    const when = ctx.currentTime + 0.03; // one shared start time for every track
    const g = trackGains(this.tracks);
    for (const t of this.tracks) {
      const buf = this.buffers.get(t.name);
      if (!buf) continue;
      let c = this.chains.get(t.name);
      if (!c) {
        const gain = ctx.createGain();
        const pan = ctx.createStereoPanner();
        gain.connect(pan).connect(this.master!);
        c = { gain, pan, src: null };
        this.chains.set(t.name, c);
      }
      c.gain.gain.value = g.get(t.name) ?? 0;
      c.pan.pan.value = t.pan;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      if (l) { src.loop = true; src.loopStart = l[0]; src.loopEnd = l[1]; }
      src.connect(c.gain);
      src.start(when, at);
      c.src = src;
    }
    if (this.aux) {
      this.aux.gain.gain.value = this.auxGain;
      const src = ctx.createBufferSource();
      src.buffer = this.aux.buffer;
      if (l) { src.loop = true; src.loopStart = l[0]; src.loopEnd = l[1]; }
      src.connect(this.aux.gain);
      src.start(when, at);
      this.aux.src = src;
    }
    this.startCtxTime = when;
    this.startOffset = at;
    this.playing = true;
    if (!l && this.duration > 0) {
      const left = Math.max(0, this.duration - at);
      this.endTimer = setTimeout(() => {
        if (!this.playing) return;
        this.stopSources();
        this.playing = false;
        this.pausedAt = this.duration;
        this.onEnded?.();
      }, (left + 0.05) * 1000);
    }
  }

  pause(): void { this.pausedAt = this.position(); this.stopSources(); this.playing = false; }
  stop(): void { this.stopSources(); this.playing = false; this.pausedAt = this.loopRange ? this.loopRange[0] : 0; }

  seek(t: number): void {
    const x = Math.max(0, Math.min(t, this.duration || t));
    if (this.playing) this.restart(x); else this.pausedAt = x;
  }

  /** Release every buffer and the audio context (new song / page cleanup). */
  async dispose(): Promise<void> {
    this.gen++;
    this.stopSources();
    this.playing = false;
    this.buffers.clear();
    this.loading.clear();
    this.chains.clear();
    this.aux = null;
    this.auxGain = 0;
    this.pausedAt = 0;
    this.duration = 0;
    const c = this.ctx;
    this.ctx = null;
    this.master = null;
    if (c) await c.close().catch(() => undefined);
  }
}
