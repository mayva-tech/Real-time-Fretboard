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
 *  - palm mute: dark, muffled thump that dies in ~0.1 s; harmonic: bell-like, nearly pure tone.
 * And played with dynamics, not as identical notes that stop:
 *  - loudness follows each note's measured picking strength, with the contrast widened
 *    (ranked across the tab) so soft and hard notes are heard; accents (`accent`) louder
 *    still, and harder notes brighter, as a harder pick is;
 *  - the first note after a rest and the top note of a phrase are leaned on slightly;
 *  - notes sustain: each rings until the next note on its string, at least a little past
 *    its measured end, and the last note of a phrase (before a rest) rings out.
 * `expressive: false` gives the plain rendering (measured velocity only, short tails).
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
  /** dynamics, accents and sustain (default true) */
  expressive?: boolean;
  /** amp tone: clean (default), blues overdrive or metal high gain (see ampTone) */
  tone?: AmpTone;
}

export type AmpTone = 'clean' | 'blues' | 'metal';

/** RBJ biquad, in place. */
function biquad(x: Float32Array, sr: number, type: 'lp' | 'hp' | 'peak', f: number, q: number, gainDb = 0): void {
  const w = (2 * Math.PI * f) / sr, cw = Math.cos(w), al = Math.sin(w) / (2 * q), A = Math.pow(10, gainDb / 40);
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
  if (type === 'lp') { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else if (type === 'hp') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else { b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; }
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i];
    const y = (b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x0; y2 = y1; y1 = y;
    x[i] = y;
  }
}

/**
 * Electric guitar amp, in place: tighten the lows, push the mids/highs into the
 * clipper, clip, then a 4×12 cabinet-like band limit.
 *  - blues: medium gain (≈ ×14) into an asymmetric soft clipper (even harmonics, touch
 *    sensitive: soft picking stays cleaner), mid hump around 800 Hz, warm top (3.6 kHz);
 *  - metal: two high-gain stages (≈ ×60 in all), tight low end (HP 140 Hz before the
 *    clip), scooped mids (−6 dB at 500 Hz), presence at 2.5 kHz, top cut at 5 kHz.
 * Level is matched to the clean signal's RMS so the toggle does not jump in volume.
 */
export function ampTone(x: Float32Array, sr: number, tone: AmpTone): void {
  if (tone === 'clean' || !x.length) return;
  let e0 = 0;
  for (let i = 0; i < x.length; i++) e0 += x[i] * x[i];
  if (e0 === 0) return;
  const metal = tone === 'metal';
  biquad(x, sr, 'hp', metal ? 140 : 90, 0.707);
  biquad(x, sr, 'peak', metal ? 1200 : 800, 0.8, metal ? 6 : 4);
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  const norm = 1 / (peak || 1);
  if (metal) {
    const bias = 0.1, off = Math.tanh(bias);
    for (let i = 0; i < x.length; i++) {
      const a = Math.tanh(x[i] * norm * 9 + bias) - off;
      x[i] = Math.tanh(a * 7);
    }
    biquad(x, sr, 'peak', 500, 0.9, -6);
    biquad(x, sr, 'peak', 2500, 1, 3);
    biquad(x, sr, 'lp', 5000, 0.707);
    biquad(x, sr, 'lp', 5000, 0.707);
    biquad(x, sr, 'hp', 80, 0.707);
  } else {
    const bias = 0.25, off = Math.tanh(bias);
    for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * norm * 14 + bias) - off;
    biquad(x, sr, 'lp', 3600, 0.707);
    biquad(x, sr, 'lp', 4200, 0.707);
    biquad(x, sr, 'hp', 70, 0.707);
  }
  let e1 = 0;
  for (let i = 0; i < x.length; i++) e1 += x[i] * x[i];
  // a distorted guitar sounds louder at the same RMS: sit a little under the clean level
  const g = e1 > 0 ? 0.8 * Math.sqrt(e0 / e1) : 0;
  for (let i = 0; i < x.length; i++) x[i] *= g;
}

/** A rest this long ends a phrase: the note before it rings out. */
const PHRASE_REST = 0.45;

/**
 * Loudness (0..1.3) and pick brightness for each note of a time-sorted tab: picking
 * strength ranked across the tab (0.45…1), then accents, phrase starts and phrase tops.
 */
