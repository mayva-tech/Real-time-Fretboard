import { describe, expect, it } from 'vitest';
import { chordsFromTab, generateArpeggios, scaleFrets, tabKey, MAX_LEAP, MAX_SHIFT, type ArpeggioChord, type ArpeggioExercise, type ArpeggioOptions } from '../practice/ArpeggioGenerator';
import { CHORD_BY_ID, chordPcs } from '../theory/ChordEngine';
import { comfortFrets } from '../guitar/FretboardMapper';
import type { TabEvent } from '../guitar/TablatureGenerator';

const TUNING = [40, 45, 50, 55, 59, 64];
const at = (seq: [number, number][], step = 0.25): TabEvent[] => seq.map(([string, fret], i) => ({ id: i + 1, string, fret, midi: TUNING[string] + fret, start: i * step, duration: step * 0.9, confirmed: false }));

// Am | F | C | G at 120 BPM, two seconds a bar, all around the 5th position
const LICK = at([
  [2, 7], [3, 5], [4, 5], [3, 5], [2, 7], [3, 5], [4, 5], [5, 5],
  [2, 3], [2, 7], [3, 5], [4, 6], [3, 5], [2, 7], [2, 3], [4, 6],
  [3, 5], [4, 5], [4, 8], [5, 8], [4, 8], [4, 5], [3, 5], [4, 8],
  [3, 7], [4, 8], [2, 5], [3, 4], [2, 5], [3, 7], [4, 3], [2, 5],
]);
const OPTS: ArpeggioOptions = { tuning: TUNING, fretCount: 22, maxFrets: comfortFrets(6, 22, 17, 19) };

/** The promises made to the player, checked on every note. */
function check(ex: ArpeggioExercise, span: number, capo = 0) {
  expect(ex.events.length).toBeGreaterThan(0);
  ex.bars.forEach((b, i) => {
    const notes = ex.events.filter((n) => n.start >= b.start - 1e-6 && n.start < b.end - 1e-6);
    const fretted = notes.map((n) => n.fret).filter((f) => f > capo);
    if (fretted.length) expect(Math.max(...fretted) - Math.min(...fretted)).toBeLessThanOrEqual(span - 1);
    for (const f of fretted) { expect(f).toBeGreaterThanOrEqual(b.frets[0]); expect(f).toBeLessThanOrEqual(b.frets[1]); }
    if (i > 0) expect(Math.abs(b.frets[0] - ex.bars[i - 1].frets[0])).toBeLessThanOrEqual(MAX_SHIFT);
  });
  for (let i = 1; i < ex.events.length; i++) {
    const a = ex.events[i - 1], b = ex.events[i];
    expect(Math.abs(a.string - b.string)).toBeLessThanOrEqual(1);
    if (a.fret > capo && b.fret > capo) expect(Math.abs(a.fret - b.fret)).toBeLessThanOrEqual(span - 1);
    expect(Math.abs(a.midi - b.midi)).toBeLessThanOrEqual(MAX_LEAP);
    expect(b.start).toBeGreaterThan(a.start);
  }
}

