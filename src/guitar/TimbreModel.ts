import { TIMBRE_FEATURES } from '../audio/TimbreFeatures';

/**
 * Per-guitar string-timbre model built from a calibration (Phase 3, §16 — EXPERIMENTAL).
 *
 * The player plays the same pitch on different strings; each sample stores
 * (midi, string, features). For a new note, only samples within ±4 semitones are
 * used (timbre changes with pitch), and each string with enough samples gets a
 * diagonal-Gaussian log-likelihood. Strings without nearby samples are left
 * neutral, so the model never argues about positions it has not heard.
 *
 * Output is relative evidence for the position tracker, capped there. It is not a
 * string classifier and has not been validated on a real guitar.
 */

export const TIMBRE_STORAGE_KEY = 'fretboard-live:timbre-calibration';

export interface TimbreSample {
  midi: number;
  string: number;
  features: number[];
}

/** Calibration steps: the same pitch on several strings. */
export const CALIBRATION_STEPS: { midi: number; string: number; fret: number }[] = [
  { midi: 57, string: 3, fret: 2 }, { midi: 57, string: 2, fret: 7 }, { midi: 57, string: 1, fret: 12 }, { midi: 57, string: 0, fret: 17 },
  { midi: 64, string: 5, fret: 0 }, { midi: 64, string: 4, fret: 5 }, { midi: 64, string: 3, fret: 9 }, { midi: 64, string: 2, fret: 14 },
];

const NEAR = 4;
const MIN_SAMPLES = 2;
const VAR_FLOOR = [0.05, 0.05, 0.05, 0.02, 0.05];

export class TimbreModel {
  samples: TimbreSample[] = [];

  constructor(samples: TimbreSample[] = []) {
    this.samples = samples.filter((s) => s.features.length === TIMBRE_FEATURES);
  }

  static load(storage: Pick<Storage, 'getItem'> | null = globalThis.localStorage ?? null): TimbreModel {
    try {
      const raw = storage?.getItem(TIMBRE_STORAGE_KEY);
      return new TimbreModel(raw ? (JSON.parse(raw) as TimbreSample[]) : []);
    } catch {
      return new TimbreModel();
    }
  }

  save(storage: Pick<Storage, 'setItem'> | null = globalThis.localStorage ?? null): void {
    try { storage?.setItem(TIMBRE_STORAGE_KEY, JSON.stringify(this.samples)); } catch { /* keep in memory */ }
  }

  add(sample: TimbreSample): void {
    this.samples.push(sample);
    if (this.samples.length > 400) this.samples.shift();
  }

  clear(): void {
    this.samples = [];
  }

  count(midi: number, string: number): number {
    return this.samples.filter((s) => s.midi === midi && s.string === string).length;
  }

  /** True once at least two strings have enough samples near some pitch. */
  get usable(): boolean {
    const strings = new Set<number>();
    for (const s of this.samples) if (this.samples.filter((x) => x.string === s.string && Math.abs(x.midi - s.midi) <= NEAR).length >= MIN_SAMPLES) strings.add(s.string);
    return strings.size >= 2;
  }

  /**
   * Natural-log likelihood per string index (length `strings`) for features heard at `midi`,
   * or null when fewer than two strings have nearby calibration samples. Strings without
   * nearby samples get the mean of the others (neutral).
   */
  evidence(midi: number, features: number[], strings: number): number[] | null {
    const ll: (number | null)[] = [];
    for (let s = 0; s < strings; s++) {
      const near = this.samples.filter((x) => x.string === s && Math.abs(x.midi - midi) <= NEAR);
      if (near.length < MIN_SAMPLES) { ll.push(null); continue; }
      let sum = 0;
      for (let f = 0; f < TIMBRE_FEATURES; f++) {
        const xs = near.map((x) => x.features[f]);
        const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
        const v = Math.max(VAR_FLOOR[f], xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
        sum += -0.5 * ((features[f] - mean) ** 2 / v + Math.log(2 * Math.PI * v));
      }
      ll.push(sum);
    }
    const known = ll.filter((x): x is number => x !== null);
    if (known.length < 2) return null;
    const neutral = known.reduce((a, b) => a + b, 0) / known.length;
    return ll.map((x) => x ?? neutral);
  }
}
