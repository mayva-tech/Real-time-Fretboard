import { useMemo } from 'react';
import { FretboardView } from '../components/FretboardView';
import { Field, Panel, Select, Toggle, Badge } from '../components/ui';
import { setSettings, useSettings } from '../store/AppStore';
import { arpeggioSuggestions, CHORD_BY_ID, CHORD_TYPES, chordPcs, chordSymbol, compatibleScales, detectChords, inversionName } from '../theory/ChordEngine';
import { KEY_NAMES, pcName, prefersFlats } from '../theory/NoteUtils';
import { onFretboardClick } from './LivePage';
import { ChordDisplay } from '../components/ChordDisplay';

export function ChordExplorer() {
  const s = useSettings((x) => x);
  const root = s.chordRootPc ?? 0;
  const typeId = s.chordTypeId ?? 'maj';
  const type = CHORD_BY_ID[typeId];
  const flats = prefersFlats(root, type.semitones.includes(3));
  const pcs = chordPcs(root, type);
  const names = pcs.map((p) => pcName(p, flats));
  const alts = useMemo(() => detectChords(pcs.map((p, i) => 48 + p + (i ? 12 : 0)), flats, 6).filter((c) => c.symbol !== chordSymbol(root, type, flats)), [pcs.join(','), flats]); // eslint-disable-line react-hooks/exhaustive-deps
  const scales = compatibleScales(root, type);
  const patch = useMemo(() => ({ showScale: false }), []);

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <aside className="grid content-start gap-4">
        <Panel title="Chord">
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-2">
              <Field label="Root"><Select ariaLabel="Chord root" value={root} onChange={(v) => setSettings({ chordRootPc: v, chordTypeId: typeId, showChord: true })} options={KEY_NAMES.map((n, i) => ({ value: i, label: n }))} /></Field>
              <Field label="Type"><Select ariaLabel="Chord type" value={typeId} onChange={(v) => setSettings({ chordTypeId: v, chordRootPc: root, showChord: true })} options={CHORD_TYPES.map((c) => ({ value: c.id, label: c.label }))} /></Field>
            </div>
            <Toggle checked={s.showChord} onChange={(v) => setSettings({ showChord: v, chordRootPc: root, chordTypeId: typeId })} label="Show chord tones on fretboard" />
          </div>
        </Panel>
        <Panel title="Inversions">
          <div className="grid gap-1 text-xs">
            {pcs.map((_, i) => {
              const order = [...pcs.slice(i), ...pcs.slice(0, i)];
              return (
                <div key={i} className="flex justify-between rounded bg-ink-900 px-2 py-1 ring-1 ring-white/5">
                  <span className="text-zinc-400">{inversionName(i)}</span>
                  <span className="font-mono text-zinc-200">{chordSymbol(root, type, flats, order[0])} · {order.map((p) => pcName(p, flats)).join(' ')}</span>
                </div>
              );
            })}
          </div>
        </Panel>
        <Panel title="Live chord recognition"><ChordDisplay /></Panel>
      </aside>
      <div className="grid min-w-0 content-start gap-4">
        <FretboardView onPositionClick={onFretboardClick} settingsPatch={patch} />
        <div className="grid gap-4 md:grid-cols-3">
          <Panel title={chordSymbol(root, type, flats)}>
            <div className="flex flex-wrap gap-2">
              {names.map((n, i) => (
                <div key={i} className={`flex w-12 flex-col items-center rounded-lg py-1.5 ring-1 ${i === 0 ? 'bg-rose-500/20 ring-rose-400/40' : 'bg-blue-500/15 ring-blue-400/30'}`}>
                  <span className="text-base font-bold">{n}</span>
                  <span className="font-mono text-[10px] text-zinc-400">{['R', 'm2', 'M2', 'm3', 'M3', 'P4', 'TT', 'P5', 'm6', 'M6', 'm7', 'M7'][type.semitones[i] % 12]}</span>
                </div>
              ))}
            </div>
            <div className="mt-2 text-[11px] text-zinc-500">{type.label}{type.optional?.length ? ' · the 5th is often omitted on guitar' : ''}</div>
          </Panel>
          <Panel title="Other names (same notes)">
            {alts.length ? (
              <div className="flex flex-wrap gap-1.5">{alts.map((a) => <Badge key={a.symbol} tone="blue">{a.symbol}</Badge>)}</div>
            ) : <span className="text-xs text-zinc-500">No common alternative names.</span>}
            <div className="mt-3 text-[11px] text-zinc-500">Ambiguous note sets are shown with every reasonable interpretation rather than forcing one.</div>
          </Panel>
          <Panel title="Compatible scales & arpeggios">
            <div className="text-xs text-zinc-300">{scales.length ? scales.map((x) => `${pcName(root, flats)} ${x}`).join(' · ') : '—'}</div>
            <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] text-zinc-400">
              {arpeggioSuggestions(root, type, flats).map((a) => <li key={a}>{a}</li>)}
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}
