import { describe, expect, it } from 'vitest';
import { analyzeRecording, soundingAt, toTabEvents } from '../analysis/OfflineAnalyzer';
import { computePeaks } from '../analysis/analysisStore';
import { buildPerformance, SR, scoreDetections } from '../benchmarks/soloBenchmark';
import { renderChord } from '../benchmarks/chordBenchmark';
import { CHORD_CASES } from '../benchmarks/chordCorpus';
import { TabHistory } from '../guitar/TabEditor';
import { toAsciiTab, toMusicXml, type TabEvent } from '../guitar/TablatureGenerator';
import { concat, silence } from './signals';

const STD = [40, 45, 50, 55, 59, 64];
const base = { sampleRate: SR, tuning: STD, fretCount: 22, capo: 0, a4: 440, profile: 'clean' as const };

describe('offline recording analysis (§29)', () => {
  it('transcribes a synthetic pentatonic phrase with the live detector, faster than real time', async () => {
    const { signal, truth } = buildPerformance('pentatonic', 80, 2, 'clean');
    const r = await analyzeRecording(signal, { ...base, mode: 'mono' });
    const sc = scoreDetections(truth, r.notes.map((n) => ({ midi: n.midi, on: n.start, off: n.end })));
    expect(sc.recall).toBeGreaterThanOrEqual(0.9);
    expect(sc.precision).toBeGreaterThanOrEqual(0.8);
    expect(r.speed).toBeGreaterThan(5);
    for (const n of r.notes) {
      expect(STD[n.string] + n.fret).toBe(n.midi); // every position plays the detected pitch
      expect(n.end).toBeGreaterThan(n.start);
    }
  });
  it('polyphonic analysis groups a strum into a chord with a playable shape', async () => {
    const am = CHORD_CASES.find((c) => c.symbol === 'Am')!;
    const { sig } = renderChord(am);
    const r = await analyzeRecording(concat(sig, silence(SR / 2)), { ...base, mode: 'poly' });
    expect(r.chords.length).toBeGreaterThanOrEqual(1);
    const c = r.chords[0];
    expect(c.symbol).toMatch(/^Am/);
    expect(c.shape).not.toBeNull();
    const grouped = r.notes.filter((n) => n.group !== undefined);
    expect(new Set(grouped.map((n) => n.string)).size).toBe(grouped.length); // one note per string
  });
  it('tab events keep separate velocity, detection and position fields', () => {
    const tab = toTabEvents([{ id: 1, midi: 57, start: 1, end: 1.5, velocity: 0.6, confidence: 0.9, articulation: 'picked', bendCents: 0, vibrato: false, string: 2, fret: 7, positionScore: 0.7 }]);
    expect(tab[0]).toMatchObject({ velocity: 0.6, velocityEstimated: true, detectionConfidence: 0.9, positionScore: 0.7, confirmed: false, source: 'file', duration: 0.5, audioTime: 1 });
    expect(soundingAt([{ id: 1, midi: 57, start: 1, end: 1.5 } as never], 1.2)).toHaveLength(1);
  });
  it('waveform peaks', () => {
    const p = computePeaks(new Float32Array([0, 1, -1, 0.5]), 2);
    expect([...p]).toEqual([0, 1, -1, 0.5]);
  });
});

const ev = (id: number, start: number, string: number, fret: number, duration = 0.2, articulation?: string): TabEvent =>
  ({ id, midi: STD[string] + fret, string, fret, start, duration, confirmed: false, articulation });

describe('tablature editing and export (§30)', () => {
  it('undo / redo of corrections, articulation changes and deletes', () => {
    const h = new TabHistory([ev(1, 0, 2, 7), ev(2, 0.5, 3, 5)]);
    h.apply({ kind: 'move', id: 1, string: 3, fret: 2 });
    h.apply({ kind: 'articulation', id: 2, articulation: 'vibrato' });
    h.apply({ kind: 'delete', id: 2 });
    expect(h.current).toHaveLength(1);
    expect(h.current[0]).toMatchObject({ string: 3, fret: 2, edited: true });
    h.undo();
    expect(h.current.find((t) => t.id === 2)?.articulation).toBe('vibrato');
    h.undo(); h.undo();
    expect(h.current[0]).toMatchObject({ string: 2, fret: 7 });
    expect(h.canUndo).toBe(false);
    h.redo();
    expect(h.current[0].string).toBe(3);
    h.apply({ kind: 'move', id: 1, string: 1, fret: 12 });
    expect(h.canRedo).toBe(false); // a new edit clears the redo stack
  });
  it('ASCII tab marks vibrato with ~', () => {
    expect(toAsciiTab([ev(1, 0, 5, 5, 0.5, 'vibrato')], STD, { tempo: 60 })).toContain('5~');
  });
  it('MusicXML: TAB staff, string/fret, chords and full 4/4 measures', () => {
    // tempo 60: a sixteenth = 0.25 s; a C-major dyad at beat 1, single notes after, a gap (rest), then a bar 2 note
    const tab = [ev(1, 0, 1, 3, 1), ev(2, 0, 2, 2, 1), ev(3, 1, 3, 0, 0.5, 'hammer-on'), ev(4, 2.5, 4, 1, 0.25), ev(5, 4, 5, 0, 1)];
    const xml = toMusicXml(tab, STD, 60);
    expect(xml).toContain('<sign>TAB</sign>');
    expect(xml).toContain('<staff-lines>6</staff-lines>');
    expect((xml.match(/<measure /g) ?? []).length).toBe(2);
    expect((xml.match(/<chord\/>/g) ?? []).length).toBe(1);
    expect(xml).toContain('<string>5</string><fret>3</fret>');
    expect(xml).toContain('<hammer-on type="start">H</hammer-on>');
    // KI-30: start lives on the previous note on the same string, stop on the destination
    const legato = [ev(10, 0, 2, 7, 0.5), ev(11, 0.5, 2, 9, 0.5, 'hammer-on')];
    const lx = toMusicXml(legato, STD, 60);
    const notes = lx.split('<note>').slice(1).filter((n) => !n.includes('<rest/>'));
    expect(notes[0]).toContain('<hammer-on type="start">H</hammer-on>');
    expect(notes[0]).not.toContain('type="stop"');
    expect(notes[1]).toContain('<hammer-on type="stop"/>');
    expect(notes[1]).not.toContain('type="start"');
    for (const m of xml.split('<measure ').slice(1)) {
      const notes = m.split('<note>').slice(1);
      const total = notes.filter((n) => !n.startsWith('<chord/>')).reduce((a, n) => a + Number(/<duration>(\d+)</.exec(n)![1]), 0);
      expect(total).toBe(16);
    }
  });
});
