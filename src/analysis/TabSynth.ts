import { synthPluck } from '../audio/ToneGenerator';
import { midiToFreq } from '../utils/FrequencyUtils';
import { contourAt } from '../guitar/PitchContour';
import type { TabEvent } from '../guitar/TablatureGenerator';

/**
 * Renders a tablature as plucked-string audio (Karplus–Strong), the way the tab
 * would be played, including its techniques:
 *  - one string sounds one note: the next note on the same string stops it;
 *  - the pitch follows the note's measured contour when there is one (bends,
 *    releases, vibrato, slides exactly as detected), otherwise a template for the
 *    articulation: vibrato (±30 cents, 5.5 Hz), bend (to the measured amount, or a
 *    whole tone), slide (glide in from the previous note on the string);
 *  - hammer-on / pull-off / slide: no pick attack (softer, darker, faded in);
 *  - palm mute: dark and short; harmonic: bell-like, nearly pure tone.
 * Used to listen to the tab alone or with the recording, and by the tab review.
 */

export interface TabSynthOptions {
  sampleRate: number;
  /** output length (s); defaults to the end of the last note */
  duration?: number;
  a4?: number;
  /** minimum ring time (s) so short detections are still audible */
  minRing?: number;
  /** cap on how long a note may ring (s) */
  maxRing?: number;
}

const LEGATO = new Set(['hammer-on', 'pull-off', 'slide', 'legato']);
const VIB_HZ = 5.5, VIB_CENTS = 30;

/** Pitch offset (cents from the written note) of a note at time t after its start. */
export function techniqueCents(n: TabEvent, t: number, prevMidi: number | null): number {
  const art = n.articulation ?? 'picked';
  const c = n.pitchCents;
  const span = c?.length ? Math.max(...c) - Math.min(...c) : 0;
  // the measured contour wins unless the tab names a technique the contour does not show
  const useContour = !!c?.length && !((art === 'bend' && Math.max(...c) < 60) || (art === 'vibrato' && span < 30));
  let cents = useContour ? contourAt(c!, t) : 0;
  if (!useContour) {
    if (art === 'vibrato') cents = VIB_CENTS * Math.min(1, t / 0.15) * Math.sin(2 * Math.PI * VIB_HZ * t);
    else if (art === 'bend') {
      const target = n.bendCents && n.bendCents >= 60 ? n.bendCents : 200;
      const x = Math.max(0, Math.min(1, (t - 0.04) / 0.16));
      cents = target * (x * x * (3 - 2 * x)); // smooth push up, then held
    }
  }
  if (art === 'slide' && (!useContour || Math.abs(c![0]) < 30)) {
    const from = ((prevMidi ?? n.midi - 2) - n.midi) * 100;
    const glide = Math.min(0.12, Math.max(0.04, n.duration * 0.4));
    if (t < glide) cents += from * (1 - t / glide);
  }
  return cents;
}

/** A note with a time-varying pitch: a pluck at the base pitch read back at 2^(cents/1200) speed. */
function bentTone(src: Float32Array, length: number, sr: number, centsAt: (t: number) => number): Float32Array {
  const out = new Float32Array(length);
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const k = Math.floor(phase);
    if (k + 1 >= src.length) break;
    const f = phase - k;
    out[i] = src[k] * (1 - f) + src[k + 1] * f;
    phase += Math.pow(2, centsAt(i / sr) / 1200);
  }
  return out;
}

/** Natural harmonic: mostly the fundamental, faint 2nd/3rd partials, soft attack, long decay. */
function harmonicTone(freq: number, sr: number, seconds: number, amp: number): Float32Array {
  const n = Math.floor(seconds * sr);
  const out = new Float32Array(n);
  const w = (2 * Math.PI * freq) / sr;
  for (let i = 0; i < n; i++) {
    const env = Math.min(1, i / (0.006 * sr)) * Math.exp(-i / (1.1 * sr));
    out[i] = amp * env * (Math.sin(w * i) + 0.12 * Math.sin(2 * w * i) + 0.04 * Math.sin(3 * w * i));
  }
  return out;
}

export function renderTab(tab: TabEvent[], o: TabSynthOptions): Float32Array {
  const sr = o.sampleRate;
  const minRing = o.minRing ?? 0.25;
  const maxRing = o.maxRing ?? 2.5;
  const sorted = [...tab].sort((a, b) => a.start - b.start);
  const end = o.duration ?? sorted.reduce((m, n) => Math.max(m, n.start + Math.max(n.duration, minRing) + 0.3), 0);
  const out = new Float32Array(Math.max(1, Math.ceil(end * sr)));
  // next start on the same string stops a note; the previous note on the string is where a slide comes from
  const nextOnString = new Map<number, number>();
  const stopAt = new Array<number>(sorted.length);
  for (let i = sorted.length - 1; i >= 0; i--) {
    const n = sorted[i];
    stopAt[i] = nextOnString.get(n.string) ?? Infinity;
    nextOnString.set(n.string, n.start);
  }
  const lastOnString = new Map<number, number>();
  sorted.forEach((n, i) => {
    const prevMidi = lastOnString.get(n.string) ?? (i > 0 ? sorted[i - 1].midi : null);
    lastOnString.set(n.string, n.midi);
    if (n.start >= end) return;
    const art = n.articulation ?? 'picked';
    const muted = art === 'palm-mute';
    const ring = Math.min(muted ? 0.18 : maxRing, Math.max(muted ? 0.1 : minRing, n.duration + 0.15), stopAt[i] - n.start);
    if (ring <= 0.01) return;
    const legato = LEGATO.has(art);
    const amp = (0.25 + 0.45 * (n.velocity ?? 0.6)) * (legato ? 0.6 : 1);
    const freq = midiToFreq(n.midi, o.a4 ?? 440);
    const len = Math.ceil((ring + 0.03) * sr);
    let tone: Float32Array;
    if (art === 'harmonic') tone = harmonicTone(freq, sr, ring + 0.03, amp * 0.8);
    else {
      const bright = muted ? 0.08 : legato ? 0.15 : 0.55;
      const hasPitch = !!n.pitchCents?.length || art === 'vibrato' || art === 'bend' || art === 'slide';
      // a bend reads the string faster: give the source enough length for +5 semitones
      const src = synthPluck(freq, sr, hasPitch ? (ring + 0.03) * 1.35 : ring + 0.03, amp, n.id + 1, bright);
      tone = hasPitch ? bentTone(src, len, sr, (t) => techniqueCents(n, t, prevMidi)) : src;
      if (muted) for (let k = 0; k < tone.length; k++) tone[k] *= Math.exp(-k / (0.05 * sr));
      if (legato) { const fi = Math.round(0.004 * sr); for (let k = 0; k < fi && k < tone.length; k++) tone[k] *= k / fi; }
    }
    const s0 = Math.round(n.start * sr);
    const m = Math.min(tone.length, len, out.length - s0);
    // short release so a stopped string does not click
    const rel = Math.min(m, Math.round(0.03 * sr));
    for (let k = 0; k < m; k++) {
      const g = k >= m - rel ? (m - k) / rel : 1;
      out[s0 + k] += tone[k] * g;
    }
  });
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0.95) for (let i = 0; i < out.length; i++) out[i] *= 0.95 / peak;
  return out;
}
