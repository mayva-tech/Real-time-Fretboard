import { describe, expect, it } from 'vitest';
import { layoutAsciiTab, playingAt, toAsciiTab, type TabEvent } from '../guitar/TablatureGenerator';

const STD = [40, 45, 50, 55, 59, 64];
const ev = (id: number, start: number, string: number, fret: number, duration = 0.2, articulation?: string): TabEvent =>
  ({ id, midi: STD[string] + fret, string, fret, start, duration, confirmed: false, articulation });

describe('tab highlighting', () => {
  const tab = [ev(1, 0, 0, 5), ev(2, 0.5, 4, 12, 0.2, 'hammer-on'), ev(3, 1, 2, 7), ev(4, 1, 3, 9)];
  it('the layout gives each note the exact column of its number, and the text equals the export', () => {
    const lines = layoutAsciiTab(tab, STD, { tempo: 90 });
    expect(lines.map((l) => l.text).join('\n') + '\n').toBe(toAsciiTab(tab, STD, { tempo: 90 }));
    const found = new Map<number, string>();
    for (const l of lines) for (const n of l.notes) found.set(n.id, l.text.slice(n.col, n.col + n.len));
    expect(Object.fromEntries(found)).toEqual({ 1: '5', 2: '12h', 3: '7', 4: '9' });
  });
  it('a note glows from its start until the next note starts; chord notes glow together', () => {
    expect([...playingAt(tab, 0.1)]).toEqual([1]);
    expect([...playingAt(tab, 0.45)]).toEqual([]); // first note ended (0.2 s) before the next one
    expect([...playingAt(tab, 0.55)]).toEqual([2]);
    expect([...playingAt(tab, 1.05)].sort()).toEqual([3, 4]);
    expect([...playingAt([ev(1, 0, 0, 5, 2), ev(2, 0.3, 1, 7)], 0.4)]).toEqual([2]); // a long note stops glowing when the next starts
  });
});
