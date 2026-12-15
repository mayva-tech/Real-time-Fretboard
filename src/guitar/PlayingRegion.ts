/**
 * Playing-region estimate (Phase 3, §15): which part of the neck the hand is in,
 * smoothed so a single far note does not move the view.
 *
 * Derived from the position tracker's hand estimate, which comes from pitch and
 * phrase continuity only. It is an estimate of the area, never a measured hand position.
 */

export interface Region {
  lo: number;
  hi: number;
  label: string;
  locked: boolean;
}

const NAMED: { lo: number; hi: number; label: string }[] = [
  { lo: 0, hi: 4, label: 'Open position' },
  { lo: 1, hi: 5, label: 'Frets 1–5' },
  { lo: 5, hi: 9, label: 'Frets 5–9' },
  { lo: 7, hi: 12, label: 'Frets 7–12' },
  { lo: 12, hi: 17, label: 'Frets 12–17' },
  { lo: 17, hi: 24, label: 'Frets 17–24' },
];

export function labelFor(lo: number, hi: number): string {
  const hit = NAMED.find((n) => n.lo === lo && n.hi === hi);
  return hit ? hit.label : lo <= 0 ? 'Open position' : `Frets ${lo}–${hi}`;
}

/** The 5-fret window around a hand centre, clamped to the neck. */
export function windowAround(hand: number, fretCount: number, openNotes: boolean): [number, number] {
  if (openNotes && hand < 3.5) return [0, 4];
  const lo = Math.max(1, Math.min(fretCount - 4, Math.round(hand - 2)));
  return [lo, lo + 4];
}

export class RegionTracker {
  private current: [number, number] | null = null;
  private candidate: [number, number] | null = null;
  private candidateCount = 0;
  /** notes in a new area before the region moves */
  confirmNotes = 3;
  /** a hand estimate this far (frets) from the region centre moves it at once */
  jumpFrets = 6;

  reset(): void {
    this.current = null;
    this.candidate = null;
    this.candidateCount = 0;
  }

  /**
   * Feed the hand estimate after each note. `openNote` = the note was an open string.
   * Returns the region to display, or null when there is no estimate yet.
   */
  update(hand: number | null, fretCount: number, openNote: boolean, lock: [number, number] | null): Region | null {
    if (lock) return { lo: lock[0], hi: lock[1], label: labelFor(lock[0], lock[1]), locked: true };
    if (hand === null) return this.current ? this.region() : null;
    const w = windowAround(hand, fretCount, openNote || (this.current?.[0] === 0 && hand < 4));
    if (!this.current) {
      this.current = w;
      return this.region();
    }
    const inside = hand >= this.current[0] - 0.5 && hand <= this.current[1] + 0.5;
    if (inside) {
      this.candidate = null;
      this.candidateCount = 0;
      return this.region();
    }
    const centre = (this.current[0] + this.current[1]) / 2;
    if (Math.abs(hand - centre) >= this.jumpFrets) {
      this.current = w;
      this.candidate = null;
      this.candidateCount = 0;
      return this.region();
    }
    if (this.candidate && Math.abs(this.candidate[0] - w[0]) <= 1) this.candidateCount++;
    else { this.candidate = w; this.candidateCount = 1; }
    if (this.candidateCount >= this.confirmNotes) {
      this.current = this.candidate;
      this.candidate = null;
      this.candidateCount = 0;
    }
    return this.region();
  }

  private region(): Region {
    const [lo, hi] = this.current!;
    return { lo, hi, label: labelFor(lo, hi), locked: false };
  }
}
