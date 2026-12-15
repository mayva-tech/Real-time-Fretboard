import { useMemo, useState } from 'react';
import { CircleOfFifths } from '../components/CircleOfFifths';
import { FretboardView } from '../components/FretboardView';
import { Badge, Button, Panel, Segmented } from '../components/ui';
import { setSettings, useLive, useSettings } from '../store/AppStore';
import { borrowedChords, diatonicChords, MAJOR_PROGRESSIONS, MINOR_PROGRESSIONS, scaleSuggestions, secondaryDominants } from '../theory/CircleOfFifths';
import { chordPcs } from '../theory/ChordEngine';
import { estimateKey } from '../theory/KeyDetector';
import { KEY_NAMES, pcName, prefersFlats } from '../theory/NoteUtils';
import { onFretboardClick } from './LivePage';
import { getScale } from '../theory/ScaleEngine';

export function CirclePage() {
  const s = useSettings((x) => x);
  const hist = useLive((l) => l.pcHistogram);
  const scale = getScale(s.scaleId, s.customScale);
  const mode: 'major' | 'minor' = scale.minorish ? 'minor' : 'major';
  const [sevenths, setSevenths] = useState(false);
  const [prog, setProg] = useState<number | null>(null);
  const chords = diatonicChords(s.keyPc, mode, sevenths);
  const progs = mode === 'major' ? MAJOR_PROGRESSIONS : MINOR_PROGRESSIONS;
  const flats = prefersFlats(s.keyPc, mode === 'minor');
  const est = useMemo(() => estimateKey(hist), [hist]);
  const total = hist.reduce((a, b) => a + b, 0);
  const patch = useMemo(() => ({}), []);

  const select = (pc: number, m: 'major' | 'minor') => setSettings({ keyPc: pc, scaleId: m === 'major' ? 'major' : 'natural-minor', scalePattern: 'full', showScale: true, showChord: false });

  const progChords = prog !== null ? progs[prog].degrees.map((d) => chords[d]) : [];

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(320px,460px)_1fr]">
      <aside className="grid content-start gap-4">
        <Panel title="Circle of fifths" testId="circle">
          <div className="flex justify-center"><CircleOfFifths tonicPc={s.keyPc} mode={mode} onSelect={select} /></div>
          <p className="mt-2 text-center text-[11px] text-zinc-500">Outer ring: major keys · inner ring: relative minors · blue: closely related keys (IV, I, V).</p>
        </Panel>
        <Panel title="Key estimate from your playing" right={<Badge tone="amber">estimate</Badge>}>
          {est.length ? (
            <div className="grid gap-1.5 text-xs">
              {est.map((k, i) => (
                <div key={k.name} className="flex items-center gap-2">
                  <span className={`w-24 ${i === 0 ? 'font-bold text-zinc-100' : 'text-zinc-400'}`}>{k.name}</span>
                  <div className="h-1.5 flex-1 rounded bg-ink-950"><div className="h-full rounded bg-emerald-400" style={{ width: `${Math.max(4, k.correlation * 100)}%` }} /></div>
                  <span className="w-10 text-right font-mono text-zinc-400">{k.correlation.toFixed(2)}</span>
                  {i === 0 && <Button className="!px-2 !py-0.5 text-[11px]" onClick={() => select(k.rootPc, k.mode)}>Use</Button>}
                </div>
              ))}
              <p className="mt-1 text-[11px] text-zinc-500">Based on {total} detected notes (Krumhansl–Schmuckler). Relative major/minor keys share notes, so the top two are often close.</p>
            </div>
          ) : (
            <p className="text-xs text-zinc-500">Play at least a few different notes — a key can’t be identified from a single note. ({total} notes so far)</p>
          )}
        </Panel>
      </aside>
      <div className="grid min-w-0 content-start gap-4">
        <FretboardView onPositionClick={onFretboardClick} settingsPatch={patch} />
        <div className="grid gap-4 xl:grid-cols-2">
          <Panel title={`Diatonic chords · ${KEY_NAMES[s.keyPc]} ${mode}`} right={<Segmented size="sm" value={sevenths ? 7 : 3} onChange={(v) => setSevenths(v === 7)} options={[{ value: 3, label: 'Triads' }, { value: 7, label: '7ths' }]} />}>
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
              {chords.map((c) => (
                <button key={c.roman} onClick={() => setSettings({ chordRootPc: c.rootPc, chordTypeId: c.type.id, showChord: true })}
                  className={`rounded-lg px-1 py-2 text-center ring-1 transition hover:bg-white/5 ${s.showChord && s.chordRootPc === c.rootPc && s.chordTypeId === c.type.id ? 'bg-blue-500/25 ring-blue-400/50' : 'bg-ink-900 ring-white/10'}`}>
                  <div className="text-[10px] text-zinc-500">{c.roman}</div>
                  <div className="text-sm font-bold">{c.symbol}</div>
                  <div className={`text-[9px] ${c.function === 'tonic' ? 'text-emerald-400' : c.function === 'dominant' ? 'text-rose-400' : 'text-sky-400'}`}>{c.function}</div>
                </button>
              ))}
            </div>
            <div className="mt-2 text-[11px] text-zinc-500">Click a chord to show its tones (blue, root red) on the neck.</div>
          </Panel>
          <Panel title="Common progressions">
            <div className="grid gap-1.5">
              {progs.map((p, i) => (
                <div key={p.name} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ring-1 ${prog === i ? 'bg-sky-500/15 ring-sky-400/40' : 'bg-ink-900 ring-white/5'}`}>
                  <button className="flex-1 text-left" onClick={() => setProg(i)}>
                    <span className="font-mono text-xs text-zinc-300">{p.name}</span>
                    <span className="ml-2 text-xs font-semibold text-zinc-100">{p.degrees.map((d) => chords[d].symbol).join(' → ')}</span>
                    <span className="ml-2 text-[10px] text-zinc-500">{p.style}</span>
                  </button>
                  <Button className="!px-2 !py-0.5 text-[11px]" onClick={() => setSettings({ progression: p.degrees.map((d) => ({ rootPc: chords[d].rootPc, typeId: chords[d].type.id })), improvEnabled: true })}>Jam</Button>
                </div>
              ))}
            </div>
            {progChords.length > 1 && (
              <div className="mt-2 rounded-lg bg-ink-900/60 p-2 text-[11px] text-zinc-400">
                <div className="mb-1 font-semibold text-zinc-300">Chord transitions (voice leading)</div>
                {progChords.slice(1).map((c, i) => {
                  const a = chordPcs(progChords[i].rootPc, progChords[i].type);
                  const b = chordPcs(c.rootPc, c.type);
                  const common = a.filter((x) => b.includes(x));
                  return (
                    <div key={i}>
                      {progChords[i].symbol} → {c.symbol}: common tones <b className="text-blue-300">{common.map((x) => pcName(x, flats)).join(' ') || 'none'}</b>
                      {' '}· target <b className="text-yellow-300">{pcName(b[1] ?? b[0], flats)}</b> (3rd of {c.symbol}) on the change
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
          <Panel title="Secondary dominants">
            <ul className="space-y-1 text-[11px] text-zinc-400">
              {secondaryDominants(s.keyPc, mode).map((d) => (
                <li key={d.symbol}><b className="text-zinc-200">{d.symbol}</b> → {d.target}: {d.explanation}</li>
              ))}
            </ul>
          </Panel>
          <Panel title="Borrowed chords · scales · arpeggios">
            <ul className="space-y-1 text-[11px] text-zinc-400">
              {borrowedChords(s.keyPc, mode).map((b) => (
                <li key={b.roman}><b className="text-zinc-200">{b.roman} ({b.symbol})</b>: {b.explanation}</li>
              ))}
            </ul>
            <div className="mt-2 text-[11px] text-zinc-400">Scale choices: <span className="text-zinc-200">{scaleSuggestions(mode).join(' · ')}</span></div>
            <div className="mt-1 text-[11px] text-zinc-400">Arpeggios: <span className="text-zinc-200">{diatonicChords(s.keyPc, mode, true).filter((_, i) => [0, 3, 4].includes(i)).map((c) => c.symbol).join(' · ')}</span> (I, IV, V outline the key)</div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
