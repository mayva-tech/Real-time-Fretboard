import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { clearSessions, deleteSession, listSessions, type PracticeRecord } from '../practice/PracticeDb';
import { Badge, Button, Panel, Stat } from '../components/ui';
import { EXERCISES } from '../practice/Exercises';

function LineChart({ values, label, color, fmt }: { values: (number | null)[]; label: string; color: string; fmt: (v: number) => string }) {
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null);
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
      {pts.map((p) => <circle key={p[0]} cx={x(p[0])} cy={y(p[1])} r={3} fill={color} />)}
      <text x={W - P} y={y(pts[pts.length - 1][1]) - 6} textAnchor="end" fill={color} fontSize={11}>{fmt(pts[pts.length - 1][1])}</text>
    </svg>
  );
}

export function HistoryPage() {
  const [rows, setRows] = useState<PracticeRecord[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => listSessions().then(setRows).catch((e) => setErr(String(e)));
  useEffect(() => {
    void load();
  }, []);
  if (err) return <Panel title="Performance history"><p className="text-sm text-rose-300">IndexedDB unavailable: {err}</p></Panel>;
  if (!rows) return <Panel title="Performance history"><p className="text-sm text-zinc-500">Loading…</p></Panel>;
  const totalMin = rows.reduce((a, r) => a + r.durationSec, 0) / 60;
  const totalNotes = rows.reduce((a, r) => a + r.notesDetected, 0);
  return (
    <div className="grid gap-4">
      <Panel title="Performance history" testId="history" right={rows.length > 0 && <Button variant="ghost" onClick={() => void clearSessions().then(load)}><Trash2 size={14} /> Clear all</Button>}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Sessions" value={rows.length} />
          <Stat label="Practice time" value={`${totalMin.toFixed(0)} min`} />
          <Stat label="Notes played" value={totalNotes} />
          <Stat label="Stored" value="this device only" mono={false} />
        </div>
      </Panel>
      {rows.length === 0 ? (
        <Panel><p className="text-sm text-zinc-500">No sessions yet. Finish a session on the Practice page to see your progress here.</p></Panel>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <Panel><LineChart label="Exercise accuracy" color="#2bf08a" values={rows.map((r) => (r.exerciseAccuracy !== null ? r.exerciseAccuracy * 100 : null))} fmt={(v) => `${v.toFixed(0)}%`} /></Panel>
            <Panel><LineChart label="Pitch error (lower is better)" color="#38bdf8" values={rows.map((r) => r.avgAbsCents)} fmt={(v) => `±${v.toFixed(1)}¢`} /></Panel>
            <Panel><LineChart label="Fretboard coverage" color="#a86bff" values={rows.map((r) => r.coverage * 100)} fmt={(v) => `${v.toFixed(0)}%`} /></Panel>
          </div>
          <Panel title="Sessions">
            <div className="scrollbar-thin overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-zinc-500">
                  <tr><th className="py-1">Date</th><th>Exercise</th><th>Key</th><th>Duration</th><th>Notes</th><th>Accuracy</th><th>Pitch</th><th>In scale</th><th>Timing σ</th><th /></tr>
                </thead>
                <tbody>
                  {[...rows].reverse().map((r) => (
                    <tr key={r.id} className="border-t border-white/5 text-zinc-300">
                      <td className="py-1.5">{new Date(r.startedAt).toLocaleString()}</td>
                      <td>{EXERCISES.find((e) => e.id === r.exercise)?.label ?? r.exercise}</td>
                      <td>{r.key} {r.scale}</td>
                      <td>{Math.round(r.durationSec)} s</td>
                      <td>{r.notesDetected}</td>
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
        </>
      )}
    </div>
  );
}
