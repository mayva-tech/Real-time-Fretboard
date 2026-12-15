import { describe, expect, it } from 'vitest';
import {
  aggregateBands, aggregateDegrees, aggregateHeat, analyzeSession, bandOf, compareSessions, filterRange, parseJsonExport,
  personalRecords, streakDays, toCsv, toJson, toReportHtml, weekStart, weeklyTotals,
} from '../practice/Analytics';
import type { PracticeRecord } from '../practice/PracticeDb';

const DAY = 86400000;
const NOW = new Date(2026, 11, 16, 12, 0).getTime(); // Wednesday

function rec(daysAgo: number, p: Partial<PracticeRecord> = {}): PracticeRecord {
  return {
    startedAt: NOW - daysAgo * DAY, durationSec: 600, exercise: 'free', key: 'A', scale: 'Minor pentatonic', notesDetected: 100,
    avgAbsCents: 8, exerciseAccuracy: null, scaleCompatibility: 0.9, timingStdMs: 40, coverage: 0.1, topNotes: [['A', 30]], topDegrees: [['1', 30], ['b3', 20]],
    heat: { '0:5': 3 }, ...p,
  };
}

describe('Phase 10: session analytics', () => {
  it('measures speed, string and position usage, techniques and degrees', () => {
    const notes = [
      { midi: 45, t: 0, string: 0, fret: 5 },
      { midi: 48, t: 250, string: 0, fret: 8 },
      { midi: 50, t: 500, string: 1, fret: 5, bendCents: 190 },
      { midi: 52, t: 750, string: 1, fret: 7, vibrato: true },
      { midi: 57, t: 1000, string: 3, fret: 0, estimated: false },
      { midi: 45, t: 9000 }, // no position
    ];
    const a = analyzeSession(notes, 30, 6, (m) => (m % 12 === 9 ? '1' : 'x'));
    expect(a.notesPerMin).toBeCloseTo(12);
    expect(a.peakNps).toBe(2.5); // 5 notes inside one 2 s window
    expect(a.medianIoiMs).toBe(250);
    expect(a.stringUsage).toEqual([2, 2, 0, 1, 0, 0]);
    expect(a.positionUsage).toEqual({ open: 1, '1–4': 0, '5–8': 4, '9–12': 0, '13+': 0 });
    expect(a.estimatedShare).toBeCloseTo(4 / 5);
    expect(a.bends).toBe(1);
    expect(a.avgBendCents).toBe(190);
    expect(a.vibratoNotes).toBe(1);
    expect(a.degrees).toEqual({ '1': 3, x: 3 });
    expect(bandOf(13)).toBe('13+');
  });

  it('handles an empty session', () => {
    const a = analyzeSession([], 0, 6, () => '1');
    expect(a.notesPerMin).toBe(0);
    expect(a.peakNps).toBe(0);
    expect(a.medianIoiMs).toBeNull();
  });
});

describe('Phase 10: history', () => {
  const rs = [rec(20), rec(9, { durationSec: 1800, notesDetected: 400 }), rec(1, { exerciseAccuracy: 0.8 }), rec(0, { avgAbsCents: 4, heat: { '0:5': 2, '1:7': 1 } })];

  it('filters by range and totals each week (Monday start, empty weeks kept)', () => {
    expect(filterRange(rs, 7, NOW)).toHaveLength(2);
    expect(filterRange(rs, null, NOW)).toHaveLength(4);
    expect(new Date(weekStart(NOW)).getDay()).toBe(1);
    const w = weeklyTotals(rs, 4, NOW);
    expect(w).toHaveLength(4);
    expect(w[3].sessions).toBe(2); // Tue + Wed this week
    expect(w[3].minutes).toBeCloseTo(20);
    expect(w[2].minutes).toBeCloseTo(30);
    expect(w[0].sessions).toBe(1);
    expect(w[0].week).toBeLessThan(w[1].week);
  });

  it('counts the practice streak', () => {
    expect(streakDays(rs, NOW)).toBe(2);
    expect(streakDays([rec(1), rec(2)], NOW)).toBe(2); // ending yesterday still counts
    expect(streakDays([rec(3)], NOW)).toBe(0);
  });

  it('finds personal records and labels estimated ones', () => {
    const r = personalRecords(rs);
    expect(r.find((x) => x.label === 'Longest session')?.value).toBe('30.0 min');
    expect(r.find((x) => x.label === 'Smallest pitch error')?.value).toBe('±4.0¢');
    expect(r.find((x) => x.label === 'Best exercise accuracy')?.value).toBe('80%');
    expect(r.find((x) => x.label === 'Widest fretboard coverage')?.measured).toBe(false);
  });

  it('aggregates heatmaps, degrees and position bands', () => {
    expect(aggregateHeat(rs)).toEqual({ '0:5': 11, '1:7': 1 });
    expect(aggregateDegrees(rs)[0]).toEqual(['1', 120]);
    const withA = rec(0, { analytics: analyzeSession([{ midi: 45, t: 0, string: 0, fret: 10 }], 10, 6, () => '1') });
    expect(aggregateBands([withA, rs[0]])['9–12']).toBe(1);
  });

  it('compares two sessions with a direction for "better"', () => {
    const c = compareSessions(rs[0], rs[3]);
    const pitch = c.find((x) => x.label.startsWith('Pitch'))!;
    expect(pitch.delta).toBe('−4.0');
    expect(pitch.better).toBe(true); // lower pitch error is better
    expect(c.find((x) => x.label === 'Duration')!.better).toBeNull();
    expect(c.find((x) => x.label === 'Exercise accuracy')!.delta).toBe('—');
  });
});

describe('Phase 10: export', () => {
  const rs = [rec(1, { id: 7, topNotes: [['A', 3], ['C, "x"', 1]] })];

  it('writes CSV with a header and escaped cells', () => {
    const lines = toCsv(rs).trim().split('\n');
    expect(lines[0].split(',')[0]).toBe('started');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"A:3 C, ""x"":1"');
  });

  it('round-trips JSON backups and rejects foreign files', () => {
    const back = parseJsonExport(toJson(rs));
    expect(Array.isArray(back)).toBe(true);
    expect((back as PracticeRecord[])[0].id).toBeUndefined();
    expect((back as PracticeRecord[])[0].notesDetected).toBe(100);
    expect(typeof parseJsonExport('{"a":1}')).toBe('string');
    expect(typeof parseJsonExport('not json')).toBe('string');
  });

  it('builds a printable report that escapes text', () => {
    const html = toReportHtml([rec(0, { key: '<b>' })], '30 days', NOW);
    expect(html).toContain('Practice report');
    expect(html).toContain('&lt;b&gt;');
    expect(html).not.toContain('<b>');
  });
});
