import { useMemo } from 'react';
import { useLive, useSettings, setSettings } from '../store/AppStore';
import { detectChords, inversionName } from '../theory/ChordEngine';
import { scaleCtxFor } from '../guitar/FretboardModel';
import { Badge } from './ui';

/**
 * Chord recognition needs simultaneous notes: polyphonic audio mode or a MIDI guitar.
 * In single-note mode we only offer an "arpeggio" reading of recently played notes and say so.
 */
export function ChordDisplay() {
  const s = useSettings((x) => x);
  const active = useLive((l) => l.activeNotes);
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
      {cands.length > 1 && (
        <div className="mt-1 text-[11px] text-zinc-500">Also possible: {cands.slice(1).map((c) => c.symbol).join(', ')}</div>
      )}
    </div>
  );
}
