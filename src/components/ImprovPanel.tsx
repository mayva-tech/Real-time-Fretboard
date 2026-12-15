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
import { useHarmony, useLastMidi, type HarmonySource } from '../hooks/useHarmony';

export interface ImprovTargets {
  targets: number[];
  /** chord whose tones are shown on the neck (progression or backing track), or null */
  chord: { rootPc: number; typeId: string } | null;
  /** frets around the estimated playing region, for "nearby" suggestions */
  window: [number, number] | null;
}

/** Fretboard suggestions from the theory assistant (§26): chord tones of the current chord and resolution targets of the note being played. */
export function useImprovTargets(): ImprovTargets {
  const enabled = useSettings((s) => s.improvEnabled);
  const nearby = useSettings((s) => s.suggestNearby);
  const keyPc = useSettings((s) => s.keyPc);
  const scaleId = useSettings((s) => s.scaleId);
  const customScale = useSettings((s) => s.customScale);
  const fretCount = useSettings((s) => s.fretCount);
  const harmony = useHarmony();
  const lo = useLive((l) => l.region?.lo);
  const hi = useLive((l) => l.region?.hi);
  const last = useLastMidi();
  return useMemo(() => {
    const assist = enabled || harmony.source === 'backing';
    if (!assist) return { targets: [], chord: null, window: null };
    const chord = { rootPc: harmony.rootPc, typeId: harmony.typeId };
    const window: [number, number] | null = nearby && lo !== undefined && hi !== undefined ? [Math.max(0, lo - 2), Math.min(fretCount, hi + 2)] : null;
    if (last === null) return { targets: [], chord, window };
    const adv = adviseNote(mod12(last), scaleCtxFor({ keyPc, scaleId, customScale }), chord.rootPc, CHORD_BY_ID[chord.typeId]);
    return { targets: adv.resolutionPcs, chord, window };
  }, [enabled, nearby, harmony, last, lo, hi, keyPc, scaleId, customScale, fretCount]);
}

const SOURCE_LABEL: Record<HarmonySource, string> = {
  backing: 'backing track',
  progression: 'progression',
  detected: 'chord you are playing',
  key: 'tonic chord of the key',
};

/** One-line note explanation for a glance while playing (Performance Mode). */
export function NoteInsight() {
  const keyPc = useSettings((s) => s.keyPc);
  const scaleId = useSettings((s) => s.scaleId);
  const customScale = useSettings((s) => s.customScale);
  const harmony = useHarmony();
  const ctx = useMemo(() => scaleCtxFor({ keyPc, scaleId, customScale }), [keyPc, scaleId, customScale]);
  const last = useLastMidi();
  const adv = useMemo(() => (last === null ? null : adviseNote(mod12(last), ctx, harmony.rootPc, CHORD_BY_ID[harmony.typeId])), [last, ctx, harmony]);
  const chordName = `${spell(ctx, harmony.rootPc)}${CHORD_BY_ID[harmony.typeId]?.suffix ?? ''}`;
  return (
    <div className="w-full text-center text-xs" data-testid="note-insight">
      <div className="text-zinc-500">over <b className="text-sky-300" data-testid="insight-chord">{chordName}</b> <span className="text-zinc-600">({SOURCE_LABEL[harmony.source]})</span></div>
      {adv ? (
        <div className="mt-1">
          <span className={`font-semibold ${adv.role === 'chord-tone' ? 'text-sky-300' : adv.role === 'tension' ? 'text-violet-300' : adv.role === 'avoid' ? 'text-amber-300' : 'text-orange-300'}`} data-testid="insight-role">{adv.short}</span>
          {adv.resolutionTargets.length > 0 && <span className="text-zinc-400"> · resolve to <b className="text-yellow-300">{adv.resolutionTargets.join(' or ')}</b></span>}
        </div>
      ) : <div className="mt-1 text-zinc-600">—</div>}
    </div>
  );
}

