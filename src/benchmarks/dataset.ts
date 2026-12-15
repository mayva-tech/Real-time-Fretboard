import { analyzeRecording, type AnalyzeOptions } from '../analysis/OfflineAnalyzer';
import { scoreDetections, type Score, type TruthNote } from './soloBenchmark';
import { synthPluck } from '../audio/ToneGenerator';
import { midiToFreq } from '../utils/FrequencyUtils';

/**
 * Benchmark dataset (Phase 11, §39).
 *
 * A dataset is a folder with `manifest.json` and audio files (WAV, PCM 16/24/32-bit or
 * float 32, any sample rate, mono or the first channel used). Every recording carries
 * its own licence and source, so only recordings the user owns or may use are added.
 * Nothing is bundled: see dataset/README.md for the format and how to label notes.
 */
export interface DatasetNote {
  midi: number;
  onset: number; // s
  end: number; // s
  /** 0 = lowest string; optional (needed for string accuracy) */
  string?: number;
  fret?: number;
}

export interface DatasetEntry {
  id: string;
  audio: string;
  /** SPDX id or a short licence statement, required */
  license: string;
  source: string;
  instrument?: string;
  /** how it was captured */
  capture?: 'di' | 'mic' | 'midi-render' | 'synthetic';
  tuning?: number[];
  a4?: number;
  mode?: 'mono' | 'poly' | 'auto';
  notes: DatasetNote[];
}

export interface DatasetManifest {
  name: string;
  description?: string;
  entries: DatasetEntry[];
}

/** Returns a list of problems (empty = valid). */
export function validateManifest(m: unknown): string[] {
  const errs: string[] = [];
  const d = m as DatasetManifest;
  if (!d || typeof d !== 'object') return ['manifest is not an object'];
  if (typeof d.name !== 'string' || !d.name) errs.push('name is required');
  if (!Array.isArray(d.entries) || !d.entries.length) { errs.push('entries must be a non-empty array'); return errs; }
  const ids = new Set<string>();
  d.entries.forEach((e, i) => {
    const at = `entries[${i}]${e?.id ? ` (${e.id})` : ''}`;
    if (!e || typeof e !== 'object') { errs.push(`${at}: not an object`); return; }
    if (!e.id) errs.push(`${at}: id is required`);
    else if (ids.has(e.id)) errs.push(`${at}: duplicate id`);
    ids.add(e.id);
    if (!e.audio || !/\.wav$/i.test(e.audio)) errs.push(`${at}: audio must be a .wav file`);
    if (!e.license || !e.license.trim()) errs.push(`${at}: license is required (only add recordings you may use)`);
    if (!e.source) errs.push(`${at}: source is required`);
    if (!Array.isArray(e.notes) || !e.notes.length) errs.push(`${at}: notes must be a non-empty array`);
    else e.notes.forEach((n, k) => {
      if (!(Number.isInteger(n.midi) && n.midi >= 20 && n.midi <= 100)) errs.push(`${at}.notes[${k}]: midi must be an integer 20–100`);
      if (!(n.onset >= 0 && n.end > n.onset)) errs.push(`${at}.notes[${k}]: needs 0 ≤ onset < end`);
      if (n.string !== undefined && !(Number.isInteger(n.string) && n.string >= 0)) errs.push(`${at}.notes[${k}]: string must be an index ≥ 0 (0 = lowest)`);
    });
  });
  return errs;
}

// ------------------------------------------------------------------ WAV

export interface Pcm { sampleRate: number; channels: number; data: Float32Array }

/** Minimal RIFF/WAVE reader: PCM 8/16/24/32-bit and IEEE float 32/64; first channel. */
export function parseWav(buf: ArrayBuffer): Pcm {
  const v = new DataView(buf);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a RIFF/WAVE file');
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  let o = 12;
  while (o + 8 <= v.byteLength) {
    const id = tag(o), size = v.getUint32(o + 4, true), body = o + 8;
    if (id === 'fmt ') {
      let format = v.getUint16(body, true);
      if (format === 0xfffe && size >= 26) format = v.getUint16(body + 24, true); // WAVE_FORMAT_EXTENSIBLE
      fmt = { format, channels: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
    } else if (id === 'data') {
      if (!fmt) throw new Error('data chunk before fmt chunk');
      const bps = fmt.bits / 8, frame = bps * fmt.channels;
      const n = Math.floor(Math.min(size, v.byteLength - body) / frame);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const p = body + i * frame;
        if (fmt.format === 3) out[i] = fmt.bits === 64 ? v.getFloat64(p, true) : v.getFloat32(p, true);
        else if (fmt.bits === 16) out[i] = v.getInt16(p, true) / 32768;
        else if (fmt.bits === 24) { const x = v.getUint8(p) | (v.getUint8(p + 1) << 8) | (v.getInt8(p + 2) << 16); out[i] = x / 8388608; }
        else if (fmt.bits === 32) out[i] = v.getInt32(p, true) / 2147483648;
        else if (fmt.bits === 8) out[i] = (v.getUint8(p) - 128) / 128;
        else throw new Error(`unsupported bit depth ${fmt.bits}`);
      }
      if (fmt.format !== 1 && fmt.format !== 3) throw new Error(`unsupported WAV format ${fmt.format}`);
      return { sampleRate: fmt.rate, channels: fmt.channels, data: out };
    }
    o = body + size + (size & 1);
  }
  throw new Error('no data chunk');
}

