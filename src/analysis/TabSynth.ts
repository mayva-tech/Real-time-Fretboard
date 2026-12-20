import { synthPluck } from '../audio/ToneGenerator';
import { midiToFreq } from '../utils/FrequencyUtils';
import type { TabEvent } from '../guitar/TablatureGenerator';

/**
 * Renders a tablature as plucked-string audio (Karplus–Strong), the way the tab
 * would be played: a note rings until its duration ends or the next note on the
 * same string stops it (one string can sound one note), legato notes are softer
 * (hammer-on / pull-off / slide are not re-picked). Used to listen to the tab on
 * its own or together with the recording, and by the tab review to compare.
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
const DEFAULT_MIN_RING = 0.25;
const DEFAULT_MAX_RING = 2.5;

/** Per-note ring end times matching `renderTab` (same-string stop + min/max ring). */
export function tabRingEnds(tab: TabEvent[], minRing = DEFAULT_MIN_RING, maxRing = DEFAULT_MAX_RING): { note: TabEvent; end: number }[] {
  const sorted = [...tab].sort((a, b) => a.start - b.start || a.id - b.id);
  const nextOnString = new Map<number, number>();
  const stopAt = new Array<number>(sorted.length);
  for (let i = sorted.length - 1; i >= 0; i--) {
    const n = sorted[i];
    stopAt[i] = nextOnString.get(n.string) ?? Infinity;
    nextOnString.set(n.string, n.start);
  }
  return sorted.map((n, i) => ({
    note: n,
    end: Math.min(n.start + Math.min(maxRing, Math.max(minRing, n.duration + 0.15)), stopAt[i]),
  }));
}

/** Notes that would still be ringing at time `t` during tab playback (for fretboard / table highlight). */
export function soundingTabAt(tab: TabEvent[], t: number, minRing = DEFAULT_MIN_RING, maxRing = DEFAULT_MAX_RING): TabEvent[] {
  return tabRingEnds(tab, minRing, maxRing).filter(({ note, end }) => note.start <= t && t < end).map(({ note }) => note);
}

export function renderTab(tab: TabEvent[], o: TabSynthOptions): Float32Array {
  const sr = o.sampleRate;
  const minRing = o.minRing ?? DEFAULT_MIN_RING;
  const maxRing = o.maxRing ?? DEFAULT_MAX_RING;
  const rings = tabRingEnds(tab, minRing, maxRing);
  const end = o.duration ?? rings.reduce((m, r) => Math.max(m, r.end + 0.3), 0);
  const out = new Float32Array(Math.max(1, Math.ceil(end * sr)));
  for (const { note: n, end: noteEnd } of rings) {
    if (n.start >= end) continue;
    const ring = noteEnd - n.start;
    if (ring <= 0.01) continue;
    const amp = 0.25 + 0.45 * (n.velocity ?? 0.6);
    const tone = synthPluck(midiToFreq(n.midi, o.a4 ?? 440), sr, ring + 0.03, LEGATO.has(n.articulation ?? '') ? amp * 0.6 : amp, n.id + 1, 0.55);
    const s0 = Math.round(n.start * sr);
    const len = Math.min(tone.length, out.length - s0);
    // short release so a stopped string does not click
    const rel = Math.min(len, Math.round(0.03 * sr));
    for (let k = 0; k < len; k++) {
      const g = k >= len - rel ? (len - k) / rel : 1;
      out[s0 + k] += tone[k] * g;
    }
  }
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0.95) for (let i = 0; i < out.length; i++) out[i] *= 0.95 / peak;
  return out;
}
