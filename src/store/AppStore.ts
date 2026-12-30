import { comfortFrets } from '../guitar/FretboardMapper';
import { handSpanFor, type HandSpan, type HandSpanStrictness } from '../guitar/PositionTracker';
import { createStore, useStore } from './createStore';
import type { PitchAlgorithm } from '../audio/PitchDetector';
import type { DetectionMode } from '../audio/AudioProcessor';
import type { PlayingStyle } from '../guitar/PositionEstimator';
import type { Region } from '../guitar/PlayingRegion';
import type { TrackerState } from '../audio/NoteTracker';
import { NoteTracker } from '../audio/NoteTracker';
import type { TechniqueState } from '../guitar/TechniqueDetector';
import type { TabEvent } from '../guitar/TablatureGenerator';
import type { ChordMelodyLevel, NeckArea } from '../practice/ChordMelody';
import { STANDARD } from '../guitar/TuningManager';
import type { InputChannel } from '../audio/AudioEngine';
import type { ProfileId, TrackerParams } from '../audio/DetectionProfiles';
import { INITIAL_INPUT_STATE, type InputState } from './InputStateMachine';
import type { FretboardCalibration } from '../vision/FretboardCalibration';

// ----------------------------------------------------------------------------
// Persisted settings
// ----------------------------------------------------------------------------

export type Orientation = 'horizontal' | 'vertical';
export type LabelMode = 'name' | 'degree' | 'interval' | 'stringFret' | 'frequency' | 'none';
export type PositionMode = 'exact' | 'allOctaves' | 'range' | 'smart' | 'midi';
export type FretboardTheme = 'rosewood' | 'ebony' | 'maple' | 'studio' | 'minimal';
export type ScalePattern = 'full' | `box${1 | 2 | 3 | 4 | 5}` | `nps${1 | 2 | 3 | 4 | 5 | 6 | 7}` | `caged-${'E' | 'D' | 'C' | 'A' | 'G'}`;
export type Page = 'perform' | 'live' | 'analyze' | 'scales' | 'chords' | 'circle' | 'practice' | 'hexatonic' | 'chord-melody' | 'history' | 'settings';

/** Performance-mode view presets (Phase 5, §22) */
export type ViewMode = 'full' | 'auto-focus' | 'manual-range' | 'chord-shape' | 'scale-practice' | 'improvisation' | 'note-trails';

export interface NoteColors {
  live: string;
  root: string;
  chord: string;
  scale: string;
  target: string;
  outside: string;
  recent: string;
}

