import { createStore, useStore } from '../store/createStore';
import { download } from '../utils/download';
import {
  ACTIVE_STATUSES, BackendClient, BackendError, DEFAULT_BACKEND_URL,
  type BackendHealth, type DeviceInfo, type JobInfo, type ModelInfo, type StemView,
} from './BackendClient';
import { applyPreset, defaultTracks, matchPreset, type PresetId, type TrackName, type TrackState } from './StemMixer';
import { StemPlayer } from './StemPlayer';

/**
 * AI Song Studio state (V3 Milestone 1). Kept outside React so a running separation
 * survives page switches. Everything that needs the backend degrades to a clear
 * "browser-only mode" message when it is not running.
 */
export const ACCEPT = '.wav,.wave,.mp3,.flac,.m4a,.mp4,.aac,.ogg,.oga,.opus,.aif,.aiff,.aifc,audio/*';
const EXT = /\.(wave?|mp3|flac|m4a|mp4|aac|ogg|oga|opus|aiff?|aifc)$/i;
export const MAX_FILE_MB = 300;

export interface SongFile {
  name: string; size: number; type: string; file: File;
  /** null until probed; false when this browser cannot decode the format (the backend may) */
  browserDecodable: boolean | null;
  duration: number | null; sampleRate: number | null; channels: number | null;
}

export interface StudioState {
  backendUrl: string;
  backend: 'checking' | 'offline' | 'online' | 'unpaired';
  health: BackendHealth | null;
  backendError: string | null;
  models: ModelInfo[];
  diskFree: number | null;
  devices: DeviceInfo[];
  model: string; quality: string; device: string;
  song: SongFile | null;
  upload: number | null;
  job: JobInfo | null;
  views: Partial<Record<TrackName, StemView>>;
  tracks: TrackState[];
  preset: PresetId;
  loadingTracks: TrackName[];
  error: string | null;
}

const LS = 'fretboard.studio';
const saved = (() => {
  try { return JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem(LS)) || '{}') as Partial<StudioState>; } catch { return {}; }
})();

export const studioStore = createStore<StudioState>({
  backendUrl: saved.backendUrl ?? DEFAULT_BACKEND_URL, backend: 'checking', health: null, backendError: null,
  models: [], diskFree: null, devices: [], model: saved.model ?? 'htdemucs_6s', quality: saved.quality ?? 'balanced', device: saved.device ?? 'auto',
  song: null, upload: null, job: null, views: {}, tracks: [], preset: 'original', loadingTracks: [], error: null,
}, (s) => {
  if (typeof localStorage !== 'undefined') localStorage.setItem(LS, JSON.stringify({ backendUrl: s.backendUrl, model: s.model, quality: s.quality, device: s.device }));
});
export const useStudio = <S,>(sel: (s: StudioState) => S) => useStore(studioStore, sel);

let client = new BackendClient(studioStore.get().backendUrl);
let follow: AbortController | null = null;
let modelPoll: ReturnType<typeof setInterval> | null = null;

export const player = new StemPlayer(async (name) => {
  const s = studioStore.get();
  if (name === 'original') {
    if (!s.song) throw new Error('No song loaded');
    return s.song.file.arrayBuffer();
  }
  if (!s.job) throw new Error('No separation');
  return (await client.stem(s.job.id, name)).arrayBuffer();
});
player.onLoadingChange = (names) => studioStore.set({ loadingTracks: names });

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function setBackendUrl(url: string): void {
  studioStore.set({ backendUrl: url.trim() || DEFAULT_BACKEND_URL });
  client = new BackendClient(studioStore.get().backendUrl);
  void checkBackend();
}

/** Probe the backend; on success pair and load models and devices. Never throws. */
export async function checkBackend(): Promise<void> {
  studioStore.set({ backend: 'checking', backendError: null });
  try {
    const health = await client.health();
    studioStore.set({ health });
  } catch {
    studioStore.set({ backend: 'offline', health: null, backendError: null });
    return;
  }
  try {
    await refreshModels();
    studioStore.set({ backend: 'online' });
  } catch (e) {
    studioStore.set({ backend: 'unpaired', backendError: msg(e) });
  }
}

export async function refreshModels(): Promise<void> {
  const [m, d] = await Promise.all([client.models(), client.devices()]);
  const s = studioStore.get();
  const devOk = s.device === 'auto' || d.devices.some((x) => x.id === s.device);
  studioStore.set({ models: m.models, diskFree: m.disk_free_bytes, devices: d.devices, device: devOk ? s.device : 'auto' });
  const busy = m.models.some((x) => x.download?.status === 'downloading');
  if (busy && !modelPoll) modelPoll = setInterval(() => { void refreshModels().catch(() => undefined); }, 1000);
  if (!busy && modelPoll) { clearInterval(modelPoll); modelPoll = null; }
}

export async function downloadModel(id: string): Promise<void> {
  try { await client.downloadModel(id); await refreshModels(); } catch (e) { studioStore.set({ error: msg(e) }); }
}
export async function cancelModelDownload(id: string): Promise<void> {
  try { await client.cancelModelDownload(id); await refreshModels(); } catch (e) { studioStore.set({ error: msg(e) }); }
}
export async function deleteModel(id: string): Promise<void> {
  try { await client.deleteModel(id); await refreshModels(); } catch (e) { studioStore.set({ error: msg(e) }); }
}

export function setOptions(p: Partial<Pick<StudioState, 'model' | 'quality' | 'device'>>): void { studioStore.set(p); }

