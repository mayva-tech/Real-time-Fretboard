import { describe, expect, it } from 'vitest';
import { arrange, hear, heardShare, partCount, skip, SPAN, START, toExercise, type Arrangement, type ChordMelodyOptions, type Step } from '../practice/ChordMelody';
import { parseTune, TUNES } from '../practice/Tunes';
import { rateShape } from '../guitar/ChordFingering';
import { comfortFrets } from '../guitar/FretboardMapper';
import { layoutAsciiTab, playingAt, toMusicXml } from '../guitar/TablatureGenerator';
import { CHORD_BY_ID, chordPcs } from '../theory/ChordEngine';

const STANDARD = [40, 45, 50, 55, 59, 64], DROP_D = [38, 45, 50, 55, 59, 64];
const neck = (o: Partial<ChordMelodyOptions> = {}): ChordMelodyOptions => ({ tuning: STANDARD, fretCount: 22, maxFrets: comfortFrets(6, 22, 17, 19), ...o });
const tune = (id: string) => TUNES.find((t) => t.id === id)!;

describe('tunes', () => {
  it.each(TUNES.map((t) => [t.title, t] as const))('%s: every bar is full and has a chord', (_, t) => {
    const melody = t.melody.split('|'), chords = t.chords.split('|');
    expect(chords.length).toBe(melody.length);
    melody.forEach((bar, i) => {
      const beats = bar.trim().split(/\s+/).reduce((a, x) => a + Number(x.split(':')[1] ?? 1), 0);
      expect(beats, `bar ${i + 1}`).toBe(t.pickup && i === 0 ? t.pickup : t.beatsPerBar);
    });
    const p = parseTune(t);
    for (const c of p.chords) {
      expect(CHORD_BY_ID[c.typeId]).toBeDefined();
      // a melody note starts with every chord
      expect(p.notes.some((n) => n.start === c.start), `chord at beat ${c.start}`).toBe(true);
    }
    expect(p.notes[0].start).toBe(t.pickup ? t.beatsPerBar - t.pickup : 0);
  });

  it('Ode to Joy in C starts E E F G, G F E D', () => {
    const a = arrange(tune('ode-to-joy'), neck())!;
    expect(a.notes.filter((n) => n.role === 'melody').slice(0, 8).map((n) => n.midi % 12)).toEqual([4, 4, 5, 7, 7, 5, 4, 2]);
    expect(a.chords.slice(0, 3).map((c) => c.symbol)).toEqual(['C', 'G7', 'Am']);
  });
});

function verify(a: Arrangement, o: ChordMelodyOptions, at: string): void {
  const capo = o.capo ?? 0;
  const melody = a.notes.filter((n) => n.role === 'melody');
  for (const n of a.notes) {
    if (n.midi !== o.tuning[n.string] + n.fret || n.fret < capo || n.fret > o.fretCount) throw new Error(`${at}: wrong pitch or fret`);
    if (n.fret > capo && n.fret > o.maxFrets![n.string]) throw new Error(`${at}: fret ${n.fret} on string ${n.string}`);
  }
  for (const c of a.chords) {
    if (c.frets[1] - c.frets[0] >= SPAN) throw new Error(`${at}: box of ${c.symbol} is too wide`);
    const inside = a.notes.filter((n) => n.start >= c.start - 1e-6 && n.start < c.end - 1e-6);
    for (const n of inside) if (n.fret !== capo && (n.fret < c.frets[0] || n.fret > c.frets[1])) throw new Error(`${at}: ${c.symbol} leaves the box`);
    if (!c.grip) continue;
    const struck = inside.filter((n) => n.start === c.start).sort((x, y) => x.midi - y.midi);
    if (struck.at(-1)!.role !== 'melody') throw new Error(`${at}: the melody is not on top of ${c.symbol}`);
    if (!rateShape(c.grip, { tuning: o.tuning, fretCount: o.fretCount, capo })) throw new Error(`${at}: ${c.symbol} ${c.grip} is not playable`);
    const tones = chordPcs(c.rootPc, CHORD_BY_ID[c.typeId]);
    for (const n of struck.slice(0, -1)) if (!tones.includes(n.midi % 12)) throw new Error(`${at}: ${n.midi} is not in ${c.symbol}`);
  }
  // one string sounds one note at a time, and chord notes never cover the melody
  for (const n of a.notes) for (const m of a.notes) {
    if (m !== n && m.string === n.string && m.start >= n.start && m.start < n.start + n.beats - 1e-6 && !(n.role === 'melody' && m.role === 'melody')) throw new Error(`${at}: string ${n.string} is asked for twice at beat ${m.start}`);
  }
  if (melody.some((m, i) => i > 0 && m.start <= melody[i - 1].start)) throw new Error(`${at}: melody order`);
}