export function noteDynamics(sorted: TabEvent[]): { gain: number; bright: number; ring: number }[] {
  const vel = sorted.map((n) => n.velocity ?? 0.6);
  const order = vel.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const rank = new Array<number>(sorted.length);
  order.forEach(([, i], k) => { rank[i] = sorted.length > 1 ? k / (sorted.length - 1) : 0.6; });
  // equal velocities share a rank
  for (let k = 1; k < order.length; k++) if (order[k][0] === order[k - 1][0]) rank[order[k][1]] = rank[order[k - 1][1]];
  // phrases: split at rests
  const phraseTop = new Set<number>();
  let p0 = 0;
  for (let i = 1; i <= sorted.length; i++) {
    const endOfPhrase = i === sorted.length || sorted[i].start - (sorted[i - 1].start + Math.max(0.05, sorted[i - 1].duration)) > PHRASE_REST;
    if (!endOfPhrase) continue;
    if (i - p0 >= 3) {
      let top = p0;
      for (let k = p0; k < i; k++) if (sorted[k].midi > sorted[top].midi) top = k;
      phraseTop.add(top);
    }
    p0 = i;
  }
  return sorted.map((n, i) => {
    const after = i > 0 ? n.start - (sorted[i - 1].start + Math.max(0.05, sorted[i - 1].duration)) : Infinity;
    const next = i + 1 < sorted.length ? sorted[i + 1].start - (n.start + Math.max(0.05, n.duration)) : Infinity;
    let gain = 0.45 + 0.55 * rank[i];
    if (n.accent) gain *= 1.3;
    if (after > PHRASE_REST) gain *= 1.08;
    if (phraseTop.has(i)) gain *= 1.08;
    const bright = Math.min(0.85, 0.3 + 0.4 * Math.min(1, gain) + (n.accent ? 0.15 : 0));
    // tail past the measured end: a phrase's last note rings out
    const ring = next > PHRASE_REST ? 1.4 : 0.35;
    return { gain: Math.min(1.3, gain), bright, ring };
  });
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
  const maxRing = o.maxRing ?? (o.expressive === false ? 2.5 : 3.5);
  const sorted = [...tab].sort((a, b) => a.start - b.start);
  const expressive = o.expressive !== false;
  const dyn = expressive ? noteDynamics(sorted) : null;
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
    const d = dyn?.[i];
    const tail = d ? d.ring : 0.15;
    const ring = Math.min(muted ? (d ? 0.26 : 0.18) : maxRing, Math.max(muted ? 0.1 : minRing, n.duration + tail), stopAt[i] - n.start);
    if (ring <= 0.01) return;
    const legato = LEGATO.has(art);
    const amp = (d ? 0.62 * d.gain * (muted ? 1.15 : 1) : 0.25 + 0.45 * (n.velocity ?? 0.6)) * (legato ? 0.6 : 1);
    const freq = midiToFreq(n.midi, o.a4 ?? 440);
    const len = Math.ceil((ring + 0.03) * sr);
    let tone: Float32Array;
    if (art === 'harmonic') tone = harmonicTone(freq, sr, ring + 0.03, amp * 0.8);
    else {
      const bright = muted ? 0.06 : legato ? 0.15 : d ? d.bright : 0.55;
      const hasPitch = !!n.pitchCents?.length || art === 'vibrato' || art === 'bend' || art === 'slide';
      // a bend reads the string faster: give the source enough length for +5 semitones
      const src = synthPluck(freq, sr, hasPitch ? (ring + 0.03) * 1.35 : ring + 0.03, amp, n.id + 1, bright);
      tone = hasPitch ? bentTone(src, len, sr, (t) => techniqueCents(n, t, prevMidi)) : src;
      if (muted) {
        // the palm: highs gone at once (one-pole low-pass ~800 Hz) and a quick death
        const a = Math.exp((-2 * Math.PI * 800) / sr), tau = (d ? 0.075 : 0.05) * sr;
        let lp = 0;
        for (let k = 0; k < tone.length; k++) { lp = (1 - a) * tone[k] + a * lp; tone[k] = (d ? lp * 1.8 : tone[k]) * Math.exp(-k / tau); }
      }
      if (legato) { const fi = Math.round(0.004 * sr); for (let k = 0; k < fi && k < tone.length; k++) tone[k] *= k / fi; }
    }
    const s0 = Math.round(n.start * sr);
    const m = Math.min(tone.length, len, out.length - s0);
    // release: short when the next note on the string stops it, a gentle fade when it rings out
    const rel = Math.min(m, Math.round((d && stopAt[i] - n.start > ring + 0.01 ? 0.25 : 0.03) * sr));
    for (let k = 0; k < m; k++) {
      const g = k >= m - rel ? (m - k) / rel : 1;
      out[s0 + k] += tone[k] * g;
    }
  });
  ampTone(out, sr, o.tone ?? 'clean');
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0.95) for (let i = 0; i < out.length; i++) out[i] *= 0.95 / peak;
  return out;
}
