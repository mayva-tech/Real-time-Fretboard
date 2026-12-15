import type { PracticeRecord } from './PracticeDb';

/**
 * Practice analytics (Phase 10, §38). Pure functions over locally stored sessions.
 *
 * Measured vs estimated:
 * - MEASURED from audio: note count, duration, pitch error (cents), timing, speed,
 *   note names and scale degrees (pitch is detected), bend size (pitch trajectory).
 * - ESTIMATED: string and fret (unless a per-string MIDI guitar supplied them),
 *   so string usage, position usage, coverage and the heatmap are estimates.
 *   Vibrato and bend detection are heuristics (TechniqueDetector).
 */

export interface AnalyticsNote {
  midi: number;
  t: number; // ms
  string?: number;
  fret?: number;
  /** position came from the estimator, not from a per-string MIDI pickup */
  estimated?: boolean;
  bendCents?: number;
  vibrato?: boolean;
}

export interface SessionAnalytics {
  v: 1;
  notesPerMin: number;
  /** most notes in any 2 s window, as notes per second */
  peakNps: number;
  medianIoiMs: number | null;
  /** notes per string index (0 = lowest) */
  stringUsage: number[];
  /** notes per position band */
  positionUsage: Record<PositionBand, number>;
  /** share of positioned notes whose position was estimated (0…1) */
  estimatedShare: number;
  bends: number;
  avgBendCents: number | null;
  vibratoNotes: number;
  /** all scale degrees, not just the top five */
  degrees: Record<string, number>;
}

export type PositionBand = 'open' | '1–4' | '5–8' | '9–12' | '13+';
export const POSITION_BANDS: PositionBand[] = ['open', '1–4', '5–8', '9–12', '13+'];

export function bandOf(fret: number): PositionBand {
  return fret <= 0 ? 'open' : fret <= 4 ? '1–4' : fret <= 8 ? '5–8' : fret <= 12 ? '9–12' : '13+';
}

export function analyzeSession(notes: AnalyticsNote[], durationSec: number, strings: number, degreeOf: (midi: number) => string): SessionAnalytics {
  const ts = notes.map((n) => n.t).sort((a, b) => a - b);
  let peak = 0;
  for (let i = 0, j = 0; i < ts.length; i++) {
    while (ts[i] - ts[j] > 2000) j++;
    peak = Math.max(peak, i - j + 1);
  }
  const iois = ts.slice(1).map((t, i) => t - ts[i]).filter((d) => d > 0 && d < 2000).sort((a, b) => a - b);
  const stringUsage = Array(strings).fill(0);
  const positionUsage = Object.fromEntries(POSITION_BANDS.map((b) => [b, 0])) as Record<PositionBand, number>;
  let positioned = 0, estimated = 0;
  for (const n of notes) {
    if (n.string === undefined || n.fret === undefined) continue;
    positioned++;
    if (n.estimated !== false) estimated++;
    if (n.string >= 0 && n.string < strings) stringUsage[n.string]++;
    positionUsage[bandOf(n.fret)]++;
  }
  const bends = notes.filter((n) => (n.bendCents ?? 0) >= 40);
  const degrees: Record<string, number> = {};
  for (const n of notes) { const d = degreeOf(n.midi); degrees[d] = (degrees[d] ?? 0) + 1; }
  return {
    v: 1,
    notesPerMin: durationSec > 0 ? (notes.length / durationSec) * 60 : 0,
    peakNps: Math.min(peak, notes.length) / 2,
    medianIoiMs: iois.length ? iois[Math.floor(iois.length / 2)] : null,
    stringUsage, positionUsage,
    estimatedShare: positioned ? estimated / positioned : 0,
    bends: bends.length,
    avgBendCents: bends.length ? bends.reduce((a, n) => a + n.bendCents!, 0) / bends.length : null,
    vibratoNotes: notes.filter((n) => n.vibrato).length,
    degrees,
  };
}

// ------------------------------------------------------------------ history

const DAY = 86400000;