describe('practice arpeggios from a tab', () => {
  it('finds the chords of a single-note tab', () => {
    expect(chordsFromTab(LICK, { tempo: 120 }).map((c) => c.symbol)).toEqual(['Am', 'F', 'C', 'G']);
  });

  it('uses the chord that was strummed', () => {
    const e7 = [[0, 0], [1, 2], [2, 0], [3, 1], [4, 0], [5, 0]].map(([string, fret], i) => ({ id: i, string, fret, midi: TUNING[string] + fret, start: 0, duration: 1, confirmed: false }));
    expect(chordsFromTab(e7, { tempo: 120 }).map((c) => c.symbol)).toEqual(['E7']);
  });

  it('names no key from too few notes, and still writes an exercise', () => {
    const few = at([[2, 7], [3, 5], [4, 5]]);
    expect(tabKey(few)).toBeNull();
    const ex = generateArpeggios(chordsFromTab(few, { tempo: 120 }), { ...OPTS, key: null });
    expect(ex.bars[0].chord.symbol).toBe('Am');
    check(ex, 4);
  });

  it.each(['melodic', 'chord-tones'] as const)('%s: stays under the hand, spells the chords, ends on the root', (style) => {
    const chords = chordsFromTab(LICK, { tempo: 120 });
    for (let seed = 0; seed < 20; seed++) {
      const ex = generateArpeggios(chords, { ...OPTS, style, seed, key: tabKey(LICK) });
      check(ex, 4);
      ex.bars.forEach((b) => {
        const notes = ex.events.filter((n) => n.start >= b.start - 1e-6 && n.start < b.end - 1e-6);
        const tones = chordPcs(b.chord.rootPc, CHORD_BY_ID[b.chord.typeId]);
        for (const t of tones) expect(notes.some((n) => n.midi % 12 === t)).toBe(true);
        // chord tones on every beat; between beats only the melodic style adds passing notes
        notes.forEach((n, i) => { if (i % 2 === 0 || style === 'chord-tones') expect(tones).toContain(n.midi % 12); });
      });
      expect(ex.events[ex.events.length - 1].midi % 12).toBe(ex.bars[ex.bars.length - 1].chord.rootPc);
    }
  });

  it('melodic lines do not repeat a note and move mostly by small steps', () => {
    const ex = generateArpeggios(chordsFromTab(LICK, { tempo: 120 }), { ...OPTS, key: tabKey(LICK) });
    const leaps = ex.events.slice(1).map((n, i) => Math.abs(n.midi - ex.events[i].midi));
    expect(leaps.every((l) => l > 0)).toBe(true);
    expect(leaps.filter((l) => l <= 5).length / leaps.length).toBeGreaterThan(0.9);
  });

  it('plays where the tab is played', () => {
    const high = LICK.map((n) => ({ ...n, fret: n.fret + 7, midi: n.midi + 7 }));
    const lo = (tab: TabEvent[]) => generateArpeggios(chordsFromTab(tab, { tempo: 120 }), { ...OPTS, key: tabKey(tab) }).bars[0].frets[0];
    expect(lo(high) - lo(LICK)).toBeGreaterThanOrEqual(5);
  });

  it('is repeatable, and another seed gives another melody', () => {
    const chords = chordsFromTab(LICK, { tempo: 120 });
    const line = (seed: number) => generateArpeggios(chords, { ...OPTS, seed, key: tabKey(LICK) }).events.map((n) => n.midi).join(' ');
    expect(line(3)).toBe(line(3));
    expect(new Set([0, 1, 2, 3, 4, 5].map(line)).size).toBeGreaterThan(3);
  });

  // 600 random exercises in batches, so that a slow machine stays far from the time limit of one test
  it.each([1, 2, 3, 4, 5, 6])('keeps its promises for every chord type, tuning, capo and span (batch %i)', (batch) => {
    const tunings = [TUNING, [38, 45, 50, 55, 59, 64], [38, 45, 50, 54, 57, 62], [28, 33, 38, 43], [35, 40, 45, 50, 55, 59, 64]];
    let x = 7919 * batch;
    const rand = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return Math.floor((x / 4294967296) * n); };
    const types = Object.keys(CHORD_BY_ID);
    for (let k = 0; k < 100; k++) {
      const tuning = tunings[rand(tunings.length)], capo = rand(4), span = 4 + rand(2);
      const chords: ArpeggioChord[] = Array.from({ length: 1 + rand(8) }, (_, i) => ({ rootPc: rand(12), typeId: types[rand(types.length)], symbol: '', start: i, end: i + 1, tabFret: rand(5) ? capo + rand(20 - capo) : null, tabMidi: rand(3) ? 45 + rand(40) : null, anchorMidi: rand(3) ? 45 + rand(40) : null }));
      const ex = generateArpeggios(chords, { tuning, capo, span, fretCount: 22, maxFrets: comfortFrets(tuning.length, 22, 17, 19), seed: k, style: rand(2) ? 'melodic' : 'chord-tones', key: rand(4) ? { rootPc: rand(12), mode: rand(2) ? 'major' : 'minor' } : null });
      expect(ex.bars.length, `case ${k}`).toBe(chords.length);
      check(ex, span, capo);
    }
  });

  it('the scale is shown in five frets around the hand', () => {
    const cMajor = new Set([0, 2, 4, 5, 7, 9, 11]), o = { tuning: TUNING, fretCount: 22 };
    expect(scaleFrets([5, 8], cMajor, o)).toEqual([5, 9]); // fret 9 holds B and E, fret 4 only a B
    expect(scaleFrets([1, 4], cMajor, o)).toEqual([0, 5]); // first position: open strings too
    expect(scaleFrets([19, 22], cMajor, o)).toEqual([18, 22]);
    expect(scaleFrets([5, 9], cMajor, o)).toEqual([5, 9]);
    // five frets leave no gap between the strings: every scale note from the lowest to the highest is there
    for (let lo = 1; lo <= 18; lo++) {
      const [a, b] = scaleFrets([lo, lo + 3], cMajor, o);
      const shown = new Set(TUNING.flatMap((open) => Array.from({ length: b - a + 1 }, (_, i) => open + a + i)).filter((m) => cMajor.has(m % 12)));
      for (let m = Math.min(...shown); m <= Math.max(...shown); m++) if (cMajor.has(m % 12)) expect(shown.has(m), `${m} from fret ${a}`).toBe(true);
    }
  });

  it('an empty tab gives an empty exercise', () => {
    expect(chordsFromTab([], { tempo: 90 })).toEqual([]);
    expect(generateArpeggios([], OPTS).events).toEqual([]);
  });
});
