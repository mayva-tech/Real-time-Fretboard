import { describe, expect, it } from 'vitest';
import { computeMarkers } from '../guitar/FretboardModel';
import { pickModelSettings } from '../hooks/useFretboard';
import { focusWindow } from '../hooks/useAutoFocus';
import { COLOR_PRESETS, DEFAULT_SETTINGS, type ActiveNote, type ViewMode } from '../store/AppStore';
import { VIEW_MODES, viewModePatch } from '../store/ViewModes';

const s = pickModelSettings({ ...DEFAULT_SETTINGS, showScale: true, positionMode: 'exact' });
const note = (midi: number, extra: Partial<ActiveNote> = {}): ActiveNote => ({ id: 1, midi, freq: 0, cents: 0, confidence: 0.8, start: 0, source: 'live', ...extra });

describe('automatic focus window (§23)', () => {
  it('centres a fixed number of frets on the region and clamps to the neck', () => {
    expect(focusWindow({ lo: 5, hi: 9 }, 7, 22)).toEqual([4, 11]);
    expect(focusWindow({ lo: 0, hi: 4 }, 7, 22)).toEqual([0, 7]);
    expect(focusWindow({ lo: 19, hi: 22 }, 7, 22)).toEqual([15, 22]);
    expect(focusWindow(null, 7, 22)).toBeNull();
  });
  it('never shows fewer than 4 frets or more than the neck', () => {
    expect(focusWindow({ lo: 7, hi: 9 }, 1, 22)).toEqual([6, 10]);
    expect(focusWindow({ lo: 7, hi: 9 }, 40, 22)).toEqual([0, 22]);
  });
});

describe('note indicator layers (§24)', () => {
  it('live markers carry velocity, strength, bend and a confirmation state', () => {
    const m = computeMarkers({ s, active: [note(57, { velocity: 0.9, cents: 60 })] }).filter((x) => x.kind === 'live');
    expect(m.length).toBeGreaterThan(1);
    for (const x of m) {
      expect(x.velocity).toBe(0.9);
      expect(x.strength).toBe(0.8);
      expect(x.bend).toBe(60);
      expect(x.confirmed).toBe(false); // positions from audio are never "confirmed"
      expect(x.provisional).toBe(false);
    }
  });
  it('per-string (MIDI) positions are confirmed; fused provisional notes are provisional', () => {
    const exact = computeMarkers({ s, active: [note(57, { string: 2, fret: 7 })] }).find((x) => x.kind === 'live')!;
    expect(exact.confirmed).toBe(true);
    const prov = computeMarkers({ s, active: [note(57, { detection: { kind: 'fused', provisional: true } as ActiveNote['detection'] })] }).find((x) => x.kind === 'live')!;
    expect(prov.provisional).toBe(true);
  });
  it('released notes fade over the configured time', () => {
    const released = [{ ...note(57, { string: 2, fret: 7 }), end: 0 }];
    const at = (fadeSec: number, now: number) => computeMarkers({ s: { ...s, fadeSec }, active: [], released, now }).find((x) => x.kind === 'recent')?.intensity ?? 0;
    expect(at(3, 1500)).toBeCloseTo(0.5, 5);
    expect(at(3, 3100)).toBe(0);
    expect(at(6, 3000)).toBeCloseTo(0.5, 5);
  });
  it('colour presets define every layer with distinct colours', () => {
    for (const p of Object.values(COLOR_PRESETS)) {
      const vals = Object.values(p);
      expect(vals).toHaveLength(7);
      expect(new Set(vals).size).toBe(7);
      for (const v of vals) expect(v).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
});

describe('performance view modes (§22)', () => {
  const base = { fretCount: 22 as const, viewRange: [0, 22] as [number, number], fadeSec: 3 };
  it('every mode yields a patch that records the mode', () => {
    for (const { id } of VIEW_MODES) expect(viewModePatch(id as ViewMode, base).viewMode).toBe(id);
  });
  it('auto focus and improvisation turn focus on; full and manual turn it off', () => {
    expect(viewModePatch('auto-focus', base).autoFocus).toBe(true);
    expect(viewModePatch('improvisation', base)).toMatchObject({ autoFocus: true, improvEnabled: true });
    expect(viewModePatch('full', base)).toMatchObject({ autoFocus: false, viewRange: [0, 22] });
    expect(viewModePatch('manual-range', base).viewRange).toEqual([0, 12]);
    expect(viewModePatch('manual-range', { ...base, viewRange: [5, 10] }).viewRange).toEqual([5, 10]);
  });
  it('chord shape and scale practice choose their overlays; note trails lengthen the fade', () => {
    expect(viewModePatch('chord-shape', base)).toMatchObject({ showChord: true, showScale: false });
    expect(viewModePatch('scale-practice', base)).toMatchObject({ showScale: true, showChord: false });
    expect(viewModePatch('note-trails', base)).toMatchObject({ showRecent: true, fadeSec: 6 });
    expect(viewModePatch('note-trails', { ...base, fadeSec: 8 }).fadeSec).toBe(8);
  });
});