export function filterRange(rs: PracticeRecord[], days: number | null, now = Date.now()): PracticeRecord[] {
  return days === null ? rs : rs.filter((r) => r.startedAt >= now - days * DAY);
}

/** Monday 00:00 local time of the week containing `t`. */
export function weekStart(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

export interface WeekTotal { week: number; minutes: number; notes: number; sessions: number }

/** Totals for each of the last `weeks` weeks (oldest first, empty weeks included). */
export function weeklyTotals(rs: PracticeRecord[], weeks = 8, now = Date.now()): WeekTotal[] {
  const cur = weekStart(now);
  const out: WeekTotal[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(cur);
    d.setDate(d.getDate() - 7 * i);
    out.push({ week: d.getTime(), minutes: 0, notes: 0, sessions: 0 });
  }
  for (const r of rs) {
    const w = out.find((x) => x.week === weekStart(r.startedAt));
    if (!w) continue;
    w.minutes += r.durationSec / 60;
    w.notes += r.notesDetected;
    w.sessions++;
  }
  return out;
}

/** Consecutive days with practice, ending today or yesterday. */
export function streakDays(rs: PracticeRecord[], now = Date.now()): number {
  const days = new Set(rs.map((r) => { const d = new Date(r.startedAt); d.setHours(0, 0, 0, 0); return d.getTime(); }));
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  if (!days.has(d.getTime())) d.setDate(d.getDate() - 1);
  let n = 0;
  while (days.has(d.getTime())) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

export interface PersonalRecord { label: string; value: string; at: number; id?: number; measured: boolean }

export function personalRecords(rs: PracticeRecord[]): PersonalRecord[] {
  const out: PersonalRecord[] = [];
  const best = (label: string, get: (r: PracticeRecord) => number | null | undefined, fmt: (v: number) => string, lower = false, measured = true) => {
    let b: PracticeRecord | null = null, bv = 0;
    for (const r of rs) {
      const v = get(r);
      if (v === null || v === undefined || !Number.isFinite(v)) continue;
      if (!b || (lower ? v < bv : v > bv)) { b = r; bv = v; }
    }
    if (b) out.push({ label, value: fmt(bv), at: b.startedAt, id: b.id, measured });
  };
  best('Longest session', (r) => r.durationSec, (v) => `${(v / 60).toFixed(1)} min`);
  best('Most notes', (r) => r.notesDetected, (v) => String(v));
  best('Fastest burst', (r) => r.analytics?.peakNps, (v) => `${v.toFixed(1)} notes/s`);
  best('Best exercise accuracy', (r) => r.exerciseAccuracy, (v) => `${Math.round(v * 100)}%`);
  best('Smallest pitch error', (r) => (r.notesDetected >= 10 ? r.avgAbsCents : null), (v) => `±${v.toFixed(1)}¢`, true);
  best('Steadiest timing', (r) => (r.notesDetected >= 10 ? r.timingStdMs : null), (v) => `σ ${v.toFixed(0)} ms`, true);
  best('Widest fretboard coverage', (r) => r.coverage, (v) => `${Math.round(v * 100)}%`, false, false);
  return out;
}

/** Summed heatmap over sessions ("string:fret" → count). */
export function aggregateHeat(rs: PracticeRecord[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rs) for (const [k, v] of Object.entries(r.heat ?? {})) out[k] = (out[k] ?? 0) + v;
  return out;
}

/** Summed degree counts (full counts when available, else the stored top five). */
export function aggregateDegrees(rs: PracticeRecord[]): [string, number][] {
  const out: Record<string, number> = {};
  for (const r of rs) {
    const src = r.analytics?.degrees ?? Object.fromEntries(r.topDegrees ?? []);
    for (const [k, v] of Object.entries(src)) out[k] = (out[k] ?? 0) + v;
  }
  return Object.entries(out).sort((a, b) => b[1] - a[1]);
}

export function aggregateStrings(rs: PracticeRecord[], strings: number): number[] {
  const out = Array(strings).fill(0);
  for (const r of rs) r.analytics?.stringUsage.forEach((v, i) => { if (i < strings) out[i] += v; });
  return out;
}

export function aggregateBands(rs: PracticeRecord[]): Record<PositionBand, number> {
  const out = Object.fromEntries(POSITION_BANDS.map((b) => [b, 0])) as Record<PositionBand, number>;
  for (const r of rs) if (r.analytics) for (const b of POSITION_BANDS) out[b] += r.analytics.positionUsage[b] ?? 0;
  return out;
}

export interface Comparison { label: string; a: string; b: string; delta: string; better: boolean | null }

/** Side-by-side of two sessions; `better` is null when "better" has no direction. */
export function compareSessions(a: PracticeRecord, b: PracticeRecord): Comparison[] {
  const row = (label: string, va: number | null | undefined, vb: number | null | undefined, fmt: (v: number) => string, higherIsBetter: boolean | null): Comparison => {
    const has = va !== null && va !== undefined && vb !== null && vb !== undefined;
    const d = has ? vb! - va! : null;
    return {
      label, a: va === null || va === undefined ? '—' : fmt(va), b: vb === null || vb === undefined ? '—' : fmt(vb),
      delta: d === null ? '—' : `${d >= 0 ? '+' : '−'}${fmt(Math.abs(d))}`,
      better: d === null || higherIsBetter === null || d === 0 ? null : (d > 0) === higherIsBetter,
    };
  };
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return [
    row('Duration', a.durationSec / 60, b.durationSec / 60, (v) => `${v.toFixed(1)} min`, null),
    row('Notes', a.notesDetected, b.notesDetected, (v) => String(Math.round(v)), null),
    row('Notes per minute', a.analytics?.notesPerMin, b.analytics?.notesPerMin, (v) => v.toFixed(0), true),
    row('Fastest burst (notes/s)', a.analytics?.peakNps, b.analytics?.peakNps, (v) => v.toFixed(1), true),
    row('Exercise accuracy', a.exerciseAccuracy, b.exerciseAccuracy, pct, true),
    row('Pitch error (¢)', a.avgAbsCents, b.avgAbsCents, (v) => v.toFixed(1), false),
    row('Timing σ (ms)', a.timingStdMs, b.timingStdMs, (v) => v.toFixed(0), false),
    row('In selected scale', a.scaleCompatibility, b.scaleCompatibility, pct, true),
    row('Fretboard coverage (est.)', a.coverage, b.coverage, pct, true),
  ];
}

// ------------------------------------------------------------------ export

const CSV_COLS: [string, (r: PracticeRecord) => unknown][] = [
  ['started', (r) => new Date(r.startedAt).toISOString()],
  ['duration_s', (r) => r.durationSec.toFixed(1)],
  ['exercise', (r) => r.exercise],
  ['key', (r) => r.key],
  ['scale', (r) => r.scale],
  ['notes', (r) => r.notesDetected],
  ['notes_per_min', (r) => r.analytics?.notesPerMin.toFixed(1)],
  ['peak_notes_per_s', (r) => r.analytics?.peakNps.toFixed(1)],
  ['median_ioi_ms', (r) => r.analytics?.medianIoiMs?.toFixed(0)],
  ['pitch_error_cents', (r) => r.avgAbsCents?.toFixed(2)],
  ['exercise_accuracy', (r) => r.exerciseAccuracy?.toFixed(3)],
  ['in_scale', (r) => r.scaleCompatibility?.toFixed(3)],
  ['timing_sd_ms', (r) => r.timingStdMs?.toFixed(1)],
  ['coverage_estimated', (r) => r.coverage.toFixed(3)],
  ['positions_estimated_share', (r) => r.analytics?.estimatedShare.toFixed(3)],
  ['bends', (r) => r.analytics?.bends],
  ['vibrato_notes', (r) => r.analytics?.vibratoNotes],
  ['top_notes', (r) => r.topNotes.map(([n, c]) => `${n}:${c}`).join(' ')],
];

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(rs: PracticeRecord[]): string {
  return [CSV_COLS.map((c) => c[0]).join(','), ...rs.map((r) => CSV_COLS.map(([, f]) => csvCell(f(r))).join(','))].join('\n') + '\n';
}

export const EXPORT_FORMAT = 'fretboard-live-sessions';

export function toJson(rs: PracticeRecord[]): string {
  return JSON.stringify({ format: EXPORT_FORMAT, version: 1, exportedAt: new Date().toISOString(), sessions: rs }, null, 1);
}

/** Parse a JSON export; returns the sessions (ids stripped) or an error message. */
export function parseJsonExport(text: string): PracticeRecord[] | string {
  try {
    const d = JSON.parse(text);
    if (d?.format !== EXPORT_FORMAT || !Array.isArray(d.sessions)) return 'This is not a Fretboard Live session export.';
    const ok = d.sessions.filter((r: PracticeRecord) => typeof r?.startedAt === 'number' && typeof r?.durationSec === 'number' && typeof r?.notesDetected === 'number');
    return ok.map((r: PracticeRecord) => {
      const { id: _id, ...rest } = r;
      return { ...rest, heat: rest.heat ?? {}, topNotes: rest.topNotes ?? [], topDegrees: rest.topDegrees ?? [], coverage: rest.coverage ?? 0 };
    });
  } catch {
    return 'The file is not valid JSON.';
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Printable report (open in a window and print / save as PDF). */
export function toReportHtml(rs: PracticeRecord[], rangeLabel: string, now = Date.now()): string {
  const mins = rs.reduce((a, r) => a + r.durationSec, 0) / 60;
  const notes = rs.reduce((a, r) => a + r.notesDetected, 0);
  const weeks = weeklyTotals(rs, 8, now);
  const recs = personalRecords(rs);
  const degs = aggregateDegrees(rs).slice(0, 7);
  const rows = [...rs].reverse().map((r) => `<tr><td>${esc(new Date(r.startedAt).toLocaleString())}</td><td>${esc(r.exercise)}</td><td>${esc(`${r.key} ${r.scale}`)}</td><td>${(r.durationSec / 60).toFixed(1)}</td><td>${r.notesDetected}</td><td>${r.exerciseAccuracy != null ? Math.round(r.exerciseAccuracy * 100) + '%' : '—'}</td><td>${r.avgAbsCents != null ? '±' + r.avgAbsCents.toFixed(1) + '¢' : '—'}</td><td>${r.timingStdMs != null ? r.timingStdMs.toFixed(0) + ' ms' : '—'}</td></tr>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Practice report</title><style>
body{font:13px system-ui,sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:20px 0 6px}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left}.m{color:#666;font-size:11px}
</style></head><body>
<h1>Practice report</h1><div class="m">${esc(rangeLabel)} · generated ${esc(new Date(now).toLocaleString())} · stored on this device only</div>
<h2>Summary</h2><p>${rs.length} sessions · ${mins.toFixed(0)} min · ${notes} notes · ${streakDays(rs, now)}-day streak</p>
<h2>Weekly practice (minutes)</h2><table><tr>${weeks.map((w) => `<th>${esc(new Date(w.week).toLocaleDateString())}</th>`).join('')}</tr><tr>${weeks.map((w) => `<td>${w.minutes.toFixed(0)}</td>`).join('')}</tr></table>
<h2>Personal records</h2><table>${recs.map((r) => `<tr><td>${esc(r.label)}${r.measured ? '' : ' (estimated)'}</td><td>${esc(r.value)}</td><td>${esc(new Date(r.at).toLocaleDateString())}</td></tr>`).join('')}</table>
<h2>Most played scale degrees</h2><p>${degs.map(([d, c]) => `${esc(d)} (${c})`).join(' · ') || '—'}</p>
<h2>Sessions</h2><table><tr><th>Date</th><th>Exercise</th><th>Key</th><th>Min</th><th>Notes</th><th>Accuracy</th><th>Pitch</th><th>Timing σ</th></tr>${rows}</table>
<p class="m">Measured from audio: notes, duration, pitch error, timing, speed, degrees. Estimated: string/fret positions, coverage and string usage (unless a per-string MIDI guitar was used); bend and vibrato detection are heuristics.</p>
</body></html>`;
}
