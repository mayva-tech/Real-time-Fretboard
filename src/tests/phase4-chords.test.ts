import { describe, expect, it } from 'vitest';
import { solveFingering } from '../guitar/ChordFingering';
import { STANDARD } from '../guitar/TuningManager';
import { CHORD_CASES, caseMidis } from '../benchmarks/chordCorpus';
import { CHORD_BY_ID, detectChords, resolutionChords } from '../theory/ChordEngine';
import { PolyphonicDetector } from '../audio/PolyphonicDetector';

const opts = { tuning: STANDARD.strings, fretCount: 22, capo: 0 };
const key = (sh: (number | null)[]) => sh.map((f) => (f === null ? 'x' : f)).join('');

describe('chord fingering solver', () => {
  it('finds the real shape of every benchmark voicing within the top 3, and first for most', () => {
    let first = 0;
    for (const c of CHORD_CASES) {
      const r = solveFingering(caseMidis(c), opts);
      const keys = r.fingerings.slice(0, 3).map((f) => key(f.shape));
      expect(keys, c.name).toContain(key(c.shape));
      if (keys[0] === key(c.shape)) first++;
    }
    expect(first).toBeGreaterThanOrEqual(26);
  });

  it('every fingering uses each string once, valid frets, ≤ 4 fingers and a span ≤ 5', () => {
    for (const c of CHORD_CASES) {
      for (const f of solveFingering(caseMidis(c), opts).fingerings) {
        expect(new Set(f.positions.map((p) => p.string)).size).toBe(f.positions.length);
        for (const p of f.positions) expect(STANDARD.strings[p.string] + p.fret).toBe(p.midi);
        expect(f.fingers).toBeLessThanOrEqual(4);
        expect(f.span).toBeLessThanOrEqual(5);
      }
    }
  });

  it('uses a barre for the F major E-shape and reports it', () => {
    const r = solveFingering([41, 48, 53, 57, 60, 65], opts);
    expect(key(r.fingerings[0].shape)).toBe('133211');
    expect(r.fingerings[0].barre).toMatchObject({ fret: 1, fromString: 0, toString: 5 });
    expect(r.fingerings[0].fingers).toBe(4);
  });

  it('a partial barre that is not on the lowest fret (E9 at the 7th fret)', () => {
    const r = solveFingering([52, 56, 62, 66, 71], opts);
    expect(key(r.fingerings[0].shape)).toBe('x76777');
    expect(r.fingerings[0].barre?.fret).toBe(7);
  });

  it('reports ambiguity instead of impossible tablature', () => {
    expect(solveFingering([40, 41, 42, 43, 44, 45, 46], opts)).toMatchObject({ fingerings: [], ambiguous: true });
    const r = solveFingering([40, 76 + 12], opts); // E2 + E6: too far apart for one hand on this neck
    expect(r.fingerings).toHaveLength(0);
    expect(r.reason).toBeTruthy();
    expect(solveFingering([30], opts).reason).toMatch(/outside/);
  });

  it('the previous hand position moves the choice up the neck', () => {
    const low = solveFingering([62, 66], opts).fingerings[0];
    const high = solveFingering([62, 66], { ...opts, hand: 8 }).fingerings[0];
    expect(Math.max(...high.positions.map((p) => p.fret))).toBeGreaterThan(Math.max(...low.positions.map((p) => p.fret)));
  });

  it('respects a capo', () => {
    const r = solveFingering([45, 52, 57], { ...opts, capo: 2 });
    for (const f of r.fingerings) for (const p of f.positions) expect(p.fret).toBeGreaterThanOrEqual(2);
  });
});

describe('chord naming and theory', () => {
  it('names inversions with the bass note', () => {
    expect(detectChords([42, 50, 57, 62, 66])[0].symbol).toBe('D/F#');
    expect(detectChords([43, 48, 52, 55, 60, 64])[0]).toMatchObject({ symbol: 'C/G', inversion: 2 });
  });

  it('suggests resolutions by chord function', () => {
    expect(resolutionChords(7, CHORD_BY_ID['7'], false)[0].symbol).toBe('C'); // G7 → C
    expect(resolutionChords(11, CHORD_BY_ID['dim'], false)[0].symbol).toBe('C'); // B° → C
    expect(resolutionChords(2, CHORD_BY_ID['m7b5'], false)[0].symbol).toBe('G7'); // Dø → G7
    expect(resolutionChords(2, CHORD_BY_ID['sus4'], false)[0].symbol).toBe('D');
  });
});

describe('polyphonic detector options (Phase 4 experiments)', () => {
  it('octave-doubling search and octave verification are off by default (no measured gain)', () => {
    const d = new PolyphonicDetector({ sampleRate: 48000 });
    expect(d.opts.doublings).toBe(false);
    expect(d.opts.verifyOctaves).toBe(false);
  });
});
