import { describe, expect, it } from 'vitest';
import { generateHexatonic, HEX_SCALES, HEX_SPAN, hexChords, hexPositions, homePosition, type HexOptions } from '../practice/Hexatonic';
import { MAX_LEAP } from '../practice/ArpeggioGenerator';
import { CHORD_BY_ID, chordPcs } from '../theory/ChordEngine';
import { getScale, scaleContext, scaleNoteNames } from '../theory/ScaleEngine';
import { comfortFrets } from '../guitar/FretboardMapper';

const STANDARD = [40, 45, 50, 55, 59, 64], DROP_D = [38, 45, 50, 55, 59, 64];
const neck = (rootPc: number, scaleId: string, tuning = STANDARD, capo = 0) => ({ rootPc, scaleId, tuning, fretCount: 22, capo, maxFrets: comfortFrets(6, 22, 17, 19) });
const pcs = (rootPc: number, id: string) => scaleContext(rootPc, getScale(id)).pcs;

describe('hexatonic scales', () => {
  it('have the right six notes', () => {
    const notes = (id: string) => scaleNoteNames(scaleContext(9, getScale(id))).join(' ');
    expect(notes('minor-hexatonic')).toBe('A B C D E G');
    expect(notes('blues')).toBe('A C D Eb E G');
    expect(notes('major-hexatonic')).toBe('A B C# D E F#');
    expect(notes('lydian-hexatonic')).toBe('A B C# D# E F#');
    for (const h of HEX_SCALES) expect(pcs(0, h.id).size).toBe(6);
  });

  it('every chord is made of notes of its scale, and the exercise ends at home', () => {
    for (const h of HEX_SCALES) {
      const chords = hexChords(9, h.id);
      for (const c of chords) for (const pc of chordPcs(c.rootPc, CHORD_BY_ID[c.typeId])) expect(pcs(9, h.id), `${h.id} ${c.symbol}`).toContain(pc);
      expect(chords.at(-1)!.rootPc).toBe(9);
    }
    expect(hexChords(9, 'minor-hexatonic').map((c) => c.symbol)).toEqual(['Am', 'G', 'C', 'Am']);
  });
});

describe('hexatonic positions', () => {
  it('start at the scale notes of the low string, home on the key note', () => {
    const a = neck(9, 'minor-hexatonic');
    expect(hexPositions(a)).toEqual([1, 3, 5, 7, 8, 10, 12]);
    expect(homePosition(hexPositions(a), a)).toBe(5);
    const e = neck(4, 'blues');
    expect(homePosition(hexPositions(e), e)).toBe(1); // open position
  });
});

describe('hexatonic exercises', () => {
  // every key, scale and position, in two tunings and with a capo
  const all: HexOptions[] = [];
  for (const [tuning, capo] of [[STANDARD, 0], [DROP_D, 0], [STANDARD, 3]] as const)
    for (const h of HEX_SCALES) for (let root = 0; root < 12; root += tuning === STANDARD && !capo ? 1 : 4) {
      const n = neck(root, h.id, [...tuning], capo);
      for (const position of hexPositions(n)) all.push({ ...n, position });
    }

  it.each([['chord-tones', 5], ['chord-tones', 4], ['melodic', 5], ['melodic', 4], ['run', 5], ['run', 4]] as const)('%s in %i frets: only scale notes, one position, no jumps', (style, span) => {
    for (const o of all) {
      const at = `${o.scaleId} ${o.rootPc} @${o.position} capo ${o.capo} low ${o.tuning[0]}`;
      const ex = generateHexatonic({ ...o, style, span });
      expect(ex.events.length, at).toBeGreaterThan(8);
      const scale = pcs(o.rootPc, o.scaleId);
      ex.events.forEach((n, i) => {
        expect(n.midi).toBe(o.tuning[n.string] + n.fret);
        if (!scale.has(n.midi % 12)) throw new Error(`${at}: ${n.midi} is not in the scale`);
        const open = n.fret === o.capo && o.position === o.capo! + 1;
        if (!open && (n.fret < o.position || n.fret > o.position + span - 1)) throw new Error(`${at}: fret ${n.fret}`);
        const p = ex.events[i - 1];
        if (p && (Math.abs(p.string - n.string) > 1 || Math.abs(p.midi - n.midi) > MAX_LEAP)) throw new Error(`${at}: jump at note ${i + 1}`);
      });
      expect(ex.events.at(-1)!.midi % 12, at).toBe(o.rootPc);
      if (style === 'run' && span === HEX_SPAN && o.tuning[0] === 40) {
        // nothing left out in standard tuning: consecutive notes are neighbours in the scale
        const steps = getScale(o.scaleId).semitones;
        const idx = (m: number) => Math.floor((m - o.rootPc) / 12) * 6 + steps.indexOf((((m - o.rootPc) % 12) + 12) % 12);
        for (let i = 1; i < ex.events.length; i++) if (Math.abs(idx(ex.events[i].midi) - idx(ex.events[i - 1].midi)) !== 1) throw new Error(`${at}: gap in the run at note ${i + 1}`);
      }
    }
  }, 60_000);

  it('is repeatable, and another seed writes another melody', () => {
    const o = { ...neck(9, 'minor-hexatonic'), position: 5 };
    const line = (seed: number) => generateHexatonic({ ...o, seed }).events.map((n) => n.midi).join();
    expect(line(1)).toBe(line(1));
    expect(new Set([0, 1, 2, 3, 4].map(line)).size).toBeGreaterThan(2);
  });
});
