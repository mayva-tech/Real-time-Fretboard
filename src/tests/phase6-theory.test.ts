import { describe, expect, it } from 'vitest';
import { adviseNote, tensionName } from '../theory/ImprovisationEngine';
import { CHORD_BY_ID } from '../theory/ChordEngine';
import { computeMarkers, patternPositions, scaleCtxFor } from '../guitar/FretboardModel';
import { pickModelSettings } from '../hooks/useFretboard';
import { pickHarmony } from '../hooks/useHarmony';
import { annotate, chordIndexAt, timelineFromProgression } from '../backing/ChordTimeline';
import { estimateChords } from '../backing/ChordEstimator';
import { patternPrompt, patternSequence, advanceSequence } from '../practice/Exercises';
import { DEFAULT_SETTINGS, type ActiveNote } from '../store/AppStore';

const aMinor = scaleCtxFor({ keyPc: 9, scaleId: 'natural-minor', customScale: [] });
const am7 = CHORD_BY_ID['m7'];

describe('theory assistant (§26)', () => {
  it('the prompt example: G over Am7 in A minor', () => {
    const a = adviseNote(7, aMinor, 9, am7);
    expect(a.role).toBe('chord-tone');
    expect(a.intervalToChordRoot).toBe('minor 7th');
    expect(a.resolutionTargets).toEqual(['A', 'E']);
    expect(a.suggestedScales).toContain('A minor pentatonic');
    expect(a.short).toBe('b7 · chord tone');
    expect(a.tensionLabel).toBeNull();
  });
  it('names tensions over the chord', () => {
    expect(adviseNote(11, aMinor, 9, am7).tensionLabel).toBe('9'); // B over Am7
    expect(adviseNote(2, aMinor, 9, am7).tensionLabel).toBe('11'); // D over Am7
    expect(adviseNote(5, aMinor, 9, am7).tensionLabel).toBe('b13'); // F over Am7
    expect(tensionName(3, CHORD_BY_ID['7'])).toBe('#9');
    expect(tensionName(3, am7)).toBeNull(); // C is the 3rd of Am7, not a #9
  });
  it('lists passing notes up to the next chord tone', () => {
    expect(adviseNote(0, aMinor, 9, am7).passingNotes).toEqual(['D']); // C → D → E
    expect(adviseNote(7, aMinor, 9, am7).passingNotes).toHaveLength(1); // G → G#/Ab → A (chromatic)
  });
  it('harmony priority: backing > progression > detected > tonic of the key', () => {
    const c = (rootPc: number, typeId: string) => ({ rootPc, typeId });
    expect(pickHarmony({ backing: c(0, 'maj'), progression: c(2, 'min'), detected: c(4, 'min'), keyPc: 9, minor: true }).source).toBe('backing');
    expect(pickHarmony({ backing: null, progression: c(2, 'min'), detected: c(4, 'min'), keyPc: 9, minor: true }).source).toBe('progression');
    expect(pickHarmony({ backing: null, progression: null, detected: c(4, 'min'), keyPc: 9, minor: true }).source).toBe('detected');
    expect(pickHarmony({ backing: null, progression: null, detected: null, keyPc: 9, minor: true })).toEqual({ rootPc: 9, typeId: 'min', source: 'key' });
  });
  it('nearby suggestions: targets and chord tones only inside the window', () => {
    const s = pickModelSettings({ ...DEFAULT_SETTINGS, showScale: false, showChord: true, chordRootPc: 9, chordTypeId: 'm7' });
    const all = computeMarkers({ s, active: [], targets: [4] });
    const near = computeMarkers({ s, active: [], targets: [4], suggestWindow: [3, 9] });
    expect(all.some((m) => m.fret > 9)).toBe(true);
    expect(near.length).toBeGreaterThan(0);
    expect(near.every((m) => m.fret >= 3 && m.fret <= 9)).toBe(true);
  });
  it('live notes are never hidden by the suggestion window', () => {
    const s = pickModelSettings({ ...DEFAULT_SETTINGS, positionMode: 'exact' });
    const note: ActiveNote = { id: 1, midi: 76, freq: 0, cents: 0, confidence: 1, start: 0, source: 'live' };
    expect(computeMarkers({ s, active: [note], suggestWindow: [0, 3] }).filter((m) => m.kind === 'live').some((m) => m.fret > 3)).toBe(true);
  });
});

