import { createStore, useStore } from '../store/createStore';
import { settingsStore, liveStore, settingsHandSpan, settingsMaxFrets } from '../store/AppStore';
import { analyzeRecording, toTabEvents, type AnalysisResult } from './OfflineAnalyzer';
import { estimateChords } from '../backing/ChordEstimator';
import type { TimelineChord } from '../backing/ChordTimeline';
import type { TabEvent } from '../guitar/TablatureGenerator';
import { TabHistory, type TabEdit } from '../guitar/TabEditor';
import { renderTabWav, TabRenderSuperseded } from './TabSynthClient';
import { buildPitchMap, reviewTab, type PitchMap, type ReviewPass } from './TabReview';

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
  /** the tab rendered as audio (WAV object URL) and the tab it was rendered from */
  tabAudio: { url: string; tab: TabEvent[] } | null;
  reviewing: boolean;
  reviewProgress: number;
  /** last tab review: agreement before/after and what each pass changed */
  review: { before: number; after: number; passes: ReviewPass[] } | null;
}

export const analysisStore = createStore<AnalysisState>({
  name: null, url: null, duration: 0, sampleRate: 48000, peaks: null, mode: 'mono', analyzing: false, progress: 0,
  result: null, harmony: [], tab: [], canUndo: false, canRedo: false, tempo: 90, error: null,
  tabAudio: null, reviewing: false, reviewProgress: 0, review: null,
});
export const useAnalysis = <S,>(sel: (s: AnalysisState) => S) => useStore(analysisStore, sel);

const SR = 48000;
const COLUMNS = 1200;
let signal: Float32Array | null = null;
let pitchMap: PitchMap | null = null;
let history = new TabHistory();
/** bumped whenever the recording (or live tab) changes; async work started under an older value is discarded */
let gen = 0;

/** Start a new session: invalidate pending work and drop everything derived from the previous one. */
function newSession(): number {
  gen++;
  const { url, tabAudio } = analysisStore.get();
  if (url) URL.revokeObjectURL(url);
  if (tabAudio) URL.revokeObjectURL(tabAudio.url);
  signal = null;
  pitchMap = null;
  analysisStore.set({ tabAudio: null, analyzing: false, progress: 0, reviewing: false, reviewProgress: 0 });
  return gen;
}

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
  const g = newSession();
  analysisStore.set({ name, url: URL.createObjectURL(file), result: null, harmony: [], peaks: null, error: null, duration: 0, review: null });
  history = new TabHistory();
  syncHistory();
  try {
    const ctx = new OfflineAudioContext(1, 1, SR); // decodeAudioData resamples to the context rate
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    if (g !== gen) return;
    const mono = new Float32Array(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const ch = buf.getChannelData(c);
      for (let i = 0; i < ch.length; i++) mono[i] += ch[i] / buf.numberOfChannels;
    }
    signal = mono;
    analysisStore.set({ duration: mono.length / SR, sampleRate: SR, peaks: computePeaks(mono) });
  } catch (e) {
    if (g !== gen) return;
    signal = null;
    analysisStore.set({ error: `This file cannot be decoded by the browser (${(e as Error).message}).` });
  }
}

export async function runAnalysis(): Promise<void> {
  if (!signal || analysisStore.get().analyzing) return;
  const g = gen;
  const s = settingsStore.get();
  const mode = analysisStore.get().mode;
  analysisStore.set({ analyzing: true, progress: 0, error: null });
  try {
    const result = await analyzeRecording(signal, {
      sampleRate: SR, tuning: s.tuning, fretCount: s.fretCount, capo: s.capo, a4: s.a4, mode,
      profile: s.detectionProfile, customTracker: s.customTracker, algorithm: s.algorithm, bufferSize: s.bufferSize,
      gateDb: s.gateDb, clarityThreshold: s.clarityThreshold, style: s.playingStyle, handSpan: settingsHandSpan(s), maxFrets: settingsMaxFrets(s),
      onProgress: (p) => { if (g === gen) analysisStore.set({ progress: p }); },
      yieldEvery: () => new Promise((r) => setTimeout(r, 0)),
    });
    if (g !== gen) return;
    history = new TabHistory(toTabEvents(result.notes));
    analysisStore.set({ result, analyzing: false, progress: 1, review: null });
    syncHistory();
  } catch (e) {
    if (g !== gen) return;
    analysisStore.set({ analyzing: false, error: `Analysis failed: ${(e as Error).message}` });
  }
}

