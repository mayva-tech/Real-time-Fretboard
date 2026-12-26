import { describe, expect, it } from 'vitest';
import { DEFAULT_HAND_SPAN, PositionTracker, handSpanCost, handSpanFor } from '../guitar/PositionTracker';
import { outOfReach, stretchPairs, tabPlayability } from '../guitar/Playability';
import { HAND_WRITTEN, generatedPhrases } from '../benchmarks/positionCorpus';
import { STANDARD } from '../guitar/TuningManager';
import { scorePhrase, sumPosition } from '../benchmarks/positionBenchmark';
import { DEFAULT_SETTINGS, settingsHandSpan, settingsMaxFrets } from '../store/AppStore';
import { comfortFrets, tabPositions } from '../guitar/FretboardMapper';
import { solveFingering } from '../guitar/ChordFingering';

const span = { maxStretch: 4, shiftSec: 0.6, penalty: 20 };
const ctx = { tuning: STANDARD.strings, fretCount: 22, capo: 0, range: null, style: 'balanced' as const };
const P = (string: number, fret: number) => ({ string, fret, midi: 0 });

describe('hand span cost', () => {
  const obs = [{ time: 0 }, { time: 0.2 }];
  const h = { path: [P(1, 5), P(2, 7)] };
  it('charges per fret beyond the stretch', () => {
    expect(handSpanCost(h, P(3, 8), { time: 0.4, legato: false, ctx }, obs, span)).toBe(0);
    // 14 is 9 frets from 5 and 7 from 7: (9-4 + 7-4) * 20
    expect(handSpanCost(h, P(3, 14), { time: 0.4, legato: false, ctx }, obs, span)).toBe(160);
  });
  it('exempts open strings, slides on the same string and notes outside the window', () => {
    expect(handSpanCost(h, P(3, 0), { time: 0.4, legato: false, ctx }, obs, span)).toBe(0);
    expect(handSpanCost({ path: [P(1, 5), P(2, 0)] }, P(3, 12), { time: 0.4, legato: false, ctx }, obs, span)).toBe(60);
    expect(handSpanCost({ path: [P(2, 5)] }, P(2, 14), { time: 0.2, legato: true, ctx }, [{ time: 0 }], span)).toBe(0);
    expect(handSpanCost(h, P(3, 14), { time: 2, legato: false, ctx }, obs, span)).toBe(0);
  });
  it('is on by default and follows the settings', () => {
    expect(DEFAULT_SETTINGS.handSpanLimit).toBe(true);
    expect(settingsHandSpan(DEFAULT_SETTINGS)).toEqual(DEFAULT_HAND_SPAN);
    expect(settingsHandSpan({ ...DEFAULT_SETTINGS, handSpanLimit: false })).toBeNull();
    expect(handSpanFor(true, 5, 'strict')).toMatchObject({ maxStretch: 5, shiftSec: 1 });
  });
});

describe('playability check', () => {
  const at = (frets: number[], legato: boolean[] = []) => frets.map((f, i) => ({ time: i * 0.15, string: 1 + (i % 3), fret: f, legato: legato[i] }));
  it('flags a note the hand leaps to and back from', () => {
    const t = at([5, 7, 5, 17, 7, 5]);
    expect([...outOfReach(t, span)]).toEqual([3]);
    expect(stretchPairs(t.filter((_, i) => i !== 3), span)).toHaveLength(0);
  });
  it('accepts open strings and same-string slides', () => {
    expect(outOfReach(at([5, 7, 5, 0, 7, 5]), span).size).toBe(0);
    const slide = [{ time: 0, string: 2, fret: 5 }, { time: 0.2, string: 2, fret: 12, legato: true }];
    expect(stretchPairs(slide, span)).toHaveLength(0);
  });
  it('reports tab events by id', () => {
    const tab = [5, 7, 5, 17, 7, 5].map((f, i) => ({ id: 100 + i, start: i * 0.15, string: 1 + (i % 3), fret: f }));
    const r = tabPlayability(tab, span);
    expect([...r.outOfReach]).toEqual([103]);
    expect(r.stretches).toBeGreaterThan(0);
  });
});

