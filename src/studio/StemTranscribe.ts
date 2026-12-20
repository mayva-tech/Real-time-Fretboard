import { analyzeRecording, toTabEvents, type AnalyzedNote, type AnalyzeOptions, type AnalysisResult } from '../analysis/OfflineAnalyzer';
import type { PitchAlgorithm } from '../audio/PitchDetector';
import type { TabEvent } from '../guitar/TablatureGenerator';
import { settingsHandSpan, settingsMaxFrets, settingsStore } from '../store/AppStore';

/**
 * Guitar-stem → notes → tablature (V3 Milestone 2).
 *
 * Runs the existing OfflineAnalyzer on a mono mix-down of one stem (stereo is
 * collapsed only at this step). Positions and techniques stay estimates.
 */

export type SourceStem = 'guitar' | 'mix';
export type TranscribeEngine = 'mpm-mono' | 'yin-mono' | 'poly' | 'auto';
export type TranscribeMode = 'mono' | 'poly' | 'auto';

/** RMS below this is treated as silence (ref 1.0 FS). */
export const SILENCE_DB = -45;

export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array();
  if (channels.length === 1) return channels[0];
  const n = channels[0].length;
  const out = new Float32Array(n);
  const inv = 1 / channels.length;
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c];
    const m = Math.min(n, ch.length);
    for (let i = 0; i < m; i++) out[i] += ch[i] * inv;
  }
  return out;
}

export function mixAudioBuffer(buf: { numberOfChannels: number; length: number; getChannelData: (i: number) => Float32Array }): Float32Array {
  return mixToMono(Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c)));
}

/** Slice `[start, end)` seconds. Times on the result are still 0-based; callers add `offset`. */
export function sliceSeconds(signal: Float32Array, sampleRate: number, range: [number, number] | null | undefined): { signal: Float32Array; offset: number } {
  if (!range) return { signal, offset: 0 };
  const a = Math.max(0, Math.floor(range[0] * sampleRate));
  const b = Math.min(signal.length, Math.max(a, Math.ceil(range[1] * sampleRate)));
  if (b - a < sampleRate * 0.2) return { signal, offset: 0 };
  return { signal: signal.subarray(a, b), offset: a / sampleRate };
}

export function rmsDb(signal: Float32Array): number {
  let s = 0;
  for (let i = 0; i < signal.length; i++) s += signal[i] * signal[i];
  return 20 * Math.log10(Math.sqrt(s / Math.max(1, signal.length)) + 1e-12);
}

/** Why transcription must not run, or null if it may. Presence `absent` wins over energy. */
export function transcribeBlocked(presence: 'present' | 'weak' | 'absent' | null | undefined, energyDb: number): string | null {
  if (presence === 'absent') {
    return 'The guitar stem looks empty. Nothing is transcribed from a near-silent stem (that hint is itself an estimate).';
  }
  if (energyDb < SILENCE_DB) return `The audio is too quiet to transcribe (${energyDb.toFixed(0)} dB RMS).`;
  return null;
}

export function engineFor(mode: TranscribeMode, algorithm: PitchAlgorithm = 'mpm'): TranscribeEngine {
  if (mode === 'poly') return 'poly';
  if (mode === 'auto') return 'auto';
  return algorithm === 'yin' ? 'yin-mono' : 'mpm-mono';
}

export function tagNotes(notes: AnalyzedNote[], sourceStem: SourceStem, engine: TranscribeEngine): AnalyzedNote[] {
  return notes.map((n) => ({ ...n, sourceStem, engine }));
}

export function shiftNotes(notes: AnalyzedNote[], offset: number): AnalyzedNote[] {
  if (!offset) return notes;
  return notes.map((n) => ({ ...n, start: n.start + offset, end: n.end + offset }));
}

export function analyzeOptionsFromSettings(sampleRate: number, mode: TranscribeMode, extras: Partial<AnalyzeOptions> = {}): AnalyzeOptions {
  const s = settingsStore.get();
  return {
    sampleRate, tuning: s.tuning, fretCount: s.fretCount, capo: s.capo, a4: s.a4, mode,
    profile: s.detectionProfile, customTracker: s.customTracker, algorithm: s.algorithm, bufferSize: s.bufferSize,
    gateDb: s.gateDb, clarityThreshold: s.clarityThreshold, style: s.playingStyle,
    handSpan: settingsHandSpan(s), maxFrets: settingsMaxFrets(s),
    ...extras,
  };
}

export async function transcribeSignal(
  signal: Float32Array,
  o: AnalyzeOptions & { sourceStem: SourceStem },
): Promise<{ result: AnalysisResult; tab: TabEvent[] }> {
  const engine = engineFor(o.mode, o.algorithm);
  const result = await analyzeRecording(signal, o);
  result.notes = tagNotes(result.notes, o.sourceStem, engine);
  return { result, tab: toTabEvents(result.notes) };
}
