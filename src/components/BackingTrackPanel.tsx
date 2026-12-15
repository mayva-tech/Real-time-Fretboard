import { useMemo, useState } from 'react';
import { FileAudio, Pause, Play, Repeat, Sparkles, Trash2, X } from 'lucide-react';
import { backing, useBacking } from '../backing/BackingController';
import { useLive, useSettings } from '../store/AppStore';
import { CHORD_BY_ID, CHORD_TYPES } from '../theory/ChordEngine';
import { KEY_NAMES } from '../theory/NoteUtils';
import { scaleCtxFor } from '../guitar/FretboardModel';
import { spell } from '../theory/ScaleEngine';
import { Badge, Button, Panel, Slider, Toggle } from './ui';

const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/** Local backing track with a chord timeline that drives the fretboard (Phase 6, §27). */
export function BackingTrackPanel() {
  const b = useBacking((x) => x);
  const input = useLive((l) => l.input.input);
  const keyPc = useSettings((s) => s.keyPc);
  const scaleId = useSettings((s) => s.scaleId);
  const customScale = useSettings((s) => s.customScale);
  const progression = useSettings((s) => s.progression);
  const ctx = useMemo(() => scaleCtxFor({ keyPc, scaleId, customScale }), [keyPc, scaleId, customScale]);
  const [root, setRoot] = useState(keyPc);
  const [type, setType] = useState('min');
  const [bpm, setBpm] = useState(b.bpm);
  const [beats, setBeats] = useState(b.beatsPerChord);
  const [offset, setOffset] = useState(b.offset);
  const name = (c: { rootPc: number; typeId: string }) => `${spell(ctx, c.rootPc)}${CHORD_BY_ID[c.typeId]?.suffix ?? ''}`;
  const current = b.index >= 0 ? b.timeline[b.index] : null;

  return (
    <Panel title="Backing track" testId="backing-panel" right={b.name ? <Badge tone={b.playing ? 'green' : 'zinc'}>{b.playing ? 'playing' : 'paused'}</Badge> : undefined}>
      <div className="grid gap-3 text-xs text-zinc-400">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-sm text-zinc-200 ring-1 ring-white/10 hover:bg-white/5">
          <FileAudio size={15} /> {b.name ? 'Change file' : 'Open a local audio file'}
          <input data-testid="backing-file" type="file" accept="audio/*,.wav,.mp3,.flac,.m4a,.ogg" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void backing.load(f); e.target.value = ''; }} />
        </label>
        {!b.name && <p>The file stays on this device. Chords from a progression, your own marks or an experimental estimate light up on the neck as the track plays.</p>}
        {b.error && <p className="text-rose-300">{b.error}</p>}
        {b.name && (
          <>
            <div className="flex items-center gap-2">
              <Button testId="backing-play" variant={b.playing ? 'default' : 'primary'} className="!py-1" onClick={() => (b.playing ? backing.pause() : void backing.play())}>
                {b.playing ? <><Pause size={13} /> Pause</> : <><Play size={13} /> Play</>}
              </Button>
              <span className="truncate text-zinc-300" title={b.name}>{b.name}</span>
              <span className="ml-auto font-mono" data-testid="backing-time">{fmt(b.time)} / {fmt(b.duration)}</span>
            </div>
            <Slider ariaLabel="Position in track" value={b.time} min={0} max={Math.max(1, b.duration)} step={0.1} onChange={(v) => backing.seek(v)} />
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1">Volume {Math.round(b.volume * 100)}%<Slider ariaLabel="Backing volume" value={b.volume} min={0} max={1} step={0.05} onChange={(v) => backing.setVolume(v)} /></label>
              <label className="grid gap-1">Speed ×{b.rate.toFixed(2)}<Slider ariaLabel="Playback speed" testId="backing-rate" value={b.rate} min={0.5} max={1.25} step={0.05} onChange={(v) => backing.setRate(v)} /></label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Toggle checked={b.loop} onChange={(v) => backing.setLoop(v)} label={<span className="inline-flex items-center gap-1 text-xs"><Repeat size={12} /> Loop</span>} />
              <Button className="!py-0.5" onClick={() => backing.setLoop(true, [b.time, b.loopRange?.[1] ?? b.duration])}>Set A</Button>
              <Button className="!py-0.5" onClick={() => backing.setLoop(true, [b.loopRange?.[0] ?? 0, b.time])}>Set B</Button>
              {b.loopRange && <span className="font-mono">{fmt(b.loopRange[0])}–{fmt(b.loopRange[1])} <button aria-label="Clear loop points" onClick={() => backing.setLoop(b.loop, null)}><X size={11} /></button></span>}
            </div>

            <div className="rounded-lg bg-ink-900/60 p-2 ring-1 ring-white/5">
              <div className="mb-1 flex items-center gap-2">
                <span className="text-[10px] uppercase tracking-wider text-zinc-500">Chord now</span>
                <span className="text-lg font-bold text-sky-300" data-testid="backing-chord">{current ? name(current) : '—'}</span>
                {current?.source === 'estimated' && <Badge tone="amber">estimated</Badge>}
                {b.timeline.length > 0 && <button className="ml-auto text-zinc-500 hover:text-zinc-200" aria-label="Clear chord timeline" onClick={() => backing.clearTimeline()}><Trash2 size={13} /></button>}
              </div>
              <Timeline />
            </div>

            <div className="grid gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span>Tempo</span>
                <input aria-label="Tempo (BPM)" type="number" className="w-14 rounded bg-ink-900 px-1" value={bpm} onChange={(e) => setBpm(+e.target.value || 90)} />
                <span>beats/chord</span>
                <input aria-label="Beats per chord" type="number" className="w-10 rounded bg-ink-900 px-1" value={beats} onChange={(e) => setBeats(+e.target.value || 4)} />
                <span>start at</span>
                <input aria-label="First chord at (seconds)" type="number" step="0.1" className="w-14 rounded bg-ink-900 px-1" value={offset} onChange={(e) => setOffset(+e.target.value || 0)} />s
                <Button testId="backing-from-progression" className="!py-0.5" onClick={() => backing.useProgression(progression, bpm, beats, offset)}>
                  Use progression ({progression.map(name).join(' ')})
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span>Mark chord at {fmt(b.time)}</span>
                <select aria-label="Chord root" className="rounded bg-ink-900 px-1" value={root} onChange={(e) => setRoot(+e.target.value)}>
                  {KEY_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}
                </select>
                <select aria-label="Chord type" className="rounded bg-ink-900 px-1" value={type} onChange={(e) => setType(e.target.value)}>
                  {CHORD_TYPES.map((c) => <option key={c.id} value={c.id}>{c.suffix || 'maj'}</option>)}
                </select>
                <Button testId="backing-mark" className="!py-0.5" onClick={() => backing.annotate(root, type)}>Mark</Button>
                <Button testId="backing-estimate" className="!py-0.5" disabled={b.estimating} title="EXPERIMENTAL: major and minor triads only" onClick={() => void backing.estimate()}>
                  <Sparkles size={12} /> {b.estimating ? 'Estimating…' : 'Estimate chords (experimental)'}
                </Button>
              </div>
            </div>
            {input === 'microphone' && (
              <p className="rounded-md bg-amber-500/10 px-2 py-1 text-amber-200" data-testid="backing-mic-warning">
                You are using a microphone: use headphones, otherwise the backing track reaches the mic and is detected as guitar notes. With a USB interface or DI input the track is never sent to the detector.
              </p>
            )}
          </>
        )}
      </div>
    </Panel>
  );
}

