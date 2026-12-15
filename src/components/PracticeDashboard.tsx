import { Play, Square, SkipForward, Volume2 } from 'lucide-react';
import { useState } from 'react';
import { usePracticeSession } from '../hooks/usePracticeSession';
import { EXERCISES } from '../practice/Exercises';
import { FretboardView } from './FretboardView';
import { AudioControls } from './AudioControls';
import { Badge, Button, Panel, Select, Stat, Toggle } from './ui';
import { useLive } from '../store/AppStore';
import { onFretboardClick } from '../pages/LivePage';

export function PracticeDashboard() {
  const p = usePracticeSession();
  const [hints, setHints] = useState(true);
  const [showHeat, setShowHeat] = useState(false);
  const listening = useLive((l) => l.listening);
  const ex = EXERCISES.find((e) => e.id === p.exercise)!;
  const st = p.stats;
  const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`);

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <aside className="grid content-start gap-4">
        <Panel title="Exercise" testId="practice-setup">
          <div className="grid gap-3">
            <Select ariaLabel="Exercise" value={p.exercise} onChange={(v) => !p.running && p.setExercise(v)} options={EXERCISES.map((e) => ({ value: e.id, label: e.label }))} />
            <p className="text-xs text-zinc-400">{ex.description}</p>
            {p.exercise === 'picking' && (
              <label className="flex items-center gap-2 text-xs text-zinc-400">Tempo <input type="number" className="w-16 rounded bg-ink-900 px-1" value={p.bpm} onChange={(e) => p.setBpm(+e.target.value || 80)} /> BPM</label>
            )}
            <Toggle checked={hints} onChange={setHints} label="Show target hints on neck" />
            <Toggle checked={showHeat} onChange={setShowHeat} label="Show fretboard heatmap" />
            {!p.running ? (
              <Button variant="primary" onClick={p.begin} disabled={!listening} testId="practice-start"><Play size={14} /> Start session</Button>
            ) : (
              <Button variant="danger" onClick={() => void p.end()} testId="practice-stop"><Square size={14} /> Finish & save</Button>
            )}
            {!listening && <p className="text-[11px] text-amber-300">Start listening (or Simulation) below first.</p>}
            {p.saved !== null && <p className="text-[11px] text-emerald-300">Session saved to this device (IndexedDB).</p>}
          </div>
        </Panel>
        <AudioControls />
      </aside>
      <div className="grid min-w-0 content-start gap-4">
        <Panel title="Prompt" testId="practice-prompt">
          {p.running && p.prompt ? (
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <div className="text-3xl font-black text-zinc-50">{p.prompt.text}</div>
                {p.prompt.sub && <div className="text-sm text-zinc-400">{p.prompt.sub}</div>}
              </div>
              {p.exercise === 'picking' && (
                <div className="flex gap-1.5">{[0, 1, 2, 3].map((b) => <span key={b} className={`h-4 w-4 rounded-full ${p.beat === b ? (b === 0 ? 'bg-rose-400' : 'bg-emerald-400') : 'bg-ink-600'}`} />)}</div>
              )}
              <div className="ml-auto flex gap-2">
                {p.prompt.play && <Button onClick={p.replay}><Volume2 size={14} /> Replay</Button>}
                {p.prompt.accept.length > 0 && <Button onClick={p.skip}><SkipForward size={14} /> Skip</Button>}
              </div>
              {p.feedback && (
                <div className={`w-full rounded-lg px-3 py-2 text-sm font-semibold ${p.feedback.ok ? 'bg-emerald-500/15 text-emerald-200' : 'bg-rose-500/15 text-rose-200'}`}>{p.feedback.text}</div>
              )}
            </div>
          ) : (
            <p className="text-sm text-zinc-500">{p.running ? 'Play freely — statistics update as you play.' : 'Choose an exercise and press Start session.'}</p>
          )}
        </Panel>
        <FretboardView onPositionClick={onFretboardClick} targets={hints && p.running ? p.prompt?.hint : undefined} showHeat={showHeat} heatOverride={p.heat} />
        <Panel title="Session statistics" testId="practice-stats" right={st && <Badge>{Math.floor(st.durationSec / 60)}:{String(Math.floor(st.durationSec % 60)).padStart(2, '0')}</Badge>}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Notes detected" value={st?.notes ?? 0} />
            <Stat label="Pitch accuracy" value={st?.avgAbsCents != null ? `±${st.avgAbsCents.toFixed(1)}¢` : '—'} sub="mean |cents| off" />
            <Stat label="Exercise accuracy" value={pct(st?.accuracy)} />
            <Stat label="Scale compatibility" value={pct(st?.scaleCompat)} sub="in selected scale" />
            <Stat label="Timing consistency" value={st?.timingStdMs != null ? `σ ${st.timingStdMs.toFixed(0)} ms` : '—'} />
            <Stat label="Fretboard coverage" value={pct(st?.coverage)} />
            <Stat label="Frequent notes" value={st?.topNotes.map(([n]) => n).join(' ') || '—'} mono={false} />
            <Stat label="Top degrees" value={st?.topDegrees.map(([d]) => d).join(' ') || '—'} />
            {st && Object.entries(st.extra).map(([k, v]) => <Stat key={k} label={k} value={v} />)}
          </div>
        </Panel>
      </div>
    </div>
  );
}
