import { describe, expect, it } from 'vitest';
import { positionsForMidi, positionsForPitchClass, inRange } from '../guitar/FretboardMapper';
import { computeMarkers, type ModelSettings } from '../guitar/FretboardModel';
import { computeGeometry } from '../components/fretboardGeometry';
import { tuningById, STANDARD } from '../guitar/TuningManager';
import { DEFAULT_SETTINGS, type ActiveNote } from '../store/AppStore';
import { pickModelSettings } from '../hooks/useFretboard';
import { noteNameToMidi } from '../utils/FrequencyUtils';

const std = { tuning: STANDARD.strings, fretCount: 24 };
const sf = (ps: { string: number; fret: number }[]) => ps.map((p) => `S${6 - p.string}/F${p.fret}`).sort();

describe('pitch → fretboard mapping', () => {
  it('A3 highlights every valid A3 position in Exact Pitch mode (acceptance 5)', () => {
    const a3 = noteNameToMidi('A3');
    expect(sf(positionsForMidi(a3, std))).toEqual(['S3/F2', 'S4/F7', 'S5/F12', 'S6/F17'].sort());
  });

  it('open strings map to fret 0', () => {
    expect(sf(positionsForMidi(40, std))).toEqual(['S6/F0']);
    expect(sf(positionsForMidi(64, std))).toEqual(['S1/F0', 'S2/F5', 'S3/F9', 'S4/F14', 'S5/F19', 'S6/F24'].sort());
  });

  it('E5 (high E fret 12) positions', () => {
    expect(positionsForMidi(76, std).find((p) => p.string === 5)?.fret).toBe(12);
  });

  it('All Octaves mode finds every E on a 22-fret neck', () => {
    const es = positionsForPitchClass(4, { tuning: STANDARD.strings, fretCount: 22 });
    expect(es.length).toBeGreaterThan(10);
    expect(es.every((p) => (STANDARD.strings[p.string] + p.fret) % 12 === 4)).toBe(true);
  });

  it('selected fret range excludes positions outside the region (acceptance 6)', () => {
    const a3 = positionsForMidi(57, std);
    const inside = a3.filter((p) => inRange(p, [5, 9]));
    expect(sf(inside)).toEqual(['S4/F7']);
    expect(a3.filter((p) => inRange(p, [10, 15])).map((p) => p.fret)).toEqual([12]);
  });

  it('alternate tunings change the calculation (acceptance 7)', () => {
    const dropD = tuningById('drop-d')!.strings;
    expect(positionsForMidi(noteNameToMidi('D2'), { tuning: STANDARD.strings, fretCount: 24 })).toHaveLength(0);
    expect(sf(positionsForMidi(noteNameToMidi('D2'), { tuning: dropD, fretCount: 24 }))).toEqual(['S6/F0']);
    // E2 moves from open to fret 2 on string 6
    expect(positionsForMidi(40, { tuning: dropD, fretCount: 24 })[0].fret).toBe(2);
    const dadgad = tuningById('dadgad')!.strings;
    expect(positionsForMidi(noteNameToMidi('A3'), { tuning: dadgad, fretCount: 24 }).find((p) => p.string === 4)?.fret).toBe(0);
  });

  it('capo removes positions behind it', () => {
    const ps = positionsForMidi(45, { ...std, capo: 2 });
    expect(ps.every((p) => p.fret >= 2)).toBe(true);
    expect(sf(ps)).toEqual(['S6/F5']);
  });
});

