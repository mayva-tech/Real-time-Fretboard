import { guitarRange } from '../guitar/FretboardMapper';
import { midiToFreq } from '../utils/FrequencyUtils';

/**
 * The pitch range the detectors must cover, derived from the configured instrument
 * instead of fixed limits. Feeds both the monophonic (MPM/YIN) and the polyphonic
 * detector, so Drop C, B-standard, 7-string and 24-fret necks are not clipped.
 */
export interface InstrumentRange {
  /** lowest MIDI note the detectors must report */
  minMidi: number;
  /** highest MIDI note the detectors must report */
  maxMidi: number;
  /** lowest frequency (Hz) the monophonic detector searches, incl. a downward tolerance */
  minFreq: number;
  /** highest frequency (Hz) the monophonic detector searches, incl. bends */
  maxFreq: number;
  /** frequency of the lowest playable note minus half a semitone (no detune tolerance) */
  lowestNoteFreq: number;
}

export interface InstrumentSpec {
  tuning: number[];
  fretCount: number;
  capo?: number;
  a4?: number;
  /** semitones a string can be bent above its highest fret (default 3) */
  bendUpSemis?: number;
  /** semitones of downward tolerance below the lowest open string (default 1: slack / flat strings) */
  downTolSemis?: number;
}

export const DEFAULT_RANGE: InstrumentRange = rangeFor({ tuning: [40, 45, 50, 55, 59, 64], fretCount: 22 });

export function rangeFor(spec: InstrumentSpec): InstrumentRange {
  if (!spec.tuning.length) throw new Error('rangeFor: tuning needs at least one string');
  const a4 = spec.a4 ?? 440;
  const up = Math.max(0, spec.bendUpSemis ?? 3);
  const down = Math.max(0, spec.downTolSemis ?? 1);
  const [lo, hi] = guitarRange({ tuning: spec.tuning, fretCount: spec.fretCount, capo: spec.capo ?? 0 });
  const minMidi = lo;
  const maxMidi = hi + up;
  // half a semitone of extra margin on each side so detuned notes still round onto the grid
  return {
    minMidi,
    maxMidi,
    minFreq: midiToFreq(minMidi - down - 0.5, a4),
    maxFreq: midiToFreq(maxMidi + 0.5, a4),
    lowestNoteFreq: midiToFreq(minMidi - 0.5, a4),
  };
}

export function sameRange(a: InstrumentRange, b: InstrumentRange): boolean {
  return a.minMidi === b.minMidi && a.maxMidi === b.maxMidi && Math.abs(a.minFreq - b.minFreq) < 1e-6 && Math.abs(a.maxFreq - b.maxFreq) < 1e-6;
}

/**
 * Smallest analysis window (samples) that can resolve the lowest note.
 * YIN searches lags up to half the window, so it needs two periods of the lowest
 * searchable frequency. MPM (pitchy) is stable from about 1.5 periods of the lowest
 * playable note (verified by the pitch tests: low E at 1024 samples / 44.1 kHz).
 */
export function minWindowFor(range: InstrumentRange, sampleRate: number, algorithm: 'mpm' | 'yin'): number {
  if (algorithm === 'yin') return Math.ceil((2 * sampleRate) / range.minFreq);
  return Math.ceil((1.5 * sampleRate) / range.lowestNoteFreq);
}

/** The configured window, raised to the next power of two when it cannot resolve the lowest string. */
export function effectiveWindow(requested: number, range: InstrumentRange, sampleRate: number, algorithm: 'mpm' | 'yin'): number {
  const need = minWindowFor(range, sampleRate, algorithm);
  let n = requested;
  while (n < need && n < 8192) n *= 2;
  return n;
}
