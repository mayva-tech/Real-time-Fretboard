import type { Position } from './FretboardMapper';

/**
 * Learned fingering preferences from user corrections (Phase 3, §17).
 *
 * Each correction records "pitch P, hand near fret H → string S". Later, the
 * tracker gives positions on the preferred string a bonus that grows with the
 * number of matching corrections (capped), so one correction nudges and several
 * agreeing corrections dominate. Stored locally only (localStorage).
 */

export const PREFS_STORAGE_KEY = 'fretboard-live:position-prefs';

/** hand areas: open/low (0–4), middle (5–9), upper (10–14), high (15+) */
export function handArea(hand: number | null): number {
  if (hand === null) return -1;
  return hand < 4.5 ? 0 : hand < 9.5 ? 1 : hand < 14.5 ? 2 : 3;
}

type Table = Record<string, Record<number, number>>; // `${midi}@${area}` → string → count

export class PositionPreferences {
  private table: Table = {};

  constructor(initial?: Table) {
    if (initial) this.table = initial;
  }

  static load(storage: Pick<Storage, 'getItem'> | null = globalThis.localStorage ?? null): PositionPreferences {
    try {
      const raw = storage?.getItem(PREFS_STORAGE_KEY);
      return new PositionPreferences(raw ? (JSON.parse(raw) as Table) : undefined);
    } catch {
      return new PositionPreferences();
    }
  }

  save(storage: Pick<Storage, 'setItem'> | null = globalThis.localStorage ?? null): void {
    try { storage?.setItem(PREFS_STORAGE_KEY, JSON.stringify(this.table)); } catch { /* storage full or unavailable: keep in memory */ }
  }

  get size(): number {
    return Object.values(this.table).reduce((a, m) => a + Object.values(m).reduce((x, y) => x + y, 0), 0);
  }

  record(midi: number, string: number, hand: number | null): void {
    // learn for the hand area of the correction and, more weakly, for any area
    for (const k of [`${midi}@${handArea(hand)}`, `${midi}@*`]) {
      const m = (this.table[k] ??= {});
      m[string] = (m[string] ?? 0) + 1;
    }
  }

  clear(): void {
    this.table = {};
  }

  /** Cost bonus (≥ 0) for playing `p` with the hand near `hand`. */
  bonus(midi: number, p: Position, hand: number | null): number {
    const near = this.table[`${midi}@${handArea(hand)}`];
    const any = this.table[`${midi}@*`];
    const share = (m: Record<number, number> | undefined) => {
      if (!m) return 0;
      const total = Object.values(m).reduce((a, b) => a + b, 0);
      return total ? (m[p.string] ?? 0) / total * Math.min(1, total / 3) : 0;
    };
    return 1.5 * share(near) + 0.5 * share(any);
  }
}
