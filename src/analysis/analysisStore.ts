import { createStore, useStore } from '../store/createStore';
import { settingsStore, liveStore, settingsHandSpan } from '../store/AppStore';
import { analyzeRecording, toTabEvents, type AnalysisResult } from './OfflineAnalyzer';
import { estimateChords } from '../backing/ChordEstimator';
import type { TimelineChord } from '../backing/ChordTimeline';
import type { TabEvent } from '../guitar/TablatureGenerator';
import { TabHistory, type TabEdit } from '../guitar/TabEditor';

/** State of the recording-analysis page (Phase 7). Kept outside React so it survives page switches. */
export interface AnalysisState {
  name: string | null;
  url: string | null;
  duration: number;
  sampleRate: number;
  /** min/max pairs per waveform column */
  peaks: Float32Array | null;
  mode: 'mono' | 'poly' | 'auto';
  analyzing: boolean;
  progress: number;
  result: AnalysisResult | null;
  harmony: TimelineChord[];
  tab: TabEvent[];
  canUndo: boolean;
  canRedo: boolean;
  tempo: number;
  error: string | null;
}

export const analysisStore = createStore<AnalysisState>({
  name: null, url: null, duration: 0, sampleRate: 48000, peaks: null, mode: 'mono', analyzing: false, progress: 0,
  result: null, harmony: [], tab: [], canUndo: false, canRedo: false, tempo: 90, error: null,
});
export const useAnalysis = <S,>(sel: (s: AnalysisState) => S) => useStore(analysisStore, sel);

const SR = 48000;
const COLUMNS = 1200;
let signal: Float32Array | null = null;
let history = new TabHistory();

function syncHistory(): void {
  analysisStore.set({ tab: history.current, canUndo: history.canUndo, canRedo: history.canRedo });
}

export function computePeaks(x: Float32Array, columns = COLUMNS): Float32Array {
  const out = new Float32Array(columns * 2);
  const per = Math.max(1, Math.floor(x.length / columns));
  for (let c = 0; c < columns; c++) {
    let lo = 0, hi = 0;
    const end = Math.min(x.length, (c + 1) * per);
    for (let i = c * per; i < end; i++) { const v = x[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
    out[c * 2] = lo; out[c * 2 + 1] = hi;
  }
  return out;
}

export async function loadRecording(file: Blob, name: string): Promise<void> {
  const prev = analysisStore.get().url;
  if (prev) URL.revokeObjectURL(prev);
  analysisStore.set({ name, url: URL.createObjectURL(file), result: null, harmony: [], peaks: null, error: null, progress: 0, duration: 0 });
  history = new TabHistory();
  syncHistory();
  try {
    const ctx = new OfflineAudioContext(1, 1, SR); // decodeAudioData resamples to the context rate
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const mono = new Float32Array(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const ch = buf.getChannelData(c);
      for (let i = 0; i < ch.length; i++) mono[i] += ch[i] / buf.numberOfChannels;
    }
    signal = mono;
    analysisStore.set({ duration: mono.length / SR, sampleRate: SR, peaks: computePeaks(mono) });
  } catch (e) {
    signal = null;
    analysisStore.set({ error: `This file cannot be decoded by the browser (${(e as Error).message}).` });
  }
}

export async function runAnalysis(): Promise<void> {
  if (!signal || analysisStore.get().analyzing) return;
  const s = settingsStore.get();
  const mode = analysisStore.get().mode;
  analysisStore.set({ analyzing: true, progress: 0, error: null });
  try {
    const result = await analyzeRecording(signal, {
      sampleRate: SR, tuning: s.tuning, fretCount: s.fretCount, capo: s.capo, a4: s.a4, mode,
      profile: s.detectionProfile, customTracker: s.customTracker, algorithm: s.algorithm, bufferSize: s.bufferSize,
      gateDb: s.gateDb, clarityThreshold: s.clarityThreshold, style: s.playingStyle, handSpan: settingsHandSpan(s),
      onProgress: (p) => analysisStore.set({ progress: p }),
      yieldEvery: () => new Promise((r) => setTimeout(r, 0)),
    });
    history = new TabHistory(toTabEvents(result.notes));
    analysisStore.set({ result, analyzing: false, progress: 1 });
    syncHistory();
  } catch (e) {
    analysisStore.set({ analyzing: false, error: `Analysis failed: ${(e as Error).message}` });
  }
}

/** EXPERIMENTAL: chord estimate of the whole recording (major/minor triads). */
export async function runHarmony(): Promise<void> {
  if (!signal) return;
  analysisStore.set({ harmony: await estimateChords(signal, SR, { yieldEvery: () => new Promise((r) => setTimeout(r, 0)) }) });
}

export function editTab(e: TabEdit): void { history.apply(e); syncHistory(); }
export function undoTab(): void { history.undo(); syncHistory(); }
export function redoTab(): void { history.redo(); syncHistory(); }

/** Open the live tablature in the editor (no recording attached). */
export function openLiveTab(): void {
  const prev = analysisStore.get().url;
  if (prev) URL.revokeObjectURL(prev);
  signal = null;
  const tab = liveStore.get().tab;
  const t0 = tab.length ? tab[0].start : 0;
  history = new TabHistory(tab.map((t) => ({ ...t, start: t.start - t0 })));
  analysisStore.set({ name: 'Live tablature', url: null, peaks: null, result: null, harmony: [], duration: tab.length ? tab[tab.length - 1].start - t0 + 1 : 0, error: null });
  syncHistory();
}
