import { useEffect, useRef, useState } from 'react';
import { Download, FileJson, Printer, Trash2, Upload } from 'lucide-react';
import { clearSessions, deleteSession, importSessions, listSessions, type PracticeRecord } from '../practice/PracticeDb';
import { Badge, Button, Panel, Segmented, Select, Stat } from '../components/ui';
import { EXERCISES } from '../practice/Exercises';
import {
  POSITION_BANDS, aggregateBands, aggregateDegrees, aggregateHeat, aggregateStrings, compareSessions, filterRange, parseJsonExport,
  personalRecords, streakDays, toCsv, toJson, toReportHtml, weeklyTotals,
} from '../practice/Analytics';
import { download, printHtml } from '../utils/download';
import { useSettings } from '../store/AppStore';
import { midiToName } from '../utils/FrequencyUtils';

/** "Estimated" tag: the value depends on string/fret estimates, not on measured audio alone. */
const Est = () => <span title="Estimated: depends on the string/fret estimate (exact only with a per-string MIDI guitar)" className="ml-1 rounded bg-amber-400/15 px-1 text-[10px] font-medium uppercase text-amber-200">est.</span>;

function LineChart({ values, label, color, fmt, dates }: { values: (number | null)[]; label: string; color: string; fmt: (v: number) => string; dates: number[] }) {
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null && Number.isFinite(p[1]));
  const W = 520, H = 140, P = 24;
  if (pts.length < 2) return <div className="flex h-[140px] items-center justify-center text-xs text-zinc-500">{label}: needs 2+ sessions</div>;
  const max = Math.max(...pts.map((p) => p[1]));
  const min = Math.min(0, ...pts.map((p) => p[1]));
  const x = (i: number) => P + (i / Math.max(1, values.length - 1)) * (W - 2 * P);
  const y = (v: number) => H - P - ((v - min) / Math.max(1e-9, max - min)) * (H - 2 * P);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0])},${y(p[1])}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={label}>
      <text x={P} y={14} fill="#a1a1aa" fontSize={11}>{label}</text>
      <line x1={P} x2={W - P} y1={H - P} y2={H - P} stroke="rgba(255,255,255,0.1)" />
      <path d={d} fill="none" stroke={color} strokeWidth={2} />
      {pts.map((p) => (
        <g key={p[0]}>
          <circle cx={x(p[0])} cy={y(p[1])} r={4} fill={color} />
          <circle cx={x(p[0])} cy={y(p[1])} r={10} fill="transparent"><title>{`${new Date(dates[p[0]]).toLocaleString()}: ${fmt(p[1])}`}</title></circle>
        </g>
      ))}
      <text x={W - P} y={y(pts[pts.length - 1][1]) - 8} textAnchor="end" fill="#e4e4e7" fontSize={11}>{fmt(pts[pts.length - 1][1])}</text>
    </svg>
  );
}