export interface Settings {
  // guitar
  tuningId: string; // preset id or 'custom'
  tuning: number[]; // low → high
  capo: number;
  fretCount: 12 | 15 | 21 | 22 | 24;
  // view
  orientation: Orientation;
  leftHanded: boolean;
  zoom: number;
  markerScale: number;
  labelMode: LabelMode;
  spacing: 'realistic' | 'equal';
  viewRange: [number, number]; // visible frets
  theme: FretboardTheme;
  colors: NoteColors;
  showFretNumbers: boolean;
  // note indicators (Phase 5)
  /** how long released notes stay visible (s) */
  fadeSec: number;
  noteGlow: boolean;
  /** marker size follows (real or estimated) velocity */
  velocitySize: boolean;
  /** marker opacity follows detection strength */
  strengthOpacity: boolean;
  // automatic focus (Phase 5, §23)
  autoFocus: boolean;
  /** frets visible while focusing */
  focusFrets: number;
  /** focus transition duration (ms) */
  focusMs: number;
  /** notes in a new area before the focus moves (1 = very sensitive) */
  focusNotes: number;
  viewMode: ViewMode;
  /** performance mode: optional note history strip and tuner */
  perfHistory: boolean;
  perfTuner: boolean;
  perfInsight: boolean;
  perfBacking: boolean;
  // detection display
  positionMode: PositionMode;
  playRange: [number, number];
  playingStyle: PlayingStyle;
  /** 'beam' = multi-hypothesis tracker (V2), 'greedy' = the V1 estimator (fallback) */
  positionEngine: 'beam' | 'greedy';
  /** fingering paths kept by the beam tracker */
  positionHypotheses: number;
  /** play the tab through a distorted electric guitar amp (tab playback only) */
  tabDistortion: boolean;
  /** amp voicing when distortion is on */
  tabDistortionStyle: 'blues' | 'metal';
  /** key and scale of the hexatonic arpeggio page (its own, not the app's key) */
  hexKeyPc: number;
  hexScaleId: string;
  /** chord melody page: tune, learning step and part of the neck */
  cmTuneId: string;
  cmLevel: ChordMelodyLevel;
  cmArea: NeckArea;
  /** keep generated tab within a playable hand span (open strings exempt) */
  handSpanLimit: boolean;
  /** widest fret stretch allowed between nearby fretted notes */
  handSpanFrets: number;
  /** how long a group of notes is assumed to stay in one hand position */
  handSpanStrictness: HandSpanStrictness;
  /** keep the tab off hard-to-press high frets on the thick strings */
  comfortLimit: boolean;
  /** highest fret used on the lowest string / on the next two strings */
  comfortLowFret: number;
  comfortMidFret: number;
  /** manually locked playing region (frets), or null to follow the estimate */
  regionLock: [number, number] | null;
  /** EXPERIMENTAL: use the string-timbre calibration as extra evidence */
  timbreEvidence: boolean;
  showAlternatives: boolean;
  showRecent: boolean;
  // theory
  keyPc: number;
  scaleId: string;
  customScale: number[];
  showScale: boolean;
  scalePattern: ScalePattern;
  chordRootPc: number | null;
  chordTypeId: string | null;
  showChord: boolean;
  // audio
  deviceId: string;
  a4: number;
  bufferSize: 1024 | 2048 | 4096;
  algorithm: PitchAlgorithm;
  detectionMode: DetectionMode;
  inputGainDb: number;
  gateDb: number;
  highPassHz: number;
  lowPassHz: number;
  clarityThreshold: number;
  /** which channel of a multi-channel input carries the guitar */
  inputChannel: InputChannel;
  /** detection profile (clean, acoustic, lead, distorted, chords, legacy V1, custom) */
  detectionProfile: ProfileId;
  /** advanced tracker parameters used by the custom profile */
  customTracker: Partial<TrackerParams>;
  // midi
  midiInputId: string;
  /** pitch-bend range of the MIDI pickup, in semitones (most default to ±2; some per-string converters use ±12 or ±24) */
  midiBendRange: number;
  midiChannelMap: number[]; // index = string index (0 = low), value = MIDI channel 1..16
  // improvisation
  improvEnabled: boolean;
  /** show assistant suggestions only around the estimated playing region */
  suggestNearby: boolean;
  /** Live page: explain every note even without a progression or backing track */
  explainNotes: boolean;
  progression: { rootPc: number; typeId: string }[];
  progressionBeats: number;
  progressionBpm: number;
  // overlay
  overlay: {
    background: 'transparent' | 'dark' | 'green';
    orientation: Orientation;
    width: number;
    height: number;
    textScale: number;
    showFretNumbers: boolean;
    showScale: boolean;
    /** Phase 8: marker size, visual delay to match video latency, chord/scale text, note trails, own fret range, hide status text */
    noteScale: number;
    delayMs: number;
    showChordName: boolean;
    trails: boolean;
    fretRange: [number, number] | null;
    hideStatus: boolean;
  };
  /** webcam panel (Phase 8). Never stores whether the camera was on: it is only opened by a click. */
  camera: { deviceId: string; resolution: string; mirror: boolean; zoom: number; panX: number; panY: number; layout: 'side' | 'stacked' | 'pip' };
  perfCamera: boolean;
  /**
   * Camera fretboard tracking (Phase 9, experimental). Never starts by itself: the
   * player turns it on with the camera open. `fusion` lets it re-weight positions.
   */
  vision: { calibration: FretboardCalibration | null; refFret: number; fusion: boolean; weight: number; maxFps: number; showOverlay: boolean };
  /** optional local WebSocket bridge for an independent OBS Browser Source (e.g. ws://localhost:8787), '' = off */
  bridgeUrl: string;
  page: Page;
}