describe('tracker with the hand span', () => {
  // moderate-tempo solo with band bleed: 8% octave errors, 15% extra notes from other instruments
  function bleed(on: boolean) {
    let seed = 9; const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let pairs = 0, clean = 0;
    for (const p of [...HAND_WRITTEN, ...generatedPhrases(60)]) {
      const t = new PositionTracker({ width: 16, window: 1e9, handSpan: on ? DEFAULT_HAND_SPAN : null });
      const ev: { midi: number; time: number; legato: boolean }[] = []; let tt = 0;
      for (const x of p.notes) { tt += 0.25 + r() * 0.45; ev.push({ midi: x.midi + (r() < 0.08 ? 12 : 0), time: tt, legato: x.legato }); if (r() < 0.15) ev.push({ midi: 40 + Math.floor(r() * 40), time: tt + 0.05, legato: false }); }
      for (const e of ev) t.push(e.midi, ctx, e.time, e.legato);
      const tab = t.bestPath().map((x) => ({ string: x.string, fret: x.fret, time: ev[x.index].time, legato: ev[x.index].legato }));
      pairs += stretchPairs(tab, DEFAULT_HAND_SPAN).length;
      clean += stretchPairs(tab.filter((_, i) => !outOfReach(tab, DEFAULT_HAND_SPAN).has(i)), DEFAULT_HAND_SPAN).length;
    }
    return { pairs, clean };
  }
  it('cuts unplayable stretches in a bleed-heavy solo, and hiding out-of-reach notes removes most of the rest', () => {
    const off = bleed(false), on = bleed(true);
    expect(on.pairs).toBeLessThan(off.pairs * 0.7);
    expect(on.clean).toBeLessThan(on.pairs * 0.25);
  });
  it('default (span and pentatonic boxes on, as Recording Analysis runs) still beats the greedy V1 tab on both corpora, and the hand-written tab improves', () => {
    for (const set of [HAND_WRITTEN, generatedPhrases(60)]) {
      const g = sumPosition(set.map((p) => scorePhrase(p, 'greedy')));
      const b = sumPosition(set.map((p) => scorePhrase(p, { width: 8 }, { boxes: true })));
      expect(b.refined / b.notes).toBeGreaterThan(g.refined / g.notes + 0.03);
    }
    const on = sumPosition(HAND_WRITTEN.map((p) => scorePhrase(p, { width: 8 }, { boxes: true })));
    const off = sumPosition(HAND_WRITTEN.map((p) => scorePhrase(p, { width: 8, handSpan: null })));
    expect(on.refined).toBeGreaterThanOrEqual(off.refined);
    expect(on.stretches).toBeLessThan(off.stretches);
  });
  it('flags nothing on the clean corpus', () => {
    let flagged = 0;
    for (const p of [...HAND_WRITTEN, ...generatedPhrases(60)]) {
      const t = new PositionTracker({ width: 16, window: 1e9 });
      for (const x of p.notes) t.push(x.midi, ctx, x.time, x.legato);
      flagged += outOfReach(t.bestPath().map((x) => ({ ...x, time: p.notes[x.index].time, legato: p.notes[x.index].legato })), DEFAULT_HAND_SPAN).size;
    }
    expect(flagged).toBe(0);
  });
});

describe('hard-to-press frets on thick strings', () => {
  const max = comfortFrets(6, 22, 17, 19);
  it('defaults: low E up to 17, A and D up to 19, others to the last fret', () => {
    expect(max).toEqual([17, 19, 19, 22, 22, 22]);
    expect(settingsMaxFrets(DEFAULT_SETTINGS)).toEqual(max);
    expect(settingsMaxFrets({ ...DEFAULT_SETTINGS, comfortLimit: false })).toBeNull();
  });
  it('the tracker never writes low E above 17 or A/D above 19 when another string can play the note', () => {
    const t = new PositionTracker({ width: 8, window: 1e9 });
    const c = { ...ctx, maxFrets: max };
    // a phrase high on the neck: A3 B3 C4 D4 E4 F#4 G4 A4 as low as possible would sit on the low strings
    const notes = [57, 59, 60, 62, 64, 66, 67, 69, 60, 62];
    notes.forEach((m, i) => t.push(m, { ...c, range: [17, 22] }, i * 0.3));
    for (const p of t.bestPath()) expect(p.fret).toBeLessThanOrEqual(max[p.string]);
    expect(tabPositions(58, { tuning: STANDARD.strings, fretCount: 22, maxFrets: max }).map((p) => p.string)).not.toContain(0); // Bb3: not low E fret 18
    expect(tabPositions(40, { tuning: STANDARD.strings, fretCount: 22, maxFrets: max })).toHaveLength(1); // never drops a pitch
  });
  it('chord shapes and the tab review follow the same limit', () => {
    const f = solveFingering([59, 64], { tuning: STANDARD.strings, fretCount: 22, capo: 0, hand: 20, maxFrets: max });
    for (const fg of f.fingerings) for (const p of fg.positions) expect(p.fret).toBeLessThanOrEqual(max[p.string]);
  });
});