/** Horizontal bars, one hue; values labelled in text ink. */
function Bars({ items, testId }: { items: { label: string; value: number }[]; testId?: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  const total = items.reduce((a, i) => a + i.value, 0) || 1;
  return (
    <div className="grid gap-1" data-testid={testId}>
      {items.map((i) => (
        <div key={i.label} className="grid grid-cols-[56px_1fr_64px] items-center gap-2 text-xs" title={`${i.label}: ${i.value} notes (${Math.round((100 * i.value) / total)}%)`}>
          <span className="truncate text-zinc-400">{i.label}</span>
          <div className="h-3 rounded-r bg-white/5"><div className="h-3 rounded-r bg-sky-400" style={{ width: `${(100 * i.value) / max}%` }} /></div>
          <span className="text-right font-mono text-zinc-300">{i.value}</span>
        </div>
      ))}
    </div>
  );
}

function WeeklyChart({ weeks }: { weeks: ReturnType<typeof weeklyTotals> }) {
  const W = 520, H = 150, P = 24, max = Math.max(1, ...weeks.map((w) => w.minutes));
  const bw = (W - 2 * P) / weeks.length;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Minutes practised per week" data-testid="weekly-chart">
      <text x={P} y={14} fill="#a1a1aa" fontSize={11}>Minutes per week</text>
      <line x1={P} x2={W - P} y1={H - P} y2={H - P} stroke="rgba(255,255,255,0.15)" />
      {weeks.map((w, i) => {
        const h = ((H - 2 * P - 10) * w.minutes) / max;
        return (
          <g key={w.week}>
            <rect x={P + i * bw + 3} y={H - P - h} width={bw - 6} height={Math.max(0, h)} rx={4} className="fill-emerald-400">
              <title>{`Week of ${new Date(w.week).toLocaleDateString()}: ${w.minutes.toFixed(0)} min, ${w.sessions} sessions, ${w.notes} notes`}</title>
            </rect>
            <rect x={P + i * bw} y={P} width={bw} height={H - 2 * P} fill="transparent"><title>{`Week of ${new Date(w.week).toLocaleDateString()}: ${w.minutes.toFixed(0)} min, ${w.sessions} sessions`}</title></rect>
            {w.minutes > 0 && <text x={P + i * bw + bw / 2} y={H - P - h - 4} textAnchor="middle" fill="#e4e4e7" fontSize={10}>{w.minutes.toFixed(0)}</text>}
            <text x={P + i * bw + bw / 2} y={H - 8} textAnchor="middle" fill="#71717a" fontSize={9}>{new Date(w.week).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</text>
          </g>
        );
      })}
    </svg>
  );
}

/** Strings × frets heatmap, one hue light→bright by count (sequential). */
function HeatGrid({ heat, tuning, frets }: { heat: Record<string, number>; tuning: number[]; frets: number }) {
  const max = Math.max(1, ...Object.values(heat));
  const cw = 26, ch = 18, L = 34, T = 16;
  const strings = tuning.length;
  return (
    <div className="scrollbar-thin overflow-x-auto">
      <svg width={L + (frets + 1) * cw + 4} height={T + strings * ch + 4} role="img" aria-label="Fretboard heatmap of notes played" data-testid="analytics-heat">
        {Array.from({ length: frets + 1 }, (_, f) => <text key={f} x={L + f * cw + cw / 2} y={11} textAnchor="middle" fill="#71717a" fontSize={9}>{f}</text>)}
        {tuning.map((open, s) => {
          const row = strings - 1 - s; // highest string on top, like tab
          return (
            <g key={s}>
              <text x={L - 6} y={T + row * ch + ch / 2 + 3} textAnchor="end" fill="#a1a1aa" fontSize={10}>{midiToName(open)}</text>
              {Array.from({ length: frets + 1 }, (_, f) => {
                const v = heat[`${s}:${f}`] ?? 0;
                return (
                  <rect key={f} x={L + f * cw + 1} y={T + row * ch + 1} width={cw - 2} height={ch - 2} rx={3}
                    fill={v ? `rgba(52,211,153,${0.15 + 0.85 * Math.sqrt(v / max)})` : 'rgba(255,255,255,0.04)'}>
                    <title>{`${midiToName(open + f)} · string ${strings - s}, fret ${f}: ${v} notes`}</title>
                  </rect>
                );
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

const RANGES = [{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: 'all', label: 'All' }];

export function HistoryPage() {
  const [all, setAll] = useState<PracticeRecord[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [range, setRange] = useState('30');
  const [cmp, setCmp] = useState<{ a: string; b: string }>({ a: '', b: '' });
  const [msg, setMsg] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const tuning = useSettings((s) => s.tuning);
  const fretCount = useSettings((s) => s.fretCount);
  const load = () => listSessions().then(setAll).catch((e) => setErr(String(e)));
  useEffect(() => { void load(); }, []);
  if (err) return <Panel title="Progress & analytics"><p className="text-sm text-rose-300">IndexedDB unavailable: {err}</p></Panel>;
  if (!all) return <Panel title="Progress & analytics"><p className="text-sm text-zinc-500">Loading…</p></Panel>;

  const rows = filterRange(all, range === 'all' ? null : Number(range));
  const rangeLabel = RANGES.find((r) => r.value === range)!.label;
  const totalMin = rows.reduce((a, r) => a + r.durationSec, 0) / 60;
  const totalNotes = rows.reduce((a, r) => a + r.notesDetected, 0);
  const weeks = weeklyTotals(all, 8);
  const records = personalRecords(rows);
  const degrees = aggregateDegrees(rows);
  const strings = aggregateStrings(rows, tuning.length);
  const bands = aggregateBands(rows);
  const heat = aggregateHeat(rows);
  const withAnalytics = rows.filter((r) => r.analytics).length;
  const dates = rows.map((r) => r.startedAt);
  const sorted = [...rows].reverse();
  const A = rows.find((r) => String(r.id) === cmp.a) ?? sorted[1];
  const B = rows.find((r) => String(r.id) === cmp.b) ?? sorted[0];
  const sessionLabel = (r: PracticeRecord) => `${new Date(r.startedAt).toLocaleString()} · ${EXERCISES.find((e) => e.id === r.exercise)?.label ?? r.exercise}`;

  const stamp = () => new Date().toISOString().slice(0, 10);
  const onImport = async (f: File) => {
    const parsed = parseJsonExport(await f.text());
    if (typeof parsed === 'string') { setMsg(parsed); return; }
    const n = await importSessions(parsed);
    setMsg(`Imported ${n} session${n === 1 ? '' : 's'} (${parsed.length - n} already here).`);
    void load();
  };

  return (
    <div className="grid gap-4">
      <Panel title="Progress & analytics" testId="history" right={
        <div className="flex flex-wrap items-center gap-2">
          <Segmented size="sm" value={range} onChange={setRange} options={RANGES} testId="analytics-range" />
        </div>
      }>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Sessions" value={rows.length} testId="analytics-sessions" />
          <Stat label="Practice time" value={`${totalMin.toFixed(0)} min`} />
          <Stat label="Notes played" value={totalNotes} />
          <Stat label="Streak" value={`${streakDays(all)} day${streakDays(all) === 1 ? '' : 's'}`} mono={false} />
          <Stat label="This week" value={`${weeks[weeks.length - 1].minutes.toFixed(0)} min`} sub={`last week ${weeks[weeks.length - 2].minutes.toFixed(0)} min`} />
          <Stat label="Stored" value="this device only" mono={false} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <Button testId="export-csv" className="!py-1 text-xs" disabled={!rows.length} onClick={() => download(`practice-${stamp()}.csv`, toCsv(rows), 'text/csv')}><Download size={13} /> CSV</Button>
          <Button testId="export-json" className="!py-1 text-xs" disabled={!all.length} onClick={() => download(`practice-backup-${stamp()}.json`, toJson(all), 'application/json')}><FileJson size={13} /> Backup (JSON)</Button>
          <Button testId="export-report" className="!py-1 text-xs" disabled={!rows.length} onClick={() => printHtml(toReportHtml(rows, rangeLabel))}><Printer size={13} /> Printable report</Button>
          <Button className="!py-1 text-xs" onClick={() => file.current?.click()}><Upload size={13} /> Import backup</Button>
          <input ref={file} type="file" accept="application/json,.json" className="hidden" data-testid="import-json" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImport(f); e.target.value = ''; }} />
          <span className="ml-auto" />
          {all.length > 0 && (confirmClear ? (
            <>
              <span className="text-rose-300">Delete all {all.length} sessions from this device?</span>
              <Button variant="danger" className="!py-1 text-xs" onClick={() => void clearSessions().then(() => { setConfirmClear(false); return load(); })}>Delete all</Button>
              <Button variant="ghost" className="!py-1 text-xs" onClick={() => setConfirmClear(false)}>Cancel</Button>
            </>
          ) : <Button variant="ghost" className="!py-1 text-xs" onClick={() => setConfirmClear(true)}><Trash2 size={13} /> Clear all</Button>)}
        </div>
        {msg && <p className="mt-2 text-xs text-zinc-300" data-testid="analytics-msg">{msg}</p>}
      </Panel>

      {rows.length === 0 ? (
        <Panel><p className="text-sm text-zinc-500">No sessions in this range. Finish a session on the Practice page to see your progress here.</p></Panel>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel><WeeklyChart weeks={weeks} /></Panel>
            <Panel title="Personal records" testId="analytics-records">
              <ul className="grid gap-1 text-xs">
                {records.map((r) => (
                  <li key={r.label} className="flex items-center gap-2 border-b border-white/5 pb-1">
                    <span className="text-zinc-400">{r.label}{!r.measured && <Est />}</span>
                    <span className="ml-auto font-mono text-zinc-100">{r.value}</span>
                    <span className="w-24 text-right text-zinc-500">{new Date(r.at).toLocaleDateString()}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Panel><LineChart label="Exercise accuracy" color="#2bf08a" dates={dates} values={rows.map((r) => (r.exerciseAccuracy !== null ? r.exerciseAccuracy * 100 : null))} fmt={(v) => `${v.toFixed(0)}%`} /></Panel>
            <Panel><LineChart label="Pitch error (lower is better)" color="#38bdf8" dates={dates} values={rows.map((r) => r.avgAbsCents)} fmt={(v) => `±${v.toFixed(1)}¢`} /></Panel>
            <Panel><LineChart label="Timing spread σ (lower is better)" color="#f472b6" dates={dates} values={rows.map((r) => r.timingStdMs)} fmt={(v) => `${v.toFixed(0)} ms`} /></Panel>
            <Panel><LineChart label="Notes per minute" color="#fbbf24" dates={dates} values={rows.map((r) => r.analytics?.notesPerMin ?? null)} fmt={(v) => v.toFixed(0)} /></Panel>
            <Panel><LineChart label="Fastest burst (notes/s)" color="#fb923c" dates={dates} values={rows.map((r) => r.analytics?.peakNps ?? null)} fmt={(v) => v.toFixed(1)} /></Panel>
            <Panel><LineChart label="Fretboard coverage (estimated)" color="#a86bff" dates={dates} values={rows.map((r) => r.coverage * 100)} fmt={(v) => `${v.toFixed(0)}%`} /></Panel>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Panel title="Scale degrees played" testId="analytics-degrees">
              <Bars items={degrees.slice(0, 12).map(([label, value]) => ({ label, value }))} />
            </Panel>
            <Panel title={<>String usage<Est /></>} testId="analytics-strings">
              {withAnalytics ? <Bars items={strings.map((v, i) => ({ label: `${tuning.length - i} (${midiToName(tuning[i])})`, value: v })).reverse()} /> : <p className="text-xs text-zinc-500">Recorded for sessions from this version on.</p>}
            </Panel>
            <Panel title={<>Neck positions<Est /></>} testId="analytics-bands">
              {withAnalytics ? <Bars items={POSITION_BANDS.map((b) => ({ label: b === 'open' ? 'open' : `fr ${b}`, value: bands[b] }))} /> : <p className="text-xs text-zinc-500">Recorded for sessions from this version on.</p>}
              {withAnalytics > 0 && (
                <p className="mt-2 text-[11px] text-zinc-500">
                  Techniques (heuristic): {rows.reduce((a, r) => a + (r.analytics?.bends ?? 0), 0)} bends, {rows.reduce((a, r) => a + (r.analytics?.vibratoNotes ?? 0), 0)} notes with vibrato.
                </p>
              )}
            </Panel>
          </div>
          <Panel title={<>Fretboard heatmap<Est /></>}>
            <HeatGrid heat={heat} tuning={tuning} frets={Math.min(fretCount, 24)} />
          </Panel>
          {rows.length >= 2 && A && B && (
            <Panel title="Compare two sessions" testId="analytics-compare">
              <div className="mb-2 flex flex-wrap gap-2">
                <Select ariaLabel="First session" className="!w-auto !py-1 !text-xs" value={String(A.id)} onChange={(v) => setCmp((c) => ({ ...c, a: v }))} options={sorted.map((r) => ({ value: String(r.id), label: sessionLabel(r) }))} />
                <span className="self-center text-xs text-zinc-500">vs</span>
                <Select ariaLabel="Second session" className="!w-auto !py-1 !text-xs" value={String(B.id)} onChange={(v) => setCmp((c) => ({ ...c, b: v }))} options={sorted.map((r) => ({ value: String(r.id), label: sessionLabel(r) }))} />
              </div>
              <table className="w-full text-left text-xs">
                <thead className="text-zinc-500"><tr><th className="py-1">Measure</th><th>First</th><th>Second</th><th>Change</th></tr></thead>
                <tbody>
                  {compareSessions(A, B).map((c) => (
                    <tr key={c.label} className="border-t border-white/5 text-zinc-300">
                      <td className="py-1">{c.label}</td><td className="font-mono">{c.a}</td><td className="font-mono">{c.b}</td>
                      <td className="font-mono">{c.delta}{c.better !== null && <span className={`ml-1 ${c.better ? 'text-emerald-300' : 'text-rose-300'}`}>{c.better ? '▲ better' : '▼ worse'}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          )}
          <Panel title="Sessions">
            <div className="scrollbar-thin overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-zinc-500">
                  <tr><th className="py-1">Date</th><th>Exercise</th><th>Key</th><th>Duration</th><th>Notes</th><th>Notes/min</th><th>Accuracy</th><th>Pitch</th><th>In scale</th><th>Timing σ</th><th /></tr>
                </thead>
                <tbody>
                  {sorted.map((r) => (
                    <tr key={r.id} className="border-t border-white/5 text-zinc-300">
                      <td className="py-1.5">{new Date(r.startedAt).toLocaleString()}</td>
                      <td>{EXERCISES.find((e) => e.id === r.exercise)?.label ?? r.exercise}</td>
                      <td>{r.key} {r.scale}</td>
                      <td>{Math.round(r.durationSec)} s</td>
                      <td>{r.notesDetected}</td>
                      <td>{r.analytics ? r.analytics.notesPerMin.toFixed(0) : '—'}</td>
                      <td>{r.exerciseAccuracy !== null ? <Badge tone="green">{Math.round(r.exerciseAccuracy * 100)}%</Badge> : '—'}</td>
                      <td>{r.avgAbsCents !== null ? `±${r.avgAbsCents.toFixed(1)}¢` : '—'}</td>
                      <td>{r.scaleCompatibility !== null ? `${Math.round(r.scaleCompatibility * 100)}%` : '—'}</td>
                      <td>{r.timingStdMs !== null ? `${r.timingStdMs.toFixed(0)} ms` : '—'}</td>
                      <td><button aria-label="Delete session" className="text-zinc-500 hover:text-rose-300" onClick={() => void deleteSession(r.id!).then(load)}><Trash2 size={13} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <p className="text-[11px] text-zinc-500">
            Measured from audio: notes, duration, pitch error, timing, speed and scale degrees. Marked <span className="text-amber-200">est.</span>: string and fret positions, coverage and the heatmap come from the position estimate unless a per-string MIDI guitar was used. Bend and vibrato counts are heuristic.
            Everything is stored in this browser (IndexedDB) and leaves it only when you export.
          </p>
        </>
      )}
    </div>
  );
}
