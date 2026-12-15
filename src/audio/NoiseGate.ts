import { gainToDb } from '../utils/FrequencyUtils';

/**
 * RMS noise gate with hysteresis and hold time, so that background noise
 * hovering near the threshold cannot flutter notes on and off.
 */
export class NoiseGate {
  thresholdDb: number;
  hysteresisDb: number;
  holdSec: number;
  private open = false;
  private lastAbove = -Infinity;

  constructor(thresholdDb = -50, hysteresisDb = 6, holdSec = 0.05) {
    this.thresholdDb = thresholdDb;
    this.hysteresisDb = hysteresisDb;
    this.holdSec = holdSec;
  }

  process(rms: number, time: number): boolean {
    const db = gainToDb(rms);
    if (db >= this.thresholdDb) {
      this.open = true;
      this.lastAbove = time;
    } else if (this.open) {
      if (db < this.thresholdDb - this.hysteresisDb || time - this.lastAbove > this.holdSec * 4) {
        if (time - this.lastAbove >= this.holdSec) this.open = false;
      } else {
        this.lastAbove = time; // still inside hysteresis band
      }
    }
    return this.open;
  }

  get isOpen(): boolean {
    return this.open;
  }

  reset(): void {
    this.open = false;
    this.lastAbove = -Infinity;
  }
}

export function computeRms(frame: Float32Array, start = 0, end = frame.length): number {
  let s = 0;
  for (let i = start; i < end; i++) s += frame[i] * frame[i];
  return Math.sqrt(s / Math.max(1, end - start));
}

export function computePeak(frame: Float32Array): number {
  let p = 0;
  for (let i = 0; i < frame.length; i++) {
    const a = Math.abs(frame[i]);
    if (a > p) p = a;
  }
  return p;
}