describe('arranger', () => {
  it.each([['standard', {}], ['drop D', { tuning: DROP_D }], ['capo 3', { capo: 3 }]] as const)('%s: every tune in every key is playable, melody on top', (name, extra) => {
    for (const t of TUNES) for (let keyPc = 0; keyPc < 12; keyPc++) for (const area of ['low', 'middle'] as const) {
      const o = neck({ ...extra, tuning: [...('tuning' in extra ? extra.tuning : STANDARD)], keyPc, area });
      const at = `${t.id} key ${keyPc} ${area} ${name}`;
      const a = arrange(t, o);
      if (!a) throw new Error(`${at}: no arrangement`);
      verify(a, o, at);
      const p = parseTune(t);
      const melody = a.notes.filter((n) => n.role === 'melody');
      // the whole tune, note for note
      expect(melody.map((n) => n.midi - melody[0].midi), at).toEqual(p.notes.map((n) => n.step - p.notes[0].step));
      expect(melody.map((n) => n.start), at).toEqual(p.notes.map((n) => n.start));
    }
  }, 60_000);

  it('in the tune\'s own key most chords have three notes or more, and the hand moves little', () => {
    for (const t of TUNES) for (const area of ['low', 'middle'] as const) {
      const a = arrange(t, neck({ area }))!;
      const grips = a.chords.filter((c) => c.grip);
      const full = grips.filter((c) => c.grip!.filter((f) => f !== null).length >= 3).length;
      expect(full / grips.length, `${t.id} ${area}`).toBeGreaterThan(0.9);
      const moves = a.chords.slice(1).map((c, i) => Math.abs(c.frets[0] - a.chords[i].frets[0]));
      expect(Math.max(...moves), `${t.id} ${area}`).toBeLessThanOrEqual(5);
    }
  });

  it('low frets stay lower on the neck than the middle', () => {
    const mean = (area: 'low' | 'middle') => { const c = arrange(tune('ode-to-joy'), neck({ area }))!.chords; return c.reduce((a, x) => a + x.frets[0], 0) / c.length; };
    expect(mean('low')).toBeLessThan(3);
    expect(mean('middle')).toBeGreaterThan(5);
  });
});