export function ImprovPanel() {
  const s = useSettings((x) => x);
  const idx = useImprov((x) => x.index);
  const running = useImprov((x) => x.running);
  const harmony = useHarmony();
  // explanations update on every note; they are on with a progression or backing track, otherwise opt-in (render cost, see BENCHMARKS)
  const explain = s.explainNotes || s.improvEnabled || harmony.source === 'backing';
  const lastMidi = useLastMidi();
  const last = explain ? lastMidi : null;
  const ctx = useMemo(() => scaleCtxFor(s), [s.keyPc, s.scaleId, s.customScale]); // eslint-disable-line react-hooks/exhaustive-deps
  const adv = useMemo(() => (last !== null ? adviseNote(mod12(last), ctx, harmony.rootPc, CHORD_BY_ID[harmony.typeId]) : null), [last, ctx, harmony]);
  const hand = controller.hand;
  const chordName = `${spell(ctx, harmony.rootPc)}${CHORD_BY_ID[harmony.typeId]?.suffix ?? ''}`;

  return (
    <Panel title="Improvisation assistant" testId="improv-panel" right={<Toggle checked={s.improvEnabled} onChange={(v) => setSettings({ improvEnabled: v })} label={<span className="text-[11px] text-zinc-400">Progression</span>} testId="toggle-improv" />}>
      <div className="grid gap-3">
        {s.improvEnabled && (
          <>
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
          </>
        )}
        <div className="h-8 overflow-hidden text-xs leading-4 text-zinc-400">
          Key <b className="text-zinc-200">{KEY_NAMES[s.keyPc]}</b> · explaining notes over <b className="text-sky-300" data-testid="improv-chord">{chordName}</b> <span className="text-zinc-500">({SOURCE_LABEL[harmony.source]})</span>
          {hand !== null && <> · estimated hand position around fret <b className="text-zinc-200">{Math.round(hand)}</b></>}
        </div>
        {harmony.source === 'key' && (
          <p className="text-[11px] text-zinc-500">Turn on Progression or load a backing track to get chord-by-chord advice and chord tones on the neck.</p>
        )}
        {!explain ? (
          <Toggle testId="explain-notes" checked={false} onChange={(v) => setSettings({ explainNotes: v })} label={<span className="text-xs">Explain every note I play</span>} />
        ) : (
        /* fixed height: a changing panel height would move (and repaint) everything below it on every note */
        <div className="h-[184px] overflow-y-auto [contain:strict]">
        {adv ? (
          <div className="rounded-lg bg-ink-900/70 p-3 ring-1 ring-white/5" data-testid="improv-advice">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-zinc-100">{adv.headline}</span>
              <Badge tone={adv.role === 'chord-tone' ? 'blue' : adv.role === 'tension' ? 'purple' : adv.role === 'avoid' ? 'amber' : 'zinc'}>{adv.role.replace('-', ' ')}</Badge>
              {adv.tensionLabel && <Badge tone="purple">{adv.tensionLabel}</Badge>}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-zinc-300">{adv.explanation}</p>
            <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-zinc-400">
              <span>Chord tones: <b className="text-sky-300">{adv.chordTones.join(' ')}</b></span>
              <span>Tensions: <b className="text-violet-300">{adv.tensions.join(' ') || '—'}</b></span>
              <span>Resolve to: <b className="text-yellow-300">{adv.resolutionTargets.join(' or ') || '—'}</b> (yellow on neck)</span>
              <span>Degree in key: <b className="text-zinc-200">{adv.degreeInKey}</b></span>
              <span>Passing notes up: <b className="text-zinc-200">{adv.passingNotes.join(' ') || '—'}</b></span>
              <span>Try: {adv.suggestedScales.join(' · ')}</span>
            </div>
          </div>
        ) : (
          <p className="text-xs text-zinc-500">Play a note to get an explanation.</p>
        )}
        </div>
        )}
        <Toggle checked={s.suggestNearby} onChange={(v) => setSettings({ suggestNearby: v })} label={<span className="text-xs">Show chord tones and targets only near where you are playing</span>} />
      </div>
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