describe('fretboard model', () => {
  const s: ModelSettings = { ...pickModelSettings(DEFAULT_SETTINGS), positionMode: 'exact', viewRange: [0, 22], fretCount: 22 };
  const note = (midi: number): ActiveNote => ({ id: 1, midi, freq: 0, cents: 0, confidence: 1, start: 0, source: 'live' });

  it('live notes take priority over scale/root markers', () => {
    const m = computeMarkers({ s, active: [note(57)] }); // A3 in A minor pentatonic — normally a red root
    const live = m.filter((x) => x.kind === 'live');
    expect(sf(live)).toEqual(['S3/F2', 'S4/F7', 'S5/F12', 'S6/F17'].sort());
    expect(live.every((x) => x.isRoot)).toBe(true);
    expect(m.filter((x) => x.string === 2 && x.fret === 7)).toHaveLength(1);
  });

  it('notes outside the scale are flagged (orange), inside are green', () => {
    const out = computeMarkers({ s, active: [note(58)] }); // Bb in A minor pentatonic
    expect(out.some((x) => x.kind === 'liveOutside')).toBe(true);
    expect(out.some((x) => x.kind === 'live')).toBe(false);
  });

  it('range mode only lights positions in the region', () => {
    const m = computeMarkers({ s: { ...s, positionMode: 'range', playRange: [5, 9] }, active: [note(57)] });
    expect(sf(m.filter((x) => x.kind === 'live'))).toEqual(['S4/F7']);
  });

  it('smart mode shows one primary estimate + faint alternatives, never "confirmed"', () => {
    const n: ActiveNote = { ...note(57), estimate: { string: 2, fret: 7, probability: 0.7, alternatives: [{ string: 3, fret: 2, probability: 0.2 }] } };
    const m = computeMarkers({ s: { ...s, positionMode: 'smart' }, active: [n] });
    const prim = m.filter((x) => x.kind === 'live');
    expect(prim).toHaveLength(1);
    expect(prim[0].estimated).toBe(true);
    expect(m.filter((x) => x.kind === 'liveAlt')).toHaveLength(1);
  });

  it('MIDI per-string notes are exact (not estimated)', () => {
    const m = computeMarkers({ s, active: [{ ...note(57), string: 2, fret: 7 }] });
    const live = m.filter((x) => x.kind === 'live');
    expect(live).toHaveLength(1);
    expect(live[0].estimated).toBe(false);
  });

  it('labels: note names, degrees, intervals, string·fret, frequency', () => {
    const at = (mode: ModelSettings['labelMode']) => computeMarkers({ s: { ...s, labelMode: mode }, active: [note(55)] }).find((x) => x.kind === 'live' && x.string === 3)!.label;
    expect(at('name')).toBe('G');
    expect(at('degree')).toBe('b7');
    expect(at('interval')).toBe('m7');
    expect(at('stringFret')).toBe('3·0');
    expect(at('frequency')).toBe('196');
    expect(at('none')).toBe('');
  });

  it('horizontal and vertical fretboards display identical musical information (acceptance 10)', () => {
    const markers = computeMarkers({ s: { ...s, showScale: true }, active: [note(57)] });
    for (const lh of [false, true]) {
      const h = computeGeometry({ orientation: 'horizontal', leftHanded: lh, strings: 6, viewRange: [0, 22], spacing: 'realistic', showFretNumbers: true });
      const v = computeGeometry({ orientation: 'vertical', leftHanded: lh, strings: 6, viewRange: [0, 22], spacing: 'realistic', showFretNumbers: true });
      // every marker maps to a distinct on-screen point in both orientations
      const pts = (g: typeof h) => new Set(markers.map((m) => g.toXY(g.cellU(m.fret), g.stringV[m.string]).map((x) => x.toFixed(2)).join(',')));
      expect(pts(h).size).toBe(markers.length);
      expect(pts(v).size).toBe(markers.length);
      // fret order along the neck is preserved
      const order = (g: typeof h) => [1, 5, 12, 22].map((f) => g.cellU(f));
      expect(order(h)).toEqual([...order(h)].sort((a, b) => a - b));
      expect(order(v)).toEqual([...order(v)].sort((a, b) => a - b));
    }
  });

  it('vertical right-handed view puts the low E on the left (like the reference video)', () => {
    const v = computeGeometry({ orientation: 'vertical', leftHanded: false, strings: 6, viewRange: [0, 22], spacing: 'equal', showFretNumbers: true });
    const [xLow] = v.toXY(v.cellU(5), v.stringV[0]);
    const [xHigh] = v.toXY(v.cellU(5), v.stringV[5]);
    expect(xLow).toBeLessThan(xHigh);
    const l = computeGeometry({ orientation: 'vertical', leftHanded: true, strings: 6, viewRange: [0, 22], spacing: 'equal', showFretNumbers: true });
    expect(l.toXY(l.cellU(5), l.stringV[0])[0]).toBeGreaterThan(l.toXY(l.cellU(5), l.stringV[5])[0]);
  });

  it('a partial view (frets 5–12) hides markers outside it', () => {
    const m = computeMarkers({ s: { ...s, viewRange: [5, 12] }, active: [note(57)] });
    expect(m.every((x) => x.fret >= 5 && x.fret <= 12)).toBe(true);
  });
});
