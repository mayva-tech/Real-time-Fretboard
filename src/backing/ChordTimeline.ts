/**
 * Chord timeline of a backing track (Phase 6, §27). Times are in seconds of the
 * track itself, so changing the playback speed never breaks the synchronisation.
 */
export interface TimelineChord {
  /** start time in track seconds */
  t: number;
  rootPc: number;
  typeId: string;
  /** where the entry came from; estimated entries carry a score */
  source: 'progression' | 'manual' | 'estimated';
  score?: number;
}

/** Repeats a progression from `offset` to the end of the track at the given tempo. */
export function timelineFromProgression(
  progression: { rootPc: number; typeId: string }[],
  bpm: number,
  beatsPerChord: number,
  offset: number,
  duration: number,
): TimelineChord[] {
  if (!progression.length || bpm <= 0 || beatsPerChord <= 0 || !(duration > 0)) return [];
  const len = (60 / bpm) * beatsPerChord;
  const out: TimelineChord[] = [];
  for (let i = 0, t = Math.max(0, offset); t < duration && i < 10000; i++, t = Math.max(0, offset) + i * len) {
    const c = progression[i % progression.length];
    out.push({ t: round(t), rootPc: c.rootPc, typeId: c.typeId, source: 'progression' });
  }
  return out;
}

const round = (t: number) => Math.round(t * 1000) / 1000;

/** Index of the chord sounding at time t, or -1 before the first chord. */
export function chordIndexAt(timeline: TimelineChord[], t: number): number {
  let lo = 0, hi = timeline.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (timeline[mid].t <= t + 1e-6) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** Adds (or replaces, within 50 ms) a manually annotated chord and keeps the timeline sorted. */
export function annotate(timeline: TimelineChord[], entry: Omit<TimelineChord, 'source'>): TimelineChord[] {
  const e: TimelineChord = { ...entry, t: round(Math.max(0, entry.t)), source: 'manual' };
  return [...timeline.filter((c) => Math.abs(c.t - e.t) > 0.05), e].sort((a, b) => a.t - b.t);
}

export function removeAt(timeline: TimelineChord[], index: number): TimelineChord[] {
  return timeline.filter((_, i) => i !== index);
}