/** 16-bit mono PCM WAV encoder (for generated samples). */
export function encodeWav16(data: Float32Array, sampleRate: number): Uint8Array {
  const b = new ArrayBuffer(44 + data.length * 2);
  const v = new DataView(b);
  const w = (o: number, s: string) => { for (let i = 0; i < 4; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + data.length * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, data.length * 2, true);
  for (let i = 0; i < data.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, data[i])) * 32767, true);
  return new Uint8Array(b);
}

// ------------------------------------------------------------------ evaluation

export interface EntryResult {
  id: string;
  capture: string;
  score: Score;
  /** truth notes with a string label that were matched, and how many got the right string */
  stringLabelled: number;
  stringCorrect: number;
  speed: number;
}

const STD = [40, 45, 50, 55, 59, 64];

export async function evaluateEntry(e: DatasetEntry, pcm: Pcm, opts: Partial<AnalyzeOptions> = {}): Promise<EntryResult> {
  const r = await analyzeRecording(pcm.data, {
    sampleRate: pcm.sampleRate, tuning: e.tuning ?? STD, fretCount: 22, capo: 0, a4: e.a4 ?? 440,
    mode: e.mode ?? 'mono', profile: 'clean', ...opts,
  });
  const truth: TruthNote[] = e.notes.map((n) => ({ midi: n.midi, string: n.string ?? 0, onset: n.onset, end: n.end, legato: false }));
  const det = r.notes.map((n) => ({ midi: n.midi, on: n.start, off: n.end }));
  const score = scoreDetections(truth, det, 0.15);
  // string accuracy: each labelled truth note vs the first same-pitch detection near its onset
  let labelled = 0, correct = 0;
  for (const n of e.notes) {
    if (n.string === undefined) continue;
    labelled++;
    const d = r.notes.find((x) => x.midi === n.midi && x.start >= n.onset - 0.01 && x.start - n.onset <= 0.15);
    if (d && d.string === n.string) correct++;
  }
  return { id: e.id, capture: e.capture ?? 'unknown', score, stringLabelled: labelled, stringCorrect: correct, speed: r.speed };
}

/**
 * A small generated dataset so the runner can be exercised without recordings.
 * SYNTHETIC: it checks the pipeline, it says nothing about real-guitar accuracy.
 */
export function syntheticSample(sampleRate = 48000): { manifest: DatasetManifest; audio: Map<string, Float32Array> } {
  const phrases: { id: string; steps: [number, number][]; ioi: number }[] = [
    { id: 'pentatonic-box1', steps: [[0, 5], [0, 8], [1, 5], [1, 7], [2, 5], [2, 7], [3, 5], [3, 7], [4, 5], [4, 8], [5, 5], [5, 8]], ioi: 0.3 },
    { id: 'open-e-minor', steps: [[0, 0], [0, 2], [0, 3], [1, 0], [1, 2], [1, 3], [2, 0], [2, 2]], ioi: 0.35 },
    { id: 'high-position', steps: [[3, 12], [3, 14], [4, 12], [4, 15], [5, 12], [5, 15], [5, 12], [4, 15]], ioi: 0.25 },
  ];
  const audio = new Map<string, Float32Array>();
  const entries: DatasetEntry[] = phrases.map((p, k) => {
    const len = Math.ceil((p.steps.length * p.ioi + 1) * sampleRate);
    const sig = new Float32Array(len);
    const notes: DatasetNote[] = p.steps.map(([s, f], i) => {
      const midi = STD[s] + f, onset = i * p.ioi;
      const pl = synthPluck(midiToFreq(midi), sampleRate, p.ioi + 0.05, 0.5, 31 * k + i + 1, 0.3 + s * 0.08);
      const at = Math.round(onset * sampleRate);
      for (let j = 0; j < pl.length && at + j < len; j++) sig[at + j] += pl[j];
      return { midi, onset, end: onset + p.ioi, string: s, fret: f };
    });
    audio.set(`${p.id}.wav`, sig);
    return { id: p.id, audio: `${p.id}.wav`, license: 'CC0-1.0 (generated by this repository)', source: 'src/benchmarks/dataset.ts syntheticSample()', capture: 'synthetic' as const, notes };
  });
  return { manifest: { name: 'synthetic-sample', description: 'Generated plucks with known fingerings. Not real guitar audio.', entries }, audio };
}
