import type { PitchAlgorithm } from './PitchDetector';
import type { NoteTrackerOptions } from './NoteTracker';
import { LEGACY_TRACKER } from './NoteTracker';

/**
 * Detection profiles (Phase 2 §10): named sets of DSP parameters for common playing
 * situations. A profile writes the audio settings it owns; "custom" keeps whatever
 * the user set, including the advanced tracker parameters.
 *
 * The numbers are starting points chosen from the fast-solo benchmark
 * (`npm run bench`, see BENCHMARKS.md) and DSP reasoning; they have not been tuned on
 * real recordings yet.
 */
export type ProfileId = 'clean' | 'acoustic' | 'lead' | 'distorted' | 'chords' | 'legacy' | 'custom';

export type TrackerParams = Pick<NoteTrackerOptions, 'stableFrames' | 'releaseSec' | 'onsetRatio' | 'onsetThreshold' | 'stabilityMargin' | 'maxLegatoSemis' | 'restartBlockSec' | 'minRepickSec'>;

export interface DetectionProfile {
  id: ProfileId;
  label: string;
  description: string;
  detectionMode: 'mono' | 'poly';
  algorithm: PitchAlgorithm;
  bufferSize: 1024 | 2048 | 4096;
  gateDb: number;
  clarityThreshold: number;
  highPassHz: number;
  lowPassHz: number;
  tracker: Partial<TrackerParams>;
}

export const DEFAULT_TRACKER_PARAMS: TrackerParams = {
  stableFrames: 3, releaseSec: 0.07, onsetRatio: 1.9, onsetThreshold: 6, stabilityMargin: 0.12, maxLegatoSemis: 7, restartBlockSec: 1, minRepickSec: 0.06,
};

export const PROFILES: Record<Exclude<ProfileId, 'custom'>, DetectionProfile> = {
  clean: {
    id: 'clean', label: 'Clean electric', description: 'Direct input or a clean amp. Accurate single notes, balanced speed.',
    detectionMode: 'mono', algorithm: 'mpm', bufferSize: 2048, gateDb: -52, clarityThreshold: 0.85, highPassHz: 60, lowPassHz: 5000, tracker: {},
  },
  acoustic: {
    id: 'acoustic', label: 'Acoustic (mic)', description: 'Microphone in a room: higher gate against room noise, tolerant of body resonance and sympathetic strings.',
    detectionMode: 'mono', algorithm: 'mpm', bufferSize: 2048, gateDb: -46, clarityThreshold: 0.82, highPassHz: 70, lowPassHz: 6000,
    tracker: { stabilityMargin: 0.15, releaseSec: 0.09 },
  },
  lead: {
    id: 'lead', label: 'Lead / fast', description: 'Fast runs, legato, bends and tremolo: shorter window and quicker confirmation (slightly more false notes).',
    detectionMode: 'mono', algorithm: 'mpm', bufferSize: 1024, gateDb: -52, clarityThreshold: 0.85, highPassHz: 60, lowPassHz: 5000,
    tracker: { stableFrames: 2, releaseSec: 0.05, minRepickSec: 0.045 },
  },
  distorted: {
    id: 'distorted', label: 'Distorted', description: 'Overdrive / distortion: stronger harmonic and noise rejection, attack detection that does not rely on loudness.',
    detectionMode: 'mono', algorithm: 'mpm', bufferSize: 2048, gateDb: -46, clarityThreshold: 0.8, highPassHz: 70, lowPassHz: 3500,
    tracker: { stabilityMargin: 0.15, onsetRatio: 2.4 },
  },
  chords: {
    id: 'chords', label: 'Chords', description: 'Simultaneous and sustained notes with the polyphonic detector (experimental, ~170 ms window).',
    detectionMode: 'poly', algorithm: 'mpm', bufferSize: 2048, gateDb: -52, clarityThreshold: 0.85, highPassHz: 60, lowPassHz: 5000, tracker: {},
  },
  legacy: {
    id: 'legacy', label: 'Original V1 engine', description: 'The V1 single-note tracker, unchanged. Fallback if the V2 engine misbehaves on your guitar.',
    detectionMode: 'mono', algorithm: 'mpm', bufferSize: 2048, gateDb: -52, clarityThreshold: 0.85, highPassHz: 60, lowPassHz: 5000, tracker: { ...LEGACY_TRACKER },
  },
};

export const PROFILE_LIST: DetectionProfile[] = Object.values(PROFILES);

/** Settings a profile writes when it is selected. */
export function profileSettings(p: DetectionProfile) {
  return {
    detectionProfile: p.id, detectionMode: p.detectionMode, algorithm: p.algorithm, bufferSize: p.bufferSize, gateDb: p.gateDb,
    clarityThreshold: p.clarityThreshold, highPassHz: p.highPassHz, lowPassHz: p.lowPassHz,
  } as const;
}

/** Tracker parameters in effect for a profile id (custom → the user's own values). */
export function trackerFor(id: ProfileId, custom: Partial<TrackerParams>): Partial<TrackerParams> {
  if (id === 'custom') return { ...custom };
  return { ...PROFILES[id].tracker };
}
