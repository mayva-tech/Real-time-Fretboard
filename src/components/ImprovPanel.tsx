import { useMemo } from 'react';
import { Pause, Play, Plus, SkipForward, X } from 'lucide-react';
import { setSettings, useLive, useSettings } from '../store/AppStore';
import { improvStore, startProgression, stopProgression, useImprov } from '../store/improvStore';
import { CHORD_BY_ID, CHORD_TYPES } from '../theory/ChordEngine';
import { adviseNote } from '../theory/ImprovisationEngine';
import { KEY_NAMES, mod12 } from '../theory/NoteUtils';
import { scaleCtxFor } from '../guitar/FretboardModel';
import { spell } from '../theory/ScaleEngine';
import { Badge, Button, Panel, Toggle } from './ui';
import { controller } from '../store/LiveController';

export function useImprovTargets(): { targets: number[]; chord: { rootPc: number; typeId: string } | null } {
  const enabled = useSettings((s) => s.improvEnabled);
  const prog = useSettings((s) => s.progression);
  const idx = useImprov((s) => s.index);
  const active = useLive((l) => l.activeNotes);
  const s = useSettings((x) => x);
  return useMemo(() => {
    if (!enabled || !prog.length) return { targets: [], chord: null };
    const chord = prog[idx % prog.length];
    const note = active[active.length - 1];
    if (!note) return { targets: [], chord };
    const adv = adviseNote(mod12(note.midi), scaleCtxFor(s), chord.rootPc, CHORD_BY_ID[chord.typeId]);
    return { targets: adv.resolutionPcs, chord };
  }, [enabled, prog, idx, active, s]);
}

export function ImprovPanel() {
  const s = useSettings((x) => x);
  const idx = useImprov((x) => x.index);
  const running = useImprov((x) => x.running);
  const active = useLive((l) => l.activeNotes);
  const ctx = useMemo(() => scaleCtxFor(s), [s.keyPc, s.scaleId, s.customScale]); // eslint-disable-line react-hooks/exhaustive-deps
  const chord = s.progression[idx % Math.max(1, s.progression.length)];
  const note = active[active.length - 1];
  const adv = note && chord ? adviseNote(mod12(note.midi), ctx, chord.rootPc, CHORD_BY_ID[chord.typeId]) : null;
  const hand = controller.estimator.hand;

  return (
    <Panel title="Improvisation assistant" testId="improv-panel" right={<Toggle checked={s.improvEnabled} onChange={(v) => setSettings({ improvEnabled: v })} label="" testId="toggle-improv" />}>
      {!s.improvEnabled ? (
        <p className="text-xs text-zinc-500">Turn on to see chord tones, tensions and resolution targets for each note you play over a progression.</p>
      ) : (
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {s.progression.map((c, i) => (
              <span key={i} className={`group inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm font-semibold ring-1 ${i === idx % s.progression.length ? 'bg-sky-500/25 text-sky-100 ring-sky-400/60' : 'bg-ink-900 text-zinc-300 ring-white/10'}`}>
                <button onClick={() => improvStore.set({ index: i })}>{spell(ctx, c.rootPc)}{CHORD_BY_ID[c.typeId]?.suffix}</button>
                <button aria-label="Remove chord" className="hidden text-zinc-500 group-hover:inline" onClick={() => setSettings({ progression: s.progression.filter((_, j) => j !== i) })}><X size={12} /></button>
              </span>
            ))}
            <AddChord onAdd={(rootPc, typeId) => setSettings({ progression: [...s.progression, { rootPc, typeId }] })} />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
            {running ? (
              <Button className="!py-1" onClick={stopProgression}><Pause size={12} />Stop</Button>
            ) : (
              <Button className="!py-1" onClick={() => startProgression(s.progressionBpm, s.progressionBeats, s.progression.length)}><Play size={12} />Auto-advance</Button>
            )}
            <Button className="!py-1" onClick={() => improvStore.set((x) => ({ index: (x.index + 1) % Math.max(1, s.progression.length) }))}><SkipForward size={12} />Next chord</Button>
            <label className="flex items-center gap-1">BPM <input type="number" className="w-14 rounded bg-ink-900 px-1" value={s.progressionBpm} onChange={(e) => setSettings({ progressionBpm: +e.target.value || 80 })} /></label>
            <label className="flex items-center gap-1">beats/chord <input type="number" className="w-12 rounded bg-ink-900 px-1" value={s.progressionBeats} onChange={(e) => setSettings({ progressionBeats: +e.target.value || 4 })} /></label>
          </div>
          {chord && (
            <div className="text-xs text-zinc-400">
              Key <b className="text-zinc-200">{KEY_NAMES[s.keyPc]}</b> · current chord <b className="text-sky-300">{spell(ctx, chord.rootPc)}{CHORD_BY_ID[chord.typeId]?.suffix}</b>
              {hand !== null && <> · estimated hand position around fret <b className="text-zinc-200">{Math.round(hand)}</b></>}
            </div>
          )}
          {adv ? (
            <div className="rounded-lg bg-ink-900/70 p-3 ring-1 ring-white/5" data-testid="improv-advice">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-zinc-100">{adv.headline}</span>
                <Badge tone={adv.role === 'chord-tone' ? 'blue' : adv.role === 'tension' ? 'purple' : adv.role === 'avoid' ? 'amber' : 'zinc'}>{adv.role.replace('-', ' ')}</Badge>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-zinc-300">{adv.explanation}</p>
              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-zinc-400">
                <span>Chord tones: <b className="text-sky-300">{adv.chordTones.join(' ')}</b></span>
                <span>Tensions: <b className="text-violet-300">{adv.tensions.join(' ') || '—'}</b></span>
                <span>Resolve to: <b className="text-yellow-300">{adv.resolutionTargets.join(' or ') || '—'}</b> (yellow on neck)</span>
                <span>Degree in key: <b className="text-zinc-200">{adv.degreeInKey}</b></span>
                <span className="col-span-2">Try: {adv.suggestedScales.join(' · ')}</span>
              </div>
            </div>
          ) : (
            <p className="text-xs text-zinc-500">Play a note to get an explanation.</p>
          )}
        </div>
      )}
    </Panel>
  );
}

function AddChord({ onAdd }: { onAdd: (rootPc: number, typeId: string) => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-ink-900 px-1 py-0.5 ring-1 ring-white/10">
      <select aria-label="New chord root" id="add-root" className="bg-transparent text-xs" defaultValue={0}>
        {KEY_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}
      </select>
      <select aria-label="New chord type" id="add-type" className="bg-transparent text-xs" defaultValue="maj">
        {CHORD_TYPES.map((c) => <option key={c.id} value={c.id}>{c.suffix || 'maj'}</option>)}
      </select>
      <button aria-label="Add chord" className="text-zinc-400 hover:text-white" onClick={() => {
        const r = +(document.getElementById('add-root') as HTMLSelectElement).value;
        const t = (document.getElementById('add-type') as HTMLSelectElement).value;
        onAdd(r, t);
      }}><Plus size={14} /></button>
    </span>
  );
}
