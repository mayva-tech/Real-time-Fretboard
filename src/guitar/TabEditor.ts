import type { TabEvent } from './TablatureGenerator';

/**
 * Undo/redo history for tablature editing (Phase 7, §30). Immutable snapshots:
 * tabs are small (thousands of notes at most), so whole-array snapshots are
 * simpler and safer than inverse operations.
 */
export type TabEdit =
  | { kind: 'move'; id: number; string: number; fret: number }
  | { kind: 'articulation'; id: number; articulation: string }
  | { kind: 'delete'; id: number }
  | { kind: 'replace'; events: TabEvent[] };

export function applyEdit(tab: TabEvent[], e: TabEdit): TabEvent[] {
  switch (e.kind) {
    case 'move':
      return tab.map((t) => (t.id === e.id ? { ...t, string: e.string, fret: e.fret, edited: true } : t));
    case 'articulation':
      // the user chose the technique; the position stays as it was (estimated, confirmed or edited)
      return tab.map((t) => (t.id === e.id ? { ...t, articulation: e.articulation, articulationEdited: true, articulationEstimated: false } : t));
    case 'delete':
      return tab.filter((t) => t.id !== e.id);
    case 'replace':
      return e.events;
  }
}

export class TabHistory {
  private past: TabEvent[][] = [];
  private future: TabEvent[][] = [];
  current: TabEvent[];
  private readonly limit: number;
  constructor(current: TabEvent[] = [], limit = 200) {
    this.current = current;
    this.limit = limit;
  }

  apply(e: TabEdit): TabEvent[] {
    const next = applyEdit(this.current, e);
    if (next === this.current) return next;
    this.past.push(this.current);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    this.current = next;
    return next;
  }
  undo(): TabEvent[] {
    const prev = this.past.pop();
    if (prev) { this.future.push(this.current); this.current = prev; }
    return this.current;
  }
  redo(): TabEvent[] {
    const next = this.future.pop();
    if (next) { this.past.push(this.current); this.current = next; }
    return this.current;
  }
  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
}