export const DEFAULT_COLORS: NoteColors = {
  live: '#2bf08a',
  root: '#e3344e',
  chord: '#2e6bff',
  scale: '#f4f4f5',
  target: '#ffd43b',
  outside: '#ff8a1f',
  recent: '#a86bff',
};

/** Colour presets (Phase 5, §24). Okabe–Ito is distinguishable with the common colour-vision deficiencies. */
export const COLOR_PRESETS: Record<'default' | 'colorblind' | 'high-contrast', NoteColors> = {
  default: DEFAULT_COLORS,
  colorblind: { live: '#009e73', root: '#d55e00', chord: '#0072b2', scale: '#f4f4f5', target: '#f0e442', outside: '#e69f00', recent: '#cc79a7' },
  'high-contrast': { live: '#00ff66', root: '#ff1744', chord: '#2979ff', scale: '#ffffff', target: '#ffea00', outside: '#ff9100', recent: '#d500f9' },
};

export const DEFAULT_SETTINGS: Settings = {
  tuningId: 'standard',
  tuning: STANDARD.strings,
  capo: 0,
  fretCount: 22,
  orientation: 'horizontal',
  leftHanded: false,
  zoom: 1,
  markerScale: 1,
  labelMode: 'name',
  spacing: 'realistic',
  viewRange: [0, 22],
  theme: 'rosewood',
  colors: DEFAULT_COLORS,
  showFretNumbers: true,
  fadeSec: 3,
  noteGlow: true,
  velocitySize: true,
  strengthOpacity: true,
  autoFocus: false,
  focusFrets: 7,
  focusMs: 450,
  focusNotes: 3,
  viewMode: 'full',
  perfHistory: false,
  perfTuner: true,
  perfInsight: true,
  perfBacking: false,
  positionMode: 'smart',
  playRange: [5, 9],
  playingStyle: 'balanced',
  positionEngine: 'beam',
  positionHypotheses: 8,
  tabDistortion: false,
  tabDistortionStyle: 'blues',
  hexKeyPc: 9,
  hexScaleId: 'minor-hexatonic',
  cmTuneId: 'ode-to-joy',
  cmLevel: 'melody',
  cmArea: 'low',
  handSpanLimit: true,
  handSpanFrets: 4,
  handSpanStrictness: 'normal',
  comfortLimit: true,
  comfortLowFret: 17,
  comfortMidFret: 19,
  regionLock: null,
  timbreEvidence: false,
  showAlternatives: true,
  showRecent: true,
  keyPc: 9,
  scaleId: 'minor-pentatonic',
  customScale: [0, 3, 5, 7, 10],
  showScale: true,
  scalePattern: 'full',
  chordRootPc: null,
  chordTypeId: null,
  showChord: false,
  deviceId: '',
  a4: 440,
  bufferSize: 2048,
  algorithm: 'mpm',
  detectionMode: 'mono',
  inputGainDb: 0,
  gateDb: -52,
  highPassHz: 60,
  lowPassHz: 5000,
  clarityThreshold: 0.85,
  inputChannel: 'auto',
  detectionProfile: 'clean',
  customTracker: {},
  midiInputId: '',
  midiBendRange: 2,
  midiChannelMap: [6, 5, 4, 3, 2, 1],
  improvEnabled: false,
  suggestNearby: true,
  explainNotes: false,
  progression: [
    { rootPc: 9, typeId: 'm7' },
    { rootPc: 2, typeId: 'm7' },
    { rootPc: 4, typeId: '7' },
    { rootPc: 9, typeId: 'm7' },
  ],
  progressionBeats: 4,
  progressionBpm: 80,
  overlay: { background: 'transparent', orientation: 'vertical', width: 360, height: 900, textScale: 1, showFretNumbers: true, showScale: true, noteScale: 1, delayMs: 0, showChordName: true, trails: true, fretRange: null, hideStatus: false },
  bridgeUrl: '',
  camera: { deviceId: '', resolution: '720p', mirror: true, zoom: 1, panX: 0, panY: 0, layout: 'side' },
  perfCamera: false,
  vision: { calibration: null, refFret: 12, fusion: true, weight: 0.5, maxFps: 20, showOverlay: true },
  page: 'live',
};

