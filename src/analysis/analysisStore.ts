import { createStore, useStore } from '../store/createStore';
import { settingsStore, liveStore, settingsHandSpan, settingsMaxFrets } from '../store/AppStore';
import { analyzeRecording, toTabEvents, type AnalysisResult } from './OfflineAnalyzer';
import { estimateChords } from '../backing/ChordEstimator';
import type { TimelineChord } from '../backing/ChordTimeline';
import type { TabEvent } from '../guitar/TablatureGenerator';
import { TabHistory, type TabEdit } from '../guitar/TabEditor';
import { renderTab } from './TabSynth';
import { buildPitchMap, reviewTab, type PitchMap, type ReviewPass } from './TabReview';
import { encodeWav16 } from '../benchmarks/dataset';
import { panFocus } from './GuitarFocus';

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
  tabAudio: { url: string; tab: TabEvent[]; tone: string } | null;
  reviewing: boolean;
  reviewProgress: number;
  /** last tab review: agreement before/after and what each pass changed */
  review: { before: number; after: number; passes: ReviewPass[] } | null;
  /** guitar focus for full-band stereo recordings (see GuitarFocus): find the panned guitar, use a set position, or off */
  focus: 'auto' | 'manual' | 'off';
  /** guitar position for manual focus, -1 (left) … 1 (right) */
  focusPan: number;
  /** what the last analysis used: stereo file?, the guitar position, and a playable URL of the focused audio */
  focusInfo: { stereo: boolean; pan: number | null; url: string | null } | null;
}

export const analysisStore = createStore<AnalysisState>({
  name: null, url: null, duration: 0, sampleRate: 48000, peaks: null, mode: 'mono', analyzing: false, progress: 0,
  result: null, harmony: [], tab: [], canUndo: false, canRedo: false, tempo: 90, error: null,
  tabAudio: null, reviewing: false, reviewProgress: 0, review: null,
  focus: 'auto', focusPan: 0, focusInfo: null,
});
export const useAnalysis = <S,>(sel: (s: AnalysisState) => S) => useStore(analysisStore, sel);

const SR = 48000;
const COLUMNS = 1200;
let signal: Float32Array | null = null;
/** the two channels of a stereo file (null for mono) */
let stereo: [Float32Array, Float32Array] | null = null;
/** the signal the notes were detected in (the focused guitar, or the mix) */
let analysed: Float32Array | null = null;
let pitchMap: PitchMap | null = null;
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
  const prevFocus = analysisStore.get().focusInfo?.url;
  if (prevFocus) URL.revokeObjectURL(prevFocus);
  analysisStore.set({ name, url: URL.createObjectURL(file), result: null, harmony: [], peaks: null, error: null, progress: 0, duration: 0, review: null, focusInfo: null });
  pitchMap = null;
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
    stereo = buf.numberOfChannels >= 2 ? [buf.getChannelData(0).slice(), buf.getChannelData(1).slice()] : null;
    analysed = null;
    analysisStore.set({ duration: mono.length / SR, sampleRate: SR, peaks: computePeaks(mono) });
  } catch (e) {
    signal = null;
    analysisStore.set({ error: `This file cannot be decoded by the browser (${(e as Error).message}).` });
  }
}

