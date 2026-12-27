import { midiToFreq } from '../utils/FrequencyUtils';

/**
 * Per-note sound features measured from the recording, for the techniques that live in
 * how a note sounds rather than its pitch:
 *  - decay: how fast the note dies after its attack (dB/s), from the 5 ms RMS envelope
 *    between the attack peak and the next onset (or 0.25 s);
 *  - brightness: effective harmonic number, rms(x') / (rms(x)·2πf0/sr), over the first
 *    50 ms (1 for a pure tone; a pick attack on an open string is several times that);
 *  - level: attack peak (dBFS).
 */
export interface NoteSound { decayDbPerSec: number; brightness: number; levelDb: number; measuredSec: number }

const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-7));

/**
 * The attack of a note reported at `start`: detection comes up to ~0.1 s after the pick,
 * so look back (not past the previous note) for the 5 ms frame with the largest energy rise.
 */
export function attackTime(signal: Float32Array, sr: number, start: number, prevStart = -Infinity): number {
  const frame = Math.round(0.005 * sr);
  const from = Math.max(0, Math.round(Math.max(start - 0.13, prevStart + 0.03) * sr));
  const to = Math.min(signal.length - frame, Math.round((start + 0.02) * sr));
  let best = start, bestRise = 0, prev = -1;
  for (let i = from; i < to; i += frame) {
    let e = 0;
    for (let k = i; k < i + frame; k++) e += signal[k] * signal[k];
    if (prev >= 0) {
      const rise = e - prev;
      if (rise > bestRise) { bestRise = rise; best = i / sr; }
    }
    prev = e;
  }
  return best;
}

export function noteSound(signal: Float32Array, sr: number, midi: number, start: number, nextStart: number, a4 = 440): NoteSound | null {
  const s0 = Math.round(start * sr);
  const end = Math.min(signal.length, Math.round(Math.min(start + 0.25, nextStart - 0.012) * sr));
  const frame = Math.round(0.005 * sr);
  if (end - s0 < frame * 8) return null;
  const env: number[] = [];
  for (let i = s0; i + frame <= end; i += frame) {
    let e = 0;
    for (let k = i; k < i + frame; k++) e += signal[k] * signal[k];
    env.push(Math.sqrt(e / frame));
  }
  let pk = 0;
  for (let i = 1; i < Math.min(env.length, 8); i++) if (env[i] > env[pk]) pk = i;
  // least-squares slope of the dB envelope after the peak, up to any new attack the
  // tracker did not report (a re-pick it merged into this note): a jump of ≥ 6 dB
  const xs: number[] = [], ys: number[] = [];
  // skip the first 20 ms after the peak: the pick transient dies fast on any note
  for (let i = pk + 1; i < env.length; i++) {
    if (db(env[i]) - db(env[i - 1]) >= 6) break;
    if (i < pk + 5) continue;
    xs.push(i * 0.005); ys.push(db(env[i]));
  }
  if (xs.length < 5) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0, den = 0;
  for (let i = 0; i < xs.length; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; }
  const slope = den > 0 ? num / den : 0;
  // brightness over the first 50 ms
  const b1 = Math.min(end, s0 + Math.round(0.05 * sr));
  let ex = 0, ed = 0;
  for (let k = s0 + 1; k < b1; k++) { ex += signal[k] * signal[k]; const d = signal[k] - signal[k - 1]; ed += d * d; }
  const w = (2 * Math.PI * midiToFreq(midi, a4)) / sr;
  const brightness = ex > 0 ? Math.sqrt(ed / ex) / w : 0;
  return { decayDbPerSec: -slope, brightness, levelDb: db(env[pk]), measuredSec: (pk + 1 + xs.length) * 0.005 };
}

/**
 * A palm-muted note dies at PALM_MUTE_DECAY…NOTE_STOPPED dB/s (measured from 20 ms after
 * its peak); a note left ringing decays several times slower, and one faster than
 * NOTE_STOPPED was cut dead (stopped by the next pick), which is not a mute.
 */
export const PALM_MUTE_DECAY = 85;
export const NOTE_STOPPED = 250;
/** An accent is this much louder (dB) than the median of its neighbours of the same kind. */
export const ACCENT_DB = 2.5;

type SoundNote = { midi: number; start: number; articulation: string; accent?: boolean; levelDb?: number };

/**
 * Marks palm mutes (picked notes that die at PALM_MUTE_DECAY…NOTE_STOPPED) and accents
 * (notes ACCENT_DB louder than their ±4 neighbours of the same kind: muted vs open) in
 * time-sorted single notes. Notes too short to measure keep their articulation.
 * A note stopped early by the fretting hand (staccato) also dies fast and is reported as
 * palm-muted: the two differ mainly in how dark they sound.
 */
export function markSoundTechniques(notes: SoundNote[], signal: Float32Array, sr: number, a4 = 440): void {
  const attacks = notes.map((n, i) => attackTime(signal, sr, n.start, i ? notes[i - 1].start : -Infinity));
  const feats = notes.map((n, i) => noteSound(signal, sr, n.midi, attacks[i], i + 1 < notes.length ? attacks[i + 1] : Infinity, a4));
  notes.forEach((n, i) => {
    const f = feats[i];
    if (!f) return;
    n.levelDb = Math.round(f.levelDb * 10) / 10;
    if (n.articulation === 'picked' && f.measuredSec >= 0.06 && f.decayDbPerSec >= PALM_MUTE_DECAY && f.decayDbPerSec <= NOTE_STOPPED) n.articulation = 'palm-mute';
  });
  notes.forEach((n, i) => {
    if (n.levelDb === undefined) return;
    const muted = n.articulation === 'palm-mute';
    const near: number[] = [];
    for (let k = Math.max(0, i - 4); k <= Math.min(notes.length - 1, i + 4); k++) {
      if (k !== i && notes[k].levelDb !== undefined && (notes[k].articulation === 'palm-mute') === muted) near.push(notes[k].levelDb!);
    }
    if (near.length < 2) return;
    near.sort((a, b) => a - b);
    const med = near[Math.floor(near.length / 2)];
    n.accent = n.articulation !== 'hammer-on' && n.articulation !== 'pull-off' && n.levelDb >= med + ACCENT_DB;
  });
}