const LS_KEY = 'fretboard-live:settings:v1';

function loadSettings(): Settings {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LS_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_SETTINGS, ...parsed, colors: { ...DEFAULT_COLORS, ...parsed.colors }, overlay: { ...DEFAULT_SETTINGS.overlay, ...parsed.overlay }, camera: { ...DEFAULT_SETTINGS.camera, ...parsed.camera }, vision: { ...DEFAULT_SETTINGS.vision, ...parsed.vision } };
    }
  } catch {
    /* ignore corrupt settings */
  }
  return DEFAULT_SETTINGS;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** Highest comfortable fret per string from settings (null = no limit). */
export function settingsMaxFrets(s: Settings): number[] | null {
  return s.comfortLimit ? comfortFrets(s.tuning.length, s.fretCount, s.comfortLowFret, s.comfortMidFret) : null;
}

/** The playable hand-span rule chosen in settings (null = off). */
export function settingsHandSpan(s: Settings): HandSpan | null {
  return handSpanFor(s.handSpanLimit, s.handSpanFrets, s.handSpanStrictness);
}

export const settingsStore = createStore<Settings>(loadSettings(), (s) => {
  if (typeof localStorage === 'undefined') return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => localStorage.setItem(LS_KEY, JSON.stringify(s)), 250);
});

export const useSettings = <S,>(sel: (s: Settings) => S) => useStore(settingsStore, sel);
export const setSettings = settingsStore.set;

// ----------------------------------------------------------------------------
// Live (non-persisted) state
// ----------------------------------------------------------------------------

export type Source = 'live' | 'simulation' | 'midi';

/**
 * Per-note detection evidence. These are different quantities and are kept apart:
 * none of them is a calibrated probability.
 */
export interface DetectionInfo {
  /** which detector produced the note */
  kind: 'mono-pitch' | 'poly-salience' | 'fused' | 'midi';
  /** hybrid mode: which detector produced the note, and whether only the fast one has heard it */
  origin?: 'mono' | 'poly';
  provisional?: boolean;
  /** MPM/YIN periodicity of the frame that started the note (signal clarity, 0..1) */
  clarity?: number;
  /** monophonic tracker score: clarity × pitch stability (heuristic, 0..1) */
  pitchConfidence?: number;
  /** polyphonic: salience relative to the strongest note in the same analysis (0..1) */
  salience?: number;
  /** polyphonic: absolute harmonic-summation strength above the noise floor */
  strength?: number;
  /** polyphonic: in how many of the last 3 analyses the note appeared */
  support?: number;
}

export interface ActiveNote {
  id: number;
  midi: number;
  freq: number;
  cents: number;
  /**
   * Display strength 0..1 used for marker opacity and meters: the tracker score for
   * monophonic notes, relative salience for polyphonic notes, 1 for MIDI. A heuristic,
   * not a probability — see `detection` for the underlying values.
   */
  confidence: number;
  detection?: DetectionInfo;
  /** 0..1. MIDI: the real note-on velocity. Audio: estimated from the attack RMS (`velocityEstimated`). */
  velocity?: number;
  velocityEstimated?: boolean;
  /** audio-clock time of the onset (seconds) when known */
  audioTime?: number;
  start: number; // performance.now() ms
  source: Source;
  /** exact string (MIDI per-string input) */
  string?: number;
  fret?: number;
  /** smart estimate */
  estimate?: { string: number; fret: number; probability: number; alternatives: { string: number; fret: number; probability: number }[] };
}

export interface ReleasedNote extends ActiveNote {
  end: number; // performance.now() ms
}

export interface HistoryItem {
  id: number;
  midi: number;
  name: string;
  start: number;
  duration: number;
  source: Source;
  string?: number;
  fret?: number;
  estimated: boolean;
  articulation?: string;
}