function Timeline() {
  const timeline = useBacking((x) => x.timeline);
  const index = useBacking((x) => x.index);
  const duration = useBacking((x) => x.duration);
  const time = useBacking((x) => x.time);
  const keyPc = useSettings((s) => s.keyPc);
  const scaleId = useSettings((s) => s.scaleId);
  const customScale = useSettings((s) => s.customScale);
  const ctx = useMemo(() => scaleCtxFor({ keyPc, scaleId, customScale }), [keyPc, scaleId, customScale]);
  if (!timeline.length) return <p className="text-[11px] text-zinc-500">No chords yet.</p>;
  const total = Math.max(duration, timeline[timeline.length - 1].t + 1);
  return (
    <div className="relative h-8 overflow-hidden rounded bg-ink-950 ring-1 ring-white/10" data-testid="backing-timeline">
      {timeline.map((c, i) => {
        const end = i + 1 < timeline.length ? timeline[i + 1].t : total;
        return (
          <button key={`${c.t}-${i}`} title={`${c.t.toFixed(1)} s${c.score !== undefined ? ` · match ${c.score}` : ''} — click to jump${c.source === 'manual' ? ', right-click to remove' : ''}`}
            onClick={() => backing.seek(c.t)} onContextMenu={(e) => { if (c.source === 'manual') { e.preventDefault(); backing.removeChord(i); } }}
            className={`absolute top-0 h-full overflow-hidden border-r border-ink-950 px-1 text-left text-[10px] font-semibold ${i === index ? 'bg-sky-500/40 text-white' : c.source === 'estimated' ? 'bg-amber-500/10 text-amber-200' : c.source === 'manual' ? 'bg-violet-500/15 text-violet-200' : 'bg-ink-700 text-zinc-300'}`}
            style={{ left: `${(c.t / total) * 100}%`, width: `${((end - c.t) / total) * 100}%` }}>
            {spell(ctx, c.rootPc)}{CHORD_BY_ID[c.typeId]?.suffix}
          </button>
        );
      })}
      <div className="pointer-events-none absolute top-0 h-full w-0.5 bg-white" style={{ left: `${(time / total) * 100}%` }} />
    </div>
  );
}
