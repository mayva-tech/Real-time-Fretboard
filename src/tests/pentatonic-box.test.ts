import { describe, expect, it } from 'vitest';
import { HAND_WRITTEN, generatedPhrases } from '../benchmarks/positionCorpus';
import { scorePhrase, sumPosition } from '../benchmarks/positionBenchmark';
import { DEFAULT_HAND_SPAN, PositionTracker, pentatonicBoxes, pentatonicRoot } from '../guitar/PositionTracker';
import { boxBreaks } from '../guitar/Playability';

const STD = [40, 45, 50, 55, 59, 64];
const OLD = { ...DEFAULT_HAND_SPAN, boxSec: 0 };

function breaks(phrases: typeof HAND_WRITTEN, span: typeof DEFAULT_HAND_SPAN, boxes: boolean): number {
  let n = 0;
  for (const p of phrases) {
    const root = boxes ? pentatonicRoot(p.notes.map((x, i) => ({ midi: x.midi, start: x.time, end: p.notes[i + 1]?.time ?? x.time + 0.3 }))) : null;
    const ctx = { tuning: p.tuning, fretCount: 22, capo: 0, range: null, style: 'balanced' as const, boxes: root === null ? null : pentatonicBoxes(root, p.tuning, 22) };
    const t = new PositionTracker({ width: 16, window: 1e9, handSpan: span });
    for (const x of p.notes) t.push(x.midi, ctx, x.time, x.legato);
    const path = t.bestPath();
    n += boxBreaks(p.notes.map((x, i) => ({ time: x.time, string: path[i].string, fret: path[i].fret, legato: x.legato })), DEFAULT_HAND_SPAN);
  }
  return n;
}

describe('pentatonic box positions', () => {
  it('builds the five A minor pentatonic boxes, box 1 at frets 5–8', () => {
    const boxes = pentatonicBoxes(9, STD, 22);
    expect(boxes.length).toBeGreaterThanOrEqual(5);
    expect(boxes.some((b) => ['0:5', '0:8', '1:5', '1:7', '2:5', '2:7', '3:5', '3:7', '4:5', '4:8', '5:5', '5:8'].every((k) => b.has(k)))).toBe(true);
  });

  it('detects the pentatonic key of a lick, and none for a seven-note scale played evenly', () => {
    const lick = [57, 60, 62, 64, 67, 69, 67, 64, 62, 60, 57].map((midi, i) => ({ midi, start: i * 0.25, end: i * 0.25 + 0.25 }));
    expect(pentatonicRoot(lick)).toBe(9);
    const scale = [52, 54, 55, 57, 59, 60, 62, 64].map((midi, i) => ({ midi, start: i * 0.25, end: i * 0.25 + 0.25 }));
    expect(pentatonicRoot(scale)).toBeNull();
  });

  it('keeps phrases in one box far more often, without losing string accuracy', () => {
    for (const set of [HAND_WRITTEN, generatedPhrases(60)]) {
      const before = sumPosition(set.map((p) => scorePhrase(p, { width: 16, handSpan: OLD })));
      const after = sumPosition(set.map((p) => scorePhrase(p, { width: 16, handSpan: DEFAULT_HAND_SPAN }, { boxes: true })));
      expect(after.refined).toBeGreaterThanOrEqual(before.refined);
      expect(breaks(set, DEFAULT_HAND_SPAN, true)).toBeLessThan(0.5 * breaks(set, OLD, false));
    }
  }, 60000);
});
