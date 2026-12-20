import type { TabEvent } from './TablatureGenerator';

/**
 * When each tab note sounds. One model for the tab synth (what you hear), the ASCII glow, the
 * note table and the fretboard highlight, so they never disagree:
 *  - one string sounds one note: the next note on the same string stops it;
 *  - ring = duration + 0.15 s, clamped to [minRing, maxRing] so short detections are audible;
 *  - palm mute rings 0.1–0.18 s.
 * Notes on other strings keep ringing (a held bass note under a melody still sounds).
 */

export const DEFAULT_MIN_RING = 0.25;
export const DEFAULT_MAX_RING = 2.5;

export interface RingSpan {
  note: TabEvent;
  /** time (s) the note stops sounding */
  end: number;
  /** previous note on the same string (slide origin), else the previous note */
  prevMidi: number | null;
}

export function tabRingEnds(tab: TabEvent[], minRing = DEFAULT_MIN_RING, maxRing = DEFAULT_MAX_RING): RingSpan[] {
  const sorted = [...tab].sort((a, b) => a.start - b.start || a.id - b.id);
  const stopAt = new Array<number>(sorted.length);
  const nextOnString = new Map<number, number>();
  for (let i = sorted.length - 1; i >= 0; i--) {
    stopAt[i] = nextOnString.get(sorted[i].string) ?? Infinity;
    nextOnString.set(sorted[i].string, sorted[i].start);
  }
  const lastOnString = new Map<number, number>();
  return sorted.map((n, i) => {
    const prevMidi = lastOnString.get(n.string) ?? (i > 0 ? sorted[i - 1].midi : null);
    lastOnString.set(n.string, n.midi);
    const muted = n.articulation === 'palm-mute';
    const ring = Math.min(muted ? 0.18 : maxRing, Math.max(muted ? 0.1 : minRing, n.duration + 0.15), stopAt[i] - n.start);
    return { note: n, end: n.start + Math.max(0, ring), prevMidi };
  });
}

/** Ring spans sorted by start, for per-frame "what is sounding at t" queries. Build once per tab. */
export interface RingIndex { spans: RingSpan[]; starts: Float64Array; maxRing: number }

export function buildRingIndex(tab: TabEvent[], minRing = DEFAULT_MIN_RING, maxRing = DEFAULT_MAX_RING): RingIndex {
  const spans = tabRingEnds(tab, minRing, maxRing);
  return { spans, starts: Float64Array.from(spans, (s) => s.note.start), maxRing: Math.max(maxRing, minRing) };
}

/** Notes sounding at t, in start order: binary search, then a backwards scan bounded by the longest ring. */
export function soundingAt(index: RingIndex, t: number): TabEvent[] {
  const { starts, spans } = index;
  let lo = 0, hi = starts.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (starts[mid] <= t) lo = mid + 1; else hi = mid; }
  const out: TabEvent[] = [];
  for (let i = lo - 1; i >= 0 && starts[i] > t - index.maxRing - 1e-9; i--) if (t < spans[i].end) out.push(spans[i].note);
  return out.reverse();
}

export function soundingTabAt(tab: TabEvent[], t: number, minRing = DEFAULT_MIN_RING, maxRing = DEFAULT_MAX_RING): TabEvent[] {
  return soundingAt(buildRingIndex(tab, minRing, maxRing), t);
}