export interface Diagnostics {
  rms: number;
  peak: number;
  clipping: boolean;
  gateOpen: boolean;
  rawFreq: number;
  clarity: number;
  octaveCorrected: boolean;
  procMs: number;
  polyMs: number;
  sampleRate: number;
  bufferSize: number;
  hop: number;
  baseLatencyMs: number;
  windowLatencyMs: number;
  /** pipeline delay from the end of the analysed audio to the UI, measured */
  pipelineMs: number;
  /** onset → detection measured with the built-in test-tone generator */
  measuredDetectMs: number | null;
  framesPerSec: number;
  /** audio capture path: AudioWorklet, or the ScriptProcessor fallback */
  capture: 'worklet' | 'script-processor' | null;
  /** analysis window actually in use (raised automatically for low tunings) */
  effectiveWindow: number;
  /** detector search range for the configured instrument */
  rangeMinMidi: number;
  rangeMaxMidi: number;
  /** AudioContext state ('running', 'suspended', 'interrupted', 'closed') */
  contextState: string;
  /** automatic restarts after an engine fault in this session */
  recoveries: number;
}

export type PermissionState = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unsupported' | 'insecure';

export interface ChordShapeInfo {
  /** fret per string (low first), null = not played; null shape when nothing is playable */
  shape: (number | null)[] | null;
  fingers: number;
  barre: { fret: number; fromString: number; toString: number } | null;
  /** relative weight of this fingering among the alternatives (heuristic) */
  weight: number;
  ambiguous: boolean;
  alternatives: number;
  reason?: string;
}

export interface LiveState {
  /** unified input state (see InputStateMachine) — the single source of truth for what is active */
  input: InputState;
  /** channels of the current audio input, and the one in use (-1 = mix) */
  channelInfo: { count: number; active: number };
  listening: boolean;
  source: Source;
  status: string;
  error: string | null;
  permission: PermissionState;
  devices: MediaDeviceInfo[];
  activeNotes: ActiveNote[];
  released: ReleasedNote[];
  history: HistoryItem[];
  tracker: TrackerState;
  technique: TechniqueState | null;
  polyNotes: number[];
  diag: Diagnostics;
  tab: TabEvent[];
  tabStart: number | null;
  recording: boolean;
  pcHistogram: number[];
  midiAvailable: boolean;
  midiInputs: { id: string; name: string }[];
  midiStatus: string;
  heat: Record<string, number>;
  /** estimated playing region (never a measured hand position) */
  region: Region | null;
  /** playable shape of the current simultaneous notes (Phase 4 solver); an estimate */
  chordShape: ChordShapeInfo | null;
  /** number of learned fingering corrections stored locally */
  learnedCorrections: number;
  /** string-timbre calibration samples stored, and the step waiting for a note */
  timbreSamples: number;
  timbreCapture: { midi: number; string: number } | null;
  sessionStart: number | null;
  noteDurationMs: number;
}

export const EMPTY_DIAG: Diagnostics = {
  rms: 0, peak: 0, clipping: false, gateOpen: false, rawFreq: 0, clarity: 0, octaveCorrected: false, procMs: 0, polyMs: 0,
  sampleRate: 0, bufferSize: 0, hop: 0, baseLatencyMs: 0, windowLatencyMs: 0, pipelineMs: 0, measuredDetectMs: null, framesPerSec: 0, capture: null,
  effectiveWindow: 0, rangeMinMidi: 0, rangeMaxMidi: 0, contextState: 'closed', recoveries: 0,
};

export const liveStore = createStore<LiveState>({
  input: INITIAL_INPUT_STATE,
  channelInfo: { count: 0, active: 0 },
  listening: false,
  source: 'live',
  status: 'Idle',
  error: null,
  permission: 'unknown',
  devices: [],
  activeNotes: [],
  released: [],
  history: [],
  tracker: NoteTracker.emptyState(),
  technique: null,
  polyNotes: [],
  diag: EMPTY_DIAG,
  tab: [],
  tabStart: null,
  recording: true,
  pcHistogram: Array(12).fill(0),
  midiAvailable: false,
  midiInputs: [],
  midiStatus: 'Not connected',
  heat: {},
  region: null,
  chordShape: null,
  learnedCorrections: 0,
  timbreSamples: 0,
  timbreCapture: null,
  sessionStart: null,
  noteDurationMs: 0,
});

export const useLive = <S,>(sel: (s: LiveState) => S) => useStore(liveStore, sel);
