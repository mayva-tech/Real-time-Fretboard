import { useMemo } from 'react';
import { useLive, useSettings } from '../store/AppStore';
import { scaleCtxFor, livePositions } from '../guitar/FretboardModel';
import { pickModelSettings } from '../hooks/useFretboard';
import { degreeLabel, spell, scaleNoteNames } from '../theory/ScaleEngine';
import { KEY_NAMES, mod12 } from '../theory/NoteUtils';
import { getScale } from '../theory/ScaleEngine';
import { midiToFreq, midiToOctave } from '../utils/FrequencyUtils';
import { Badge, Panel, Stat } from './ui';
import { ChordDisplay } from './ChordDisplay';

function CentsGauge({ cents, active }: { cents: number; active: boolean }) {
  const c = Math.max(-50, Math.min(50, cents));
  const inTune = Math.abs(cents) <= 5;
  return (
    <div className="relative h-8 w-full" aria-label="Pitch deviation in cents">
      <div className="absolute inset-x-0 top-1/2 h-px bg-white/15" />
      {[-50, -25, 0, 25, 50].map((t) => (
        <div key={t} className="absolute top-1.5 h-5 w-px bg-white/25" style={{ left: `${50 + t}%` }}>
          <span className="absolute top-5 -translate-x-1/2 text-[9px] text-zinc-500">{t}</span>
        </div>
      ))}
      <div className="absolute top-0 h-6 w-1.5 -translate-x-1/2 rounded-full transition-[left] duration-75"
        style={{ left: `${50 + c}%`, background: !active ? '#3f4652' : inTune ? '#2bf08a' : Math.abs(cents) < 20 ? '#facc15' : '#fb7185', boxShadow: active ? '0 0 10px currentColor' : undefined }} />
    </div>
  );
}

export function LiveNoteDisplay() {
  const s = useSettings((x) => x);
  const tracker = useLive((l) => l.tracker);
  const active = useLive((l) => l.activeNotes);
  const durMs = useLive((l) => l.noteDurationMs);
  const ctx = useMemo(() => scaleCtxFor(s), [s.keyPc, s.scaleId, s.customScale]); // eslint-disable-line react-hooks/exhaustive-deps
  const scale = getScale(s.scaleId, s.customScale);

  const note = active.length ? active[active.length - 1] : null;
  const midi = note?.midi ?? null;
  const freq = note ? (note.source === 'midi' ? midiToFreq(midi!, s.a4) : tracker.freq || note.freq) : 0;
  const cents = note ? (note.source === 'midi' ? note.cents : tracker.cents) : 0;
  const pc = midi !== null ? mod12(midi) : null;
  const inScale = pc !== null && ctx.pcs.has(pc);
  const positions = note ? livePositions(note, pickModelSettings(s)) : [];
  const primary = positions.find((p) => p.primary);
  const confidence = note ? (note.source === 'midi' ? 1 : tracker.confidence || note.confidence) : 0;

  return (
    <Panel title="Live analysis" testId="live-analysis" right={note && <Badge tone={note.source === 'simulation' ? 'purple' : note.source === 'midi' ? 'blue' : 'green'}>{note.source === 'simulation' ? 'SIMULATED INPUT' : note.source === 'midi' ? 'MIDI' : 'AUDIO'}</Badge>}>
      <div className="flex items-end gap-4">
        <div className="min-w-[7.5rem]">
          <div className="flex items-baseline gap-1">
            <span className={`text-6xl font-black tracking-tight ${note ? (inScale || !s.showScale ? 'text-emerald-300' : 'text-orange-300') : 'text-zinc-700'}`} data-testid="detected-note"
              style={note ? { textShadow: '0 0 24px rgba(43,240,138,0.35)' } : undefined}>
              {pc !== null ? spell(ctx, pc) : '—'}
            </span>
            <span className="text-2xl font-bold text-zinc-400" data-testid="detected-octave">{midi !== null ? midiToOctave(midi) : ''}</span>
          </div>
          <div className="mt-1 text-xs text-zinc-500">{note ? (active.length > 1 ? `${active.length} notes sounding` : 'Note detected') : 'Play a note…'}</div>
        </div>
        <div className="flex-1">
          <CentsGauge cents={cents} active={!!note} />
          <div className="mt-3 text-center font-mono text-xs text-zinc-400">
            {note ? `${cents >= 0 ? '+' : ''}${cents.toFixed(1)} cents` : '± cents'}
            {tracker.bending && <Badge tone="amber">bending</Badge>}
          </div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Frequency" value={freq ? `${freq.toFixed(2)} Hz` : '—'} testId="detected-freq" />
        <Stat label="MIDI note" value={midi ?? '—'} testId="detected-midi" />
        <Stat
          label={note?.detection?.kind === 'poly-salience' ? 'Rel. salience' : note?.source === 'midi' ? 'Source' : 'Pitch score'}
          value={note ? (note.source === 'midi' ? 'MIDI' : `${Math.round(confidence * 100)}%`) : '—'}
          sub={note?.detection?.kind === 'poly-salience' ? `vs strongest note · seen ${note.detection.support ?? 1}/3` : note && note.source !== 'midi' ? 'clarity × stability (heuristic)' : undefined}
        />
        <Stat label="Duration" value={note ? `${(Math.max(0, durMs) / 1000).toFixed(2)} s` : '—'} />
        <Stat label="Key · scale" value={`${KEY_NAMES[s.keyPc]} ${scale.label}`} mono={false} sub={scaleNoteNames(ctx).join(' ')} />
        <Stat label="Scale degree" value={pc !== null ? (inScale ? degreeLabel(ctx, pc) : `${degreeLabel(ctx, pc)} (outside)`) : '—'} testId="scale-degree" />
        <Stat
          label={note?.string !== undefined ? 'Position (MIDI, exact)' : 'Likely position (estimate)'}
          value={primary ? `str ${s.tuning.length - primary.string} · fr ${primary.fret}` : positions.length ? `${positions.length} options` : '—'}
          sub={primary && primary.estimated ? `score ${Math.round(primary.probability * 100)}% (heuristic) — not confirmed` : undefined}
        />
        <Stat label="Detection mode" value={s.detectionMode === 'mono' ? 'Single note' : s.detectionMode === 'poly' ? 'Polyphonic (exp.)' : s.detectionMode === 'auto' ? 'Auto hybrid (exp.)' : 'MIDI'} mono={false} />
      </div>

      {positions.length > 0 && (
        <div className="mt-3">
          <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-500">Possible string / fret positions</div>
          <div className="flex flex-wrap gap-1.5" data-testid="positions-list">
            {positions.filter((p) => !p.alt || s.positionMode === 'smart').map((p) => (
              <span key={`${p.string}:${p.fret}`} className={`rounded-md px-2 py-0.5 font-mono text-xs ring-1 ${p.primary ? 'bg-emerald-500/20 text-emerald-200 ring-emerald-400/40' : 'bg-ink-900 text-zinc-300 ring-white/10'}`}>
                S{s.tuning.length - p.string}/F{p.fret}{s.positionMode === 'smart' && p.estimated ? ` · ${Math.round(p.probability * 100)}%` : ''}
              </span>
            ))}
          </div>
        </div>
      )}
      {!inScale && note && s.showScale && (
        <p className="mt-3 text-[11px] leading-snug text-orange-200/80">
          Outside {KEY_NAMES[s.keyPc]} {scale.label.toLowerCase()} — not necessarily a mistake: chromatic passing tones, blue notes and borrowed notes are often intentional.
        </p>
      )}
      <ChordDisplay />
    </Panel>
  );
}