/** Validate a file before anything is uploaded. Returns an error message or null. */
export function validateFile(f: { name: string; size: number; type: string }): string | null {
  if (!EXT.test(f.name) && !f.type.startsWith('audio/')) return 'This does not look like an audio file. Use WAV, MP3, FLAC, M4A, AAC, OGG or AIFF.';
  if (f.size === 0) return 'The file is empty.';
  if (f.size > MAX_FILE_MB * 1024 * 1024) return `The file is larger than ${MAX_FILE_MB} MB.`;
  return null;
}

export async function openSong(file: File): Promise<void> {
  const err = validateFile(file);
  if (err) { studioStore.set({ error: err }); return; }
  follow?.abort();
  await player.dispose();
  studioStore.set({
    song: { name: file.name, size: file.size, type: file.type, file, browserDecodable: null, duration: null, sampleRate: null, channels: null },
    job: null, views: {}, tracks: defaultTracks(['original']), preset: 'original', error: null, upload: null,
  });
  await player.setTracks(studioStore.get().tracks);
  // read metadata in the browser when it can decode the format (the backend can decode more)
  try {
    const ctx = new OfflineAudioContext(1, 1, 44100);
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const sr = await nativeRate(file);
    studioStore.set((s) => (s.song?.file === file ? { song: { ...s.song, browserDecodable: true, duration: buf.duration, channels: buf.numberOfChannels, sampleRate: sr } } : {}));
  } catch {
    studioStore.set((s) => (s.song?.file === file ? { song: { ...s.song, browserDecodable: false } } : {}));
  }
}

/** The file's own sample rate for WAV/FLAC headers (decodeAudioData resamples, so it cannot tell). */
async function nativeRate(file: File): Promise<number | null> {
  const h = new DataView(await file.slice(0, 64).arrayBuffer());
  const tag = (o: number) => String.fromCharCode(h.getUint8(o), h.getUint8(o + 1), h.getUint8(o + 2), h.getUint8(o + 3));
  try {
    if (tag(0) === 'RIFF' && tag(8) === 'WAVE' && tag(12) === 'fmt ') return h.getUint32(24, true);
    if (tag(0) === 'fLaC') return (h.getUint32(18) >>> 12) & 0xfffff;
  } catch { /* short file */ }
  return null;
}

export async function separate(): Promise<void> {
  const s = studioStore.get();
  if (!s.song || s.backend !== 'online') return;
  if (s.job && ACTIVE_STATUSES.includes(s.job.status)) return;
  studioStore.set({ error: null, upload: 0, job: null, views: {} });
  try {
    const job = await client.createJob(s.song.file, s.song.name, { model: s.model, quality: s.quality, device: s.device }, (p) => studioStore.set({ upload: p }));
    studioStore.set({ job, upload: null });
    follow = new AbortController();
    const final = await client.follow(job.id, (j) => { if (studioStore.get().job?.id === j.id) studioStore.set({ job: j }); }, follow.signal);
    if (final.status === 'done') await loadResults(final);
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
    studioStore.set({ upload: null, error: e instanceof BackendError && e.status === 0 ? e.message : `Separation failed: ${msg(e)}` });
  }
}

async function loadResults(job: JobInfo): Promise<void> {
  const names = ['original', ...job.stems.map((x) => x.name)] as TrackName[];
  const views: Partial<Record<TrackName, StemView>> = {};
  await Promise.all(names.map(async (n) => { try { views[n] = await client.view(job.id, n); } catch { /* waveform missing: track still plays */ } }));
  const tracks = defaultTracks(names);
  studioStore.set({ views, tracks, preset: matchPreset(tracks) });
  await player.setTracks(tracks);
}

export async function cancelSeparation(): Promise<void> {
  const j = studioStore.get().job;
  if (!j) return;
  try { studioStore.set({ job: await client.cancelJob(j.id) }); } catch (e) { studioStore.set({ error: msg(e) }); }
}

export async function retrySeparation(): Promise<void> {
  studioStore.set({ job: null });
  await separate();
}

export function setTrack(name: TrackName, patch: Partial<TrackState>): void {
  const tracks = studioStore.get().tracks.map((t) => (t.name === name ? { ...t, ...patch } : t));
  studioStore.set({ tracks, preset: matchPreset(tracks) });
  void player.setTracks(tracks).catch((e) => studioStore.set({ error: `Could not load the ${name} track: ${msg(e)}` }));
}

export function choosePreset(id: PresetId): void {
  const tracks = applyPreset(studioStore.get().tracks, id);
  studioStore.set({ tracks, preset: id });
  void player.setTracks(tracks).catch((e) => studioStore.set({ error: `Could not load a track: ${msg(e)}` }));
}

export async function downloadStem(name: TrackName): Promise<void> {
  const s = studioStore.get();
  if (!s.job || !s.song) return;
  try {
    const blob = await client.stem(s.job.id, name);
    const base = s.song.name.replace(/\.[^.]+$/, '');
    download(name === 'original' ? s.song.name : `${base} - ${name} (AI estimate).wav`, blob, blob.type);
  } catch (e) { studioStore.set({ error: msg(e) }); }
}

/** Delete the separation and its files on the backend. */
export async function deleteSeparation(): Promise<void> {
  const j = studioStore.get().job;
  if (!j) return;
  player.stop();
  try { await client.cancelJob(j.id); } catch { /* already gone */ }
  await player.dispose();
  const tracks = defaultTracks(['original']);
  studioStore.set({ job: null, views: {}, tracks, preset: 'original' });
  await player.setTracks(tracks);
}

export function clearError(): void { studioStore.set({ error: null }); }
