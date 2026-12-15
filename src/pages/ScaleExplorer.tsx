import { useMemo } from 'react';
import { FretboardView } from '../components/FretboardView';
import { ScaleSelector } from '../components/ScaleSelector';
import { Panel, Badge } from '../components/ui';
import { setSettings, useSettings } from '../store/AppStore';
import { getScale, scaleContext, scaleNoteNames, SCALES } from '../theory/ScaleEngine';
import { CHROMATIC_DEGREES, KEY_NAMES, mod12 } from '../theory/NoteUtils';
import { onFretboardClick } from './LivePage';

export function ScaleExplorer() {
  const s = useSettings((x) => x);
  const scale = getScale(s.scaleId, s.customScale);
  const ctx = useMemo(() => scaleContext(s.keyPc, scale), [s.keyPc, scale]);
  const names = scaleNoteNames(ctx);
  const steps = scale.semitones.map((v, i, a) => ((a[i + 1] ?? 12) - v)).map((d) => (d === 1 ? 'H' : d === 2 ? 'W' : d === 3 ? 'W+H' : `${d}`));
  const containing = SCALES.filter((x) => x.id !== s.scaleId && x.id !== 'chromatic' && scale.semitones.every((v) => x.semitones.includes(v)));

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <aside className="grid content-start gap-4">
        <Panel title="Scale"><ScaleSelector /></Panel>
        <Panel title="Custom scale builder">
          <p className="mb-2 text-[11px] text-zinc-500">Toggle intervals from the root, then choose “Custom…” as the scale.</p>
          <div className="grid grid-cols-6 gap-1">
            {CHROMATIC_DEGREES.map((d, i) => {
              const on = s.customScale.includes(i);
              return (
                <button key={d} disabled={i === 0} onClick={() => setSettings({ customScale: on ? s.customScale.filter((x) => x !== i) : [...s.customScale, i].sort((a, b) => a - b), scaleId: 'custom' })}
                  className={`rounded-md py-1 font-mono text-xs ring-1 ${on ? 'bg-emerald-500/25 text-emerald-200 ring-emerald-400/40' : 'text-zinc-400 ring-white/10 hover:bg-white/5'}`}>{d}</button>
              );
            })}
          </div>
        </Panel>
        <Panel title="About out-of-scale notes">
          <p className="text-xs leading-relaxed text-zinc-400">
            While playing, notes inside the scale light up <b className="text-emerald-300">green</b> and notes outside it <b className="text-orange-300">orange</b>. Orange is information, not a verdict:
            chromatic passing notes, blue notes (e.g. the b5 in blues), borrowed chords and deliberate tension are all valid musical choices.
          </p>
        </Panel>
      </aside>
      <div className="grid min-w-0 content-start gap-4">
        <FretboardView onPositionClick={onFretboardClick} />
        <div className="grid gap-4 md:grid-cols-2">
          <Panel title={`${KEY_NAMES[s.keyPc]} ${scale.label}`}>
            <div className="flex flex-wrap gap-2">
              {names.map((n, i) => (
                <div key={i} className={`flex w-12 flex-col items-center rounded-lg py-1.5 ring-1 ${i === 0 ? 'bg-rose-500/20 ring-rose-400/40' : 'bg-ink-900 ring-white/10'}`}>
                  <span className="text-base font-bold">{n}</span>
                  <span className="font-mono text-[10px] text-zinc-400">{scale.degrees[i]}</span>
                </div>
              ))}
            </div>
            <div className="mt-3 text-xs text-zinc-400">Step pattern: <span className="font-mono text-zinc-200">{steps.join(' – ')}</span></div>
            <div className="mt-1 text-xs text-zinc-400">Pitch classes: <span className="font-mono text-zinc-200">{scale.semitones.map((v) => mod12(v)).join(' ')}</span></div>
          </Panel>
          <Panel title="Related">
            <div className="flex flex-wrap gap-1.5">
              {containing.slice(0, 10).map((x) => (
                <button key={x.id} onClick={() => setSettings({ scaleId: x.id, scalePattern: 'full' })} className="rounded-md bg-ink-900 px-2 py-1 text-xs text-zinc-300 ring-1 ring-white/10 hover:bg-white/5">
                  {KEY_NAMES[s.keyPc]} {x.label}
                </button>
              ))}
              {!containing.length && <span className="text-xs text-zinc-500">No larger scales contain this one.</span>}
            </div>
            <div className="mt-3 text-[11px] text-zinc-500">Scales listed contain every note of the current scale — useful for adding colour notes.</div>
            <div className="mt-3"><Badge tone="blue">Tip</Badge> <span className="text-xs text-zinc-400">Use the Pattern selector for pentatonic boxes, 3-notes-per-string and CAGED regions.</span></div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