describe('backing-track chord timeline (§27)', () => {
  it('repeats a progression at the tempo from the offset', () => {
    const tl = timelineFromProgression([{ rootPc: 9, typeId: 'm7' }, { rootPc: 2, typeId: 'm7' }], 120, 4, 1, 9);
    expect(tl.map((c) => c.t)).toEqual([1, 3, 5, 7]);
    expect(tl.map((c) => c.rootPc)).toEqual([9, 2, 9, 2]);
  });
  it('finds the chord sounding at a time', () => {
    const tl = timelineFromProgression([{ rootPc: 0, typeId: 'maj' }], 60, 2, 0.5, 10);
    expect(chordIndexAt(tl, 0.2)).toBe(-1);
    expect(chordIndexAt(tl, 0.5)).toBe(0);
    expect(chordIndexAt(tl, 2.49)).toBe(0);
    expect(chordIndexAt(tl, 2.5)).toBe(1);
    expect(chordIndexAt(tl, 99)).toBe(tl.length - 1);
  });
  it('manual marks are sorted and replace a mark at the same time', () => {
    let tl = annotate([], { t: 4, rootPc: 7, typeId: 'maj' });
    tl = annotate(tl, { t: 1, rootPc: 0, typeId: 'maj' });
    tl = annotate(tl, { t: 4.02, rootPc: 5, typeId: 'maj' });
    expect(tl.map((c) => [c.t, c.rootPc, c.source])).toEqual([[1, 0, 'manual'], [4.02, 5, 'manual']]);
  });
  it('EXPERIMENTAL estimator: recovers Am F C G from a synthetic backing track', async () => {
    const sr = 22050, secs = 2;
    const chords: [number[], string][] = [[[57, 60, 64], 'A min'], [[53, 57, 60], 'F maj'], [[48, 52, 55], 'C maj'], [[55, 59, 62], 'G maj']];
    const x = new Float32Array(sr * secs * chords.length);
    chords.forEach(([notes], ci) => {
      for (const m of [notes[0] - 12, ...notes]) {
        const f = 440 * 2 ** ((m - 69) / 12);
        for (let i = 0; i < sr * secs; i++) {
          const t = i / sr;
          let v = 0;
          for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f * h * t) / (h * h);
          x[ci * sr * secs + i] += 0.15 * v * Math.exp(-1.2 * t);
        }
      }
    });
    const tl = await estimateChords(x, sr, { fftSize: 4096 });
    expect(tl.map((c) => `${['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][c.rootPc]} ${c.typeId}`)).toEqual(chords.map(([, n]) => n));
    tl.forEach((c, i) => expect(Math.abs(c.t - i * secs)).toBeLessThan(0.5));
  });
});

describe('learning mode: pattern drill (§28)', () => {
  const s = { ...DEFAULT_SETTINGS, keyPc: 9, scaleId: 'minor-pentatonic', scalePattern: 'box1' as const };
  it('box 1 of A minor pentatonic goes up 12 notes from A2 and back down', () => {
    const seq = patternSequence(patternPositions(s)!, s.tuning);
    expect(seq).toHaveLength(23);
    expect(seq[0]).toBe(45);
    expect(seq[11]).toBe(Math.max(...seq));
    expect(seq.slice(12)).toEqual(seq.slice(0, 11).reverse());
  });
  it('prompts require the exact octave and advance through the sequence', () => {
    const seq = patternSequence(patternPositions(s)!, s.tuning);
    const ctx = scaleCtxFor(s);
    const p0 = patternPrompt(seq, 0, ctx, 'Pentatonic box 1');
    expect(p0.acceptMidi).toEqual([45]);
    expect(p0.text).toBe('Play A2');
    const p1 = advanceSequence(p0, ctx)!;
    expect(p1.acceptMidi).toEqual([seq[1]]);
    expect(p1.sub).toContain('Pentatonic box 1');
    let p = p0;
    for (let i = 1; i < seq.length; i++) p = advanceSequence(p, ctx)!;
    expect(advanceSequence(p, ctx)).toBeNull();
  });
});

describe('scale as a backdrop for a chord (practice arpeggios)', () => {
  const s = { ...pickModelSettings(DEFAULT_SETTINGS), showScale: true, keyPc: 0, scaleId: 'major', scalePattern: 'full' as const, showChord: true, chordRootPc: 5, chordTypeId: 'maj' };
  const box = computeMarkers({ s, active: [], suggestWindow: [5, 8], scaleWindow: [5, 8], scaleBackdrop: true });
  it('shows every scale note of the four frets and nothing outside them', () => {
    expect(box.every((m) => m.fret >= 5 && m.fret <= 8)).toBe(true);
    expect(new Set(box.map((m) => m.midi % 12))).toEqual(new Set([0, 2, 4, 5, 7, 9, 11]));
  });
  it('only the chord root is red: C is a chord note of F, not a root', () => {
    expect(new Set(box.filter((m) => m.kind === 'root').map((m) => m.midi % 12))).toEqual(new Set([5]));
    expect(new Set(box.filter((m) => m.kind === 'chord').map((m) => m.midi % 12))).toEqual(new Set([0, 9]));
    expect(new Set(box.filter((m) => m.kind === 'scale').map((m) => m.midi % 12))).toEqual(new Set([2, 4, 7, 11]));
  });
});