/** EXPERIMENTAL: chord estimate of the whole recording (major/minor triads). */
export async function runHarmony(): Promise<void> {
  if (!signal) return;
  const g = gen;
  const harmony = await estimateChords(signal, SR, { yieldEvery: () => new Promise((r) => setTimeout(r, 0)) });
  if (g === gen) analysisStore.set({ harmony });
}

export function editTab(e: TabEdit): void { history.apply(e); syncHistory(); }
export function undoTab(): void { history.undo(); syncHistory(); }
export function redoTab(): void { history.redo(); syncHistory(); }

/** Open the live tablature in the editor (no recording attached). */
export function openLiveTab(): void {
  newSession();
  const tab = liveStore.get().tab;
  const t0 = tab.length ? tab[0].start : 0;
  history = new TabHistory(tab.map((t) => ({ ...t, start: t.start - t0 })));
  analysisStore.set({ name: 'Live tablature', url: null, peaks: null, result: null, harmony: [], review: null, duration: tab.length ? tab[tab.length - 1].start - t0 + 1 : 0, error: null });
  syncHistory();
}

/** Open a tab produced elsewhere (AI Song Studio) in the editor. Positions stay as they were. */
export function openExternalTab(tab: TabEvent[], name: string, duration: number): void {
  newSession();
  history = new TabHistory(tab);
  analysisStore.set({ name, url: null, peaks: null, result: null, harmony: [], review: null, duration, error: null });
  syncHistory();
}

let tabRender: { tab: TabEvent[]; done: Promise<void> } | null = null;

/**
 * Render the current tab as plucked-string audio (for playing the tab alone or with the recording),
 * in a worker. Resolves once `tabAudio` matches the current tab, or when the request became stale
 * (the tab was edited again, or another recording was opened).
 */
export function renderTabAudio(): Promise<void> {
  const st = analysisStore.get();
  if (st.tabAudio?.tab === st.tab) return Promise.resolve();
  if (tabRender?.tab === st.tab) return tabRender.done;
  const g = gen, tab = st.tab;
  const end = tab.reduce((m, n) => Math.max(m, n.start + n.duration + 1), 0);
  const done = renderTabWav(tab, { sampleRate: SR, duration: Math.max(st.duration, end, 0.5), a4: settingsStore.get().a4 }, 'analysis').then(
    (wav) => {
      if (g !== gen || analysisStore.get().tab !== tab) return;
      const old = analysisStore.get().tabAudio;
      if (old) URL.revokeObjectURL(old.url);
      analysisStore.set({ tabAudio: { url: URL.createObjectURL(new Blob([wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' })), tab } });
    },
    (e: unknown) => {
      if (e instanceof TabRenderSuperseded || g !== gen) return;
      analysisStore.set({ error: `Could not render the tab audio: ${e instanceof Error ? e.message : String(e)}` });
    },
  ).finally(() => { if (tabRender?.done === done) tabRender = null; });
  tabRender = { tab, done };
  return done;
}

/** True when the recording is available for a tab review. */
export function canReview(): boolean {
  return signal !== null;
}

/**
 * Tab review: compare the tab with the recording and correct pitches, extra notes
 * and lengths, pass after pass until nothing changes (see TabReview). One undo step.
 */
export async function runTabReview(): Promise<void> {
  const st = analysisStore.get();
  if (!signal || st.reviewing || !st.tab.length) return;
  const g = gen;
  analysisStore.set({ reviewing: true, reviewProgress: 0, error: null });
  try {
    const s = settingsStore.get();
    // never `pitchMap ??= await …`: that would store the old recording's map after a new load
    const map = pitchMap ?? await buildPitchMap(signal, SR, { a4: s.a4, onProgress: (p) => { if (g === gen) analysisStore.set({ reviewProgress: p }); }, yieldEvery: () => new Promise((r) => setTimeout(r, 0)) });
    if (g !== gen) return;
    pitchMap = map;
    const r = reviewTab(map, analysisStore.get().tab, { tuning: s.tuning, fretCount: s.fretCount, capo: s.capo, span: settingsHandSpan(s), maxFrets: settingsMaxFrets(s) });
    if (r.passes.some((p) => p.pitch + p.octave + p.removed + p.length > 0)) editTab({ kind: 'replace', events: r.tab });
    analysisStore.set({ reviewing: false, reviewProgress: 1, review: { before: r.before, after: r.after, passes: r.passes } });
  } catch (e) {
    if (g !== gen) return;
    analysisStore.set({ reviewing: false, error: `Tab review failed: ${(e as Error).message}` });
  }
}