describe('exercise', () => {
  it('the three steps add notes under the same melody and fingering', () => {
    for (const t of TUNES) {
      const a = arrange(t, neck())!;
      const [m, b, f] = (['melody', 'bass', 'full'] as const).map((level) => toExercise(a, { level, part: null, tempo: 60 }));
      const places = (e: typeof m) => new Set(e.events.map((n) => `${n.start} ${n.string} ${n.fret}`));
      for (const x of places(m)) expect(places(b)).toContain(x);
      for (const x of places(b)) expect(places(f)).toContain(x);
      expect(b.events.length).toBeGreaterThan(m.events.length);
      expect(f.events.length).toBeGreaterThan(b.events.length);
      expect(m.steps.every((s) => s.ids.length === 1)).toBe(true);
      expect(f.steps.map((s) => s.midis.at(-1))).toEqual(m.steps.map((s) => s.midis[0]));
    }
  });

  it('the parts hold every note of the tune once, each starting with its pickup', () => {
    for (const t of TUNES) {
      const a = arrange(t, neck())!;
      const parts = Array.from({ length: partCount(a) }, (_, part) => toExercise(a, { level: 'full', part, tempo: 60 }));
      expect(parts.flatMap((p) => p.events.map((n) => `${n.string} ${n.fret}`))).toEqual(toExercise(a, { level: 'full', part: null, tempo: 60 }).events.map((n) => `${n.string} ${n.fret}`));
      for (const p of parts) {
        // on a bar line, or in the bar before it (a phrase may have fewer pickup notes than the first one)
        expect(p.events[0].start).toBeGreaterThanOrEqual(t.pickup ? t.beatsPerBar - t.pickup : 0);
        expect(p.events[0].start).toBeLessThanOrEqual(t.pickup ? t.beatsPerBar : 0);
        expect(p.grips.length).toBe(p.bars.length);
        expect(p.bars[0].start).toBe(0);
        p.bars.slice(1).forEach((b, i) => expect(b.start).toBeCloseTo(p.bars[i].end));
        expect(p.bars.at(-1)!.end).toBeGreaterThanOrEqual(p.events.at(-1)!.start + p.events.at(-1)!.duration - 1e-6);
      }
    }
  });

  it('a waltz has three beats per bar in the tab and in MusicXML', () => {
    const { events } = toExercise(arrange(tune('amazing-grace'), neck())!, { level: 'full', part: 0, tempo: 60 });
    const line = layoutAsciiTab(events, STANDARD, { tempo: 60, beatsPerMeasure: 3 }).find((l) => l.text.startsWith('E|'))!;
    expect(line.text.split('|')[1].length).toBe(36);
    const xml = toMusicXml(events, STANDARD, 60, 'x', 3);
    expect(xml).toContain('<beats>3</beats>');
    for (const m of xml.split('<measure').slice(1)) {
      const total = [...m.matchAll(/<note>(<chord\/>)?.*?<duration>(\d+)</g)].reduce((a, x) => a + (x[1] ? 0 : Number(x[2])), 0);
      expect(total).toBe(12);
    }
  });

  it('a held chord stays lit under the melody', () => {
    const n = (id: number, start: number, duration: number) => ({ id, midi: 60, string: id, fret: 1, start, duration, confirmed: true });
    const tab = [n(1, 0, 2), n(2, 0, 0.9), n(3, 1, 0.9)];
    expect([...playingAt(tab, 1.2, true)]).toEqual([1, 3]);
    expect([...playingAt(tab, 1.2)]).toEqual([3]);
  });
});

describe('listening', () => {
  const steps: Step[] = [{ time: 0, ids: [1, 2, 3], midis: [48, 55, 64] }, { time: 1, ids: [4], midis: [64] }, { time: 2, ids: [5], midis: [55] }];
  const play = (notes: [number, number][]) => notes.reduce((s, [m, t]) => hear(s, steps, m, t), START);

  it('a rolled chord: the notes under the melody count, the melody moves on', () => {
    expect(play([[48, 0], [55, 200]])).toMatchObject({ index: 0, heard: [48, 55] });
    expect(play([[48, 0], [55, 200], [64, 400]])).toMatchObject({ index: 1, chordHeard: 2, chordTotal: 2, melodyHeard: 1, other: 0 });
  });

  it('a strummed chord: notes detected just after the melody still belong to it', () => {
    const s = play([[64, 0], [64, 30], [48, 60], [55, 90]]);
    expect(s).toMatchObject({ index: 1, chordHeard: 2, other: 0 });
    // the G of the chord, heard late, is not taken for the G of the last step
    expect(play([[64, 0], [64, 200], [55, 250]])).toMatchObject({ index: 3 });
    expect(play([[64, 0], [55, 100]])).toMatchObject({ index: 1 });
  });

  it('other notes and other octaves do not move the tune', () => {
    expect(play([[52, 0], [76, 300]])).toMatchObject({ index: 0, other: 2 });
  });

  it('skipping counts as not heard, and nothing happens after the end', () => {
    let s = skip(START, steps);
    expect(heardShare(s)).toBe(0);
    s = hear(hear(s, steps, 64, 0), steps, 55, 500);
    expect(s).toMatchObject({ index: 3, skipped: 1, melodyHeard: 2 });
    expect(heardShare(s)).toBeCloseTo(2 / 5);
    expect(hear(s, steps, 60, 900)).toBe(s);
    expect(skip(s, steps)).toBe(s);
    expect(heardShare(START)).toBeNull();
  });
});