export async function runAnalysis(): Promise<void> {
  if (!signal || analysisStore.get().analyzing) return;
  const s = settingsStore.get();
  const { mode, focus, focusPan } = analysisStore.get();
  analysisStore.set({ analyzing: true, progress: 0, error: null });
  try {
    // guitar focus (stereo only): keep what sits at the guitar's place in the stereo image
    let input = signal;
    let info: AnalysisState['focusInfo'] = { stereo: !!stereo, pan: null, url: null };
    if (stereo && focus !== 'off') {
      const f = await panFocus(stereo[0], stereo[1], SR, { pan: focus === 'manual' ? focusPan : null, onProgress: (p) => analysisStore.set({ progress: p * 0.3 }), yieldEvery: () => new Promise((r) => setTimeout(r, 0)) });
      input = f.signal;
      info = { stereo: true, pan: f.pan, url: URL.createObjectURL(new Blob([encodeWav16(f.signal, SR) as Uint8Array<ArrayBuffer>], { type: 'audio/wav' })) };
    }
    const old = analysisStore.get().focusInfo?.url;
    if (old) URL.revokeObjectURL(old);
    analysed = input;
    pitchMap = null;
    analysisStore.set({ focusInfo: info });
    const base = analysisStore.get().focusInfo?.pan !== null ? 0.3 : 0;
    const result = await analyzeRecording(input, {
      sampleRate: SR, tuning: s.tuning, fretCount: s.fretCount, capo: s.capo, a4: s.a4, mode,
      profile: s.detectionProfile, customTracker: s.customTracker, algorithm: s.algorithm, bufferSize: s.bufferSize,
      gateDb: s.gateDb, clarityThreshold: s.clarityThreshold, style: s.playingStyle, handSpan: settingsHandSpan(s), maxFrets: settingsMaxFrets(s),
      onProgress: (p) => analysisStore.set({ progress: base + (1 - base) * p }),
      yieldEvery: () => new Promise((r) => setTimeout(r, 0)),
    });
    history = new TabHistory(toTabEvents(result.notes));
    analysisStore.set({ result, analyzing: false, progress: 1, review: null });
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
  stereo = null;
  analysed = null;
  pitchMap = null;
  const tab = liveStore.get().tab;
  const t0 = tab.length ? tab[0].start : 0;
  history = new TabHistory(tab.map((t) => ({ ...t, start: t.start - t0 })));
  analysisStore.set({ name: 'Live tablature', url: null, peaks: null, result: null, harmony: [], review: null, focusInfo: null, duration: tab.length ? tab[tab.length - 1].start - t0 + 1 : 0, error: null });
  syncHistory();
}

/** Render the current tab as plucked-string audio (for playing the tab alone or with the recording). */
export function renderTabAudio(): void {
  const st = analysisStore.get();
  const s = settingsStore.get();
  const tone = s.tabDistortion ? s.tabDistortionStyle : 'clean';
  if (st.tabAudio?.tab === st.tab && st.tabAudio.tone === tone) return;
  if (st.tabAudio) URL.revokeObjectURL(st.tabAudio.url);
  const end = st.tab.reduce((m, n) => Math.max(m, n.start + n.duration + 1), 0);
  const pcm = renderTab(st.tab, { sampleRate: SR, duration: Math.max(st.duration, end, 0.5), a4: s.a4, tone });
  const url = URL.createObjectURL(new Blob([encodeWav16(pcm, SR) as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }));
  analysisStore.set({ tabAudio: { url, tab: st.tab, tone } });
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
  analysisStore.set({ reviewing: true, reviewProgress: 0, error: null });
  try {
    const s = settingsStore.get();
    pitchMap ??= await buildPitchMap(analysed ?? signal, SR, { a4: s.a4, onProgress: (p) => analysisStore.set({ reviewProgress: p }), yieldEvery: () => new Promise((r) => setTimeout(r, 0)) });
    const r = reviewTab(pitchMap, analysisStore.get().tab, { tuning: s.tuning, fretCount: s.fretCount, capo: s.capo, span: settingsHandSpan(s), maxFrets: settingsMaxFrets(s) });
    if (r.passes.some((p) => p.pitch + p.octave + p.removed + p.length > 0)) editTab({ kind: 'replace', events: r.tab });
    analysisStore.set({ reviewing: false, reviewProgress: 1, review: { before: r.before, after: r.after, passes: r.passes } });
  } catch (e) {
    analysisStore.set({ reviewing: false, error: `Tab review failed: ${(e as Error).message}` });
  }
}
