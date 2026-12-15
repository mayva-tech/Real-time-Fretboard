import { useMemo } from 'react';
import { useLive, useSettings, setSettings } from '../store/AppStore';
import { CHORD_BY_ID, arpeggioSuggestions, compatibleScales, detectChords, inversionName, resolutionChords } from '../theory/ChordEngine';
import { midiToNoteName } from '../utils/FrequencyUtils';
import { scaleCtxFor } from '../guitar/FretboardModel';
import { Badge } from './ui';

/**
 * Chord recognition needs simultaneous notes: polyphonic audio mode or a MIDI guitar.
 * In single-note mode we only offer an "arpeggio" reading of recently played notes and say so.
 */
export function ChordDisplay() {
  const s = useSettings((x) => x);
  const active = useLive((l) => l.activeNotes);
  const shape = useLive((l) => l.chordShape);
  const released = useLive((l) => l.released);
  const ctx = useMemo(() => scaleCtxFor(s), [s.keyPc, s.scaleId, s.customScale]); // eslint-disable-line react-hooks/exhaustive-deps
  const simultaneous = active.length >= 2;
  const now = performance.now();
  const arpNotes = simultaneous ? active.map((a) => a.midi) : [...released.filter((r) => now - r.end < 2500).map((r) => r.midi), ...active.map((a) => a.midi)];
  const cands = useMemo(() => detectChords(arpNotes, ctx.flats, 4), [arpNotes.join(','), ctx.flats]); // eslint-disable-line react-hooks/exhaustive-deps
  const basis = simultaneous ? 'simultaneous notes' : 'recent notes (arpeggio)';
  if (!cands.length) {
    return (
      <div className="mt-3 rounded-lg bg-ink-900/60 p-2 text-[11px] text-zinc-500">
        Chord: — {s.detectionMode === 'mono' && <>· single-note mode cannot hear chords; switch to <b>Polyphonic</b> or use a MIDI guitar.</>}
      </div>
    );
  }
  const top = cands[0];
  return (
    <div className="mt-3 rounded-lg bg-ink-900/60 p-2.5 ring-1 ring-white/5" data-testid="chord-display">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[10px] uppercase tracking-wider text-zinc-500">Detected chord</span>
        <span className="text-xl font-bold text-sky-300" data-testid="chord-name">{top.symbol}</span>
        <Badge tone={cands.length > 1 && cands[1].score > top.score - 0.1 ? 'amber' : 'blue'}>{cands.length > 1 && cands[1].score > top.score - 0.1 ? 'ambiguous' : 'likely'}</Badge>
        <span className="text-[11px] text-zinc-500">from {basis}</span>
        <button className="ml-auto text-[11px] text-sky-300 hover:underline" onClick={() => setSettings({ chordRootPc: top.rootPc, chordTypeId: top.type.id, showChord: true })}>Show tones on neck</button>
      </div>
      <div className="mt-1 text-[11px] text-zinc-400">
        {top.type.label} · {inversionName(top.inversion)} · tones {top.intervals.join(' ')}{top.missing.length ? ` · missing ${top.missing.length}` : ''}
      </div>
      <div className="mt-1 text-[11px] text-zinc-400">
        Bass {midiToNoteName(Math.min(...arpNotes))} · notes {[...arpNotes].sort((a, b) => a - b).map((m) => midiToNoteName(m)).join(' ')}
      </div>
      {simultaneous && shape && (
        <div className="mt-1 text-[11px] text-zinc-400" data-testid="chord-shape">
          {shape.shape
            ? <>Likely shape <span className="font-mono text-zinc-200">{shape.shape.map((f) => (f === null ? 'x' : f)).join(' ')}</span> · {shape.fingers} finger{shape.fingers === 1 ? '' : 's'}{shape.barre ? ` · barre at fret ${shape.barre.fret}` : ''}{shape.ambiguous ? ` · ${shape.alternatives} other playable shape${shape.alternatives === 1 ? '' : 's'} are close` : ''} <span className="text-zinc-500">(estimate)</span></>
            : <span className="text-amber-300/80">No playable shape for these notes ({shape.reason}) — likely a detection error.</span>}
        </div>
      )}
      {cands.length > 1 && (
        <div className="mt-1 text-[11px] text-zinc-500">Also possible: {cands.slice(1).map((c) => c.symbol).join(', ')}</div>
      )}
      <ChordTheory rootPc={top.rootPc} typeId={top.type.id} flats={ctx.flats} />
    </div>
  );
}

function ChordTheory({ rootPc, typeId, flats }: { rootPc: number; typeId: string; flats: boolean }) {
  const info = useMemo(() => {
    const type = CHORD_BY_ID[typeId];
    return { scales: compatibleScales(rootPc, type).slice(0, 3), arps: arpeggioSuggestions(rootPc, type, flats).slice(0, 2), res: resolutionChords(rootPc, type, flats) };
  }, [rootPc, typeId, flats]);
  return (
    <details className="mt-1 text-[11px] text-zinc-400">
      <summary className="cursor-pointer text-zinc-500 hover:text-zinc-300">Scales, arpeggios and where it can go</summary>
      {info.scales.length > 0 && <div>Scales: {info.scales.join(', ')}</div>}
      {info.arps.map((a) => <div key={a}>{a}</div>)}
      {info.res.length > 0 && <div>Resolves to: {info.res.map((r) => `${r.symbol} (${r.why})`).join(' · ')}</div>}
    </details>
  );
}
