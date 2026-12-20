import { describe, expect, it } from 'vitest';
import { detectChords, CHORD_BY_ID } from '../theory/ChordEngine';
import { estimateKey, histogramFromNotes } from '../theory/KeyDetector';
import { diatonicChords, secondaryDominants } from '../theory/CircleOfFifths';
import { adviseNote } from '../theory/ImprovisationEngine';
import { cagedWindow, getScale, notesPerStringPattern, scaleContext, scaleNoteNames, SCALES, degreeLabel, relativeOf } from '../theory/ScaleEngine';
import { STANDARD } from '../guitar/TuningManager';

describe('scales', () => {
  it('supports all requested scales', () => {
    const ids = ['major', 'natural-minor', 'harmonic-minor', 'melodic-minor', 'major-pentatonic', 'minor-pentatonic', 'blues', 'chromatic', 'ionian', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'aeolian', 'locrian', 'phrygian-dominant', 'diminished', 'whole-tone'];
    for (const id of ids) expect(SCALES.find((s) => s.id === id), id).toBeDefined();
    expect(getScale('phrygian-dominant').semitones).toEqual([0, 1, 4, 5, 7, 8, 10]);
    expect(getScale('whole-tone').semitones).toEqual([0, 2, 4, 6, 8, 10]);
  });

  it('spells notes correctly per key', () => {
    expect(scaleNoteNames(scaleContext(5, getScale('major')))).toEqual(['F', 'G', 'A', 'Bb', 'C', 'D', 'E']);
    expect(scaleNoteNames(scaleContext(9, getScale('minor-pentatonic')))).toEqual(['A', 'C', 'D', 'E', 'G']);
    expect(degreeLabel(scaleContext(0, getScale('lydian')), 6)).toBe('#4');
  });

  it('A minor pentatonic box 1 spans frets 5–8', () => {
    const box = notesPerStringPattern(9, getScale('minor-pentatonic'), STANDARD.strings, 0, 2, 22);
    expect(box).toHaveLength(12);
    expect(Math.min(...box.map((p) => p.fret))).toBe(5);
    expect(Math.max(...box.map((p) => p.fret))).toBe(8);
  });

  it('three-notes-per-string G major pattern has 18 notes', () => {
    const p = notesPerStringPattern(7, getScale('major'), STANDARD.strings, 0, 3, 22);
    expect(p).toHaveLength(18);
  });

  it('CAGED E-shape window sits around the low-E root', () => {
    expect(cagedWindow(7, STANDARD.strings, 'E', 22)).toEqual([2, 6]);
  });

  it('relative keys', () => {
    expect(relativeOf(0, 'major')).toEqual({ rootPc: 9, scaleId: 'natural-minor' });
  });
});

describe('chord recognition', () => {
  it('C E G → C major', () => expect(detectChords([48, 52, 55])[0].symbol).toBe('C'));
  it('E G C → C/E, first inversion', () => {
    const c = detectChords([52, 55, 60])[0];
    expect(c.symbol).toBe('C/E');
    expect(c.inversion).toBe(1);
  });
  it('power chord', () => expect(detectChords([40, 47, 52])[0].symbol).toBe('E5'));
  it('dominant / major / minor sevenths', () => {
    expect(detectChords([43, 47, 50, 53])[0].symbol).toBe('G7');
    expect(detectChords([48, 52, 55, 59])[0].symbol).toBe('Cmaj7');
    expect(detectChords([45, 52, 55, 60])[0].symbol).toBe('Am7');
  });
  it('sus, add9, diminished, augmented', () => {
    expect(detectChords([50, 55, 57])[0].symbol).toBe('Dsus4');
    expect(detectChords([48, 50, 52, 55])[0].symbol).toBe('Cadd9');
    expect(detectChords([47, 50, 53])[0].symbol).toBe('Bdim');
    expect(detectChords([48, 52, 56]).map((c) => c.symbol)).toContain('Caug');
  });
  it('reports alternatives for ambiguous sets instead of forcing one answer', () => {
    const c = detectChords([48, 52, 55, 57]).map((x) => x.symbol); // C6 = Am7/C
    expect(c).toContain('C6');
    expect(c).toContain('Am7/C');
  });
  it('needs at least two pitch classes', () => expect(detectChords([57])).toEqual([]));
});

describe('key estimation', () => {
  it('never decides from a single note', () => {
    const h = Array(12).fill(0);
    h[9] = 10;
    expect(estimateKey(h)).toEqual([]);
  });
  it('C major scale → C major or A minor at the top', () => {
    const h = Array(12).fill(0);
    [0, 2, 4, 5, 7, 9, 11].forEach((p) => (h[p] = 1));
    h[0] = 4; h[7] = 3; h[4] = 3;
    const k = estimateKey(h);
    expect(['C major', 'A minor']).toContain(k[0].name);
  });
  it('histogramFromNotes builds duration-weighted pitch classes for analysis', () => {
    const h = histogramFromNotes([
      { midi: 60, weight: 2 }, // C
      { midi: 64, weight: 1 }, // E
      { midi: 67, weight: 1.5 }, // G
      { midi: 72, weight: 0.5 }, // C
    ]);
    expect(h[0]).toBe(2.5);
    expect(h[4]).toBe(1);
    expect(h[7]).toBe(1.5);
    const k = estimateKey(histogramFromNotes([
      { midi: 60, weight: 4 }, { midi: 62, weight: 1 }, { midi: 64, weight: 3 },
      { midi: 65, weight: 1 }, { midi: 67, weight: 3 }, { midi: 69, weight: 1 }, { midi: 71, weight: 1 },
    ]));
    expect(['C major', 'A minor']).toContain(k[0].name);
  });
});

describe('circle of fifths & improvisation', () => {
  it('diatonic chords of G major', () => {
    expect(diatonicChords(7, 'major').map((c) => c.symbol)).toEqual(['G', 'Am', 'Bm', 'C', 'D', 'Em', 'F#dim']);
    expect(diatonicChords(7, 'major', true).map((c) => c.symbol)).toEqual(['Gmaj7', 'Am7', 'Bm7', 'Cmaj7', 'D7', 'Em7', 'F#m7b5']);
  });
  it('secondary dominants of C', () => {
    expect(secondaryDominants(0, 'major').map((d) => d.symbol)).toEqual(['A7', 'B7', 'C7', 'D7', 'E7']);
  });
  it('spec example: A minor, Am7, played G', () => {
    const a = adviseNote(7, scaleContext(9, getScale('natural-minor')), 9, CHORD_BY_ID.m7);
    expect(a.intervalToChordRoot).toBe('minor 7th');
    expect(a.role).toBe('chord-tone');
    expect(a.chordTones).toEqual(['A', 'C', 'E', 'G']);
    expect(a.resolutionTargets).toEqual(['A', 'E']);
    expect(a.suggestedScales.join(' ')).toMatch(/A minor pentatonic/);
  });
  it('out-of-key notes are explained, not called mistakes', () => {
    const a = adviseNote(3, scaleContext(9, getScale('natural-minor')), 9, CHORD_BY_ID.m7); // Eb over Am7
    expect(a.role).toBe('chromatic');
    expect(a.explanation).toMatch(/not a mistake/);
  });
});
