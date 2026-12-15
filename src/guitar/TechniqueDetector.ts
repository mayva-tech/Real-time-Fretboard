export type BendStep = 'none' | 'quarter' | 'half' | 'whole' | '1½ step';

export interface BendInfo {
  active: boolean;
  startMidi: number;
  currentCents: number; // above the fretted note
  step: BendStep;
  targetMidi: number;
  /** cents away from the nearest standard bend target */
  targetError: number;
}

export interface VibratoInfo {
  detected: boolean;
  rateHz: number;
  depthCents: number; // ± peak deviation
  consistency: number; // 0..1
  averageCents: number;
}

export interface TechniqueState {
  bend: BendInfo;
  vibrato: VibratoInfo;
  lastArticulation: { kind: string; estimated: boolean; time: number } | null;
}

const EMPTY_VIB: VibratoInfo = { detected: false, rateHz: 0, depthCents: 0, consistency: 0, averageCents: 0 };

export function classifyBend(cents: number): { step: BendStep; target: number; error: number } {
  const targets: [BendStep, number][] = [['quarter', 50], ['half', 100], ['whole', 200], ['1½ step', 300]];
  if (cents < 30) return { step: 'none', target: 0, error: cents };
  let best = targets[0];
  for (const t of targets) if (Math.abs(cents - t[1]) < Math.abs(cents - best[1])) best = t;
  return { step: best[0], target: best[1], error: cents - best[1] };
}

/**
 * Analyses the pitch trajectory of the currently held note to estimate bends
 * and vibrato. All results from plain audio are estimates.
 */
export class TechniqueDetector {
  private track: { t: number; c: number }[] = [];
  private anchor: number | null = null;
  state: TechniqueState = { bend: emptyBend(), vibrato: EMPTY_VIB, lastArticulation: null };

  noteOn(midi: number, time: number, articulation: string, estimated: boolean): void {
    this.anchor = midi;
    this.track = [];
    this.state = {
      bend: emptyBend(midi),
      vibrato: EMPTY_VIB,
      lastArticulation: articulation !== 'picked' ? { kind: articulation, estimated, time } : this.state.lastArticulation,
    };
  }

  noteOff(): void {
    this.anchor = null;
    this.track = [];
    this.state = { ...this.state, bend: { ...this.state.bend, active: false } };
  }

  /** cents = deviation of the sounding pitch from the anchored note */
  update(time: number, cents: number): TechniqueState {
    if (this.anchor === null) return this.state;
    this.track.push({ t: time, c: cents });
    while (this.track.length && time - this.track[0].t > 1.2) this.track.shift();

    const cls = classifyBend(cents);
    const bend: BendInfo = {
      active: cents >= 30,
      startMidi: this.anchor,
      currentCents: Math.max(0, cents),
      step: cls.step,
      targetMidi: this.anchor + Math.round(cls.target / 100),
      targetError: cls.error,
    };
    const vibrato = analyseVibrato(this.track);
    this.state = { ...this.state, bend, vibrato };
    return this.state;
  }
}

function emptyBend(midi = 0): BendInfo {
  return { active: false, startMidi: midi, currentCents: 0, step: 'none', targetMidi: midi, targetError: 0 };
}

export function analyseVibrato(track: { t: number; c: number }[]): VibratoInfo {
  if (track.length < 20) return EMPTY_VIB;
  const span = track[track.length - 1].t - track[0].t;
  if (span < 0.35) return EMPTY_VIB;
  const avg = track.reduce((a, p) => a + p.c, 0) / track.length;
  // light smoothing (3-point) and detrend
  const d = track.map((p, i) => {
    const a = track[Math.max(0, i - 1)].c, b = track[Math.min(track.length - 1, i + 1)].c;
    return (a + p.c + b) / 3 - avg;
  });
  const crossings: number[] = [];
  for (let i = 1; i < d.length; i++) {
    if ((d[i - 1] < 0 && d[i] >= 0) || (d[i - 1] > 0 && d[i] <= 0)) {
      const frac = d[i - 1] / (d[i - 1] - d[i]);
      crossings.push(track[i - 1].t + frac * (track[i].t - track[i - 1].t));
    }
  }
  if (crossings.length < 4) return { ...EMPTY_VIB, averageCents: avg };
  const halves = crossings.slice(1).map((c, i) => c - crossings[i]);
  const meanHalf = halves.reduce((a, b) => a + b, 0) / halves.length;
  const sd = Math.sqrt(halves.reduce((a, b) => a + (b - meanHalf) ** 2, 0) / halves.length);
  const rate = 1 / (2 * meanHalf);
  // depth: mean absolute extreme between successive crossings
  const peaks: number[] = [];
  let ci = 0, cur = 0;
  for (let i = 0; i < d.length; i++) {
    if (ci < crossings.length && track[i].t > crossings[ci]) {
      if (cur) peaks.push(cur);
      cur = 0;
      ci++;
    }
    if (Math.abs(d[i]) > Math.abs(cur)) cur = d[i];
  }
  const depth = peaks.length ? peaks.reduce((a, b) => a + Math.abs(b), 0) / peaks.length : 0;
  const detected = rate >= 2.5 && rate <= 12 && depth >= 8;
  return {
    detected,
    rateHz: rate,
    depthCents: depth,
    consistency: Math.max(0, Math.min(1, 1 - sd / meanHalf)),
    averageCents: avg,
  };
}
