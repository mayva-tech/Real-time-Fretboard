import { useLive } from '../store/AppStore';
import { midiToNoteName } from '../utils/FrequencyUtils';
import { Badge, Panel, Stat } from './ui';

export function TechniquePanel() {
  const t = useLive((l) => l.technique);
  const listening = useLive((l) => l.listening);
  const bend = t?.bend;
  const vib = t?.vibrato;
  const pct = bend ? Math.min(100, (bend.currentCents / 300) * 100) : 0;
  return (
    <Panel title="Technique" right={<Badge tone="amber">estimates from audio</Badge>} testId="technique-panel">
      <div className="grid gap-3">
        <div>
          <div className="mb-1 flex items-center justify-between text-[11px] text-zinc-400">
            <span>String bend</span>
            {bend?.active ? <Badge tone="amber">{bend.step} bend</Badge> : <span className="text-zinc-600">none</span>}
          </div>
          <div className="relative h-3 rounded-full bg-ink-950 ring-1 ring-white/10">
            <div className="h-full rounded-full bg-gradient-to-r from-amber-500 to-rose-500 transition-[width] duration-75" style={{ width: `${pct}%` }} />
            {[50, 100, 200, 300].map((c) => (
              <div key={c} className="absolute top-0 h-full w-px bg-white/40" style={{ left: `${(c / 300) * 100}%` }}>
                <span className="absolute top-3.5 -translate-x-1/2 text-[9px] text-zinc-500">{c === 50 ? '¼' : c === 100 ? '½' : c === 200 ? '1' : '1½'}</span>
              </div>
            ))}
          </div>
          <div className="mt-5 grid grid-cols-3 gap-2">
            <Stat label="From" value={bend && bend.startMidi ? midiToNoteName(bend.startMidi) : '—'} />
            <Stat label="Now" value={bend?.active ? `+${bend.currentCents.toFixed(0)}¢` : '—'} />
            <Stat label="Target" value={bend?.active ? `${midiToNoteName(bend.targetMidi)} (${bend.targetError >= 0 ? '+' : ''}${bend.targetError.toFixed(0)}¢)` : '—'} />
          </div>
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between text-[11px] text-zinc-400">
            <span>Vibrato</span>
            {vib?.detected ? <Badge tone="green">detected</Badge> : <span className="text-zinc-600">—</span>}
          </div>
          <div className="grid grid-cols-4 gap-2">
            <Stat label="Rate" value={vib?.detected ? `${vib.rateHz.toFixed(1)} Hz` : '—'} />
            <Stat label="Depth" value={vib?.detected ? `±${vib.depthCents.toFixed(0)}¢` : '—'} />
            <Stat label="Consistency" value={vib?.detected ? `${Math.round(vib.consistency * 100)}%` : '—'} />
            <Stat label="Avg pitch" value={vib?.detected ? `${vib.averageCents >= 0 ? '+' : ''}${vib.averageCents.toFixed(0)}¢` : '—'} />
          </div>
        </div>
        <div className="text-[11px] text-zinc-400">
          Last articulation:{' '}
          {t?.lastArticulation ? <Badge tone="blue">{t.lastArticulation.kind}{t.lastArticulation.estimated ? ' (estimated)' : ''}</Badge> : <span className="text-zinc-600">—</span>}
          {!listening && <span className="ml-2 text-zinc-600">Start listening to analyse bends, vibrato, slides, hammer-ons and pull-offs.</span>}
        </div>
      </div>
    </Panel>
  );
}
